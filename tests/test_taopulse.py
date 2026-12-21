"""
TaoPulse Comprehensive Test Suite (Unit + CLI + Live Finney & Testnet RPC).

Zero external dependencies: runs with Python stdlib `unittest` (and is also
100% pytest-compatible). Covers 38 tests across:
  1. Pure-Python XXHash64 / Twox64 / Twox128 / Blake2b-128Concat & SCALE decoders
  2. Dynamic TAO (dTAO) AMM constant-product invariants, slippage curves,
     price-neutral emissions, Root Proportion Cap buybacks, & whale stress tests
  3. Yuma Consensus v3 + Liquid Alpha dynamics & bond clipping math
  4. 7-point Pre-Flight Validator `set_weights` Auditor & presets
  5. Test harness Scaffolder syntax compilation & execution
  6. End-to-end CLI subcommands (sim-amm, audit-weights, scaffold, live)
  7. Live Bittensor Finney Mainnet & Testnet RPC connectivity & decoded storage
"""

from __future__ import annotations

import json
import math
import os
import struct
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

_REPO_ROOT = Path(__file__).resolve().parent.parent
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from core.dtao_engine import (
    MINER_EMISSION_SHARE,
    OWNER_EMISSION_SHARE,
    VALIDATOR_EMISSION_SHARE,
    PoolState,
    simulate_stake,
    simulate_tempos,
    simulate_unstake,
    slippage_curve,
    whale_stress_test,
)
from core.scaffold import generate_test_harness
from core.subtensor_rpc import (
    RAO_PER_TAO,
    SubtensorRPCClient,
    blake2b_128,
    blake2b_128_concat,
    build_storage_key,
    decode_bool,
    decode_i96f32,
    decode_u16,
    decode_u16_pair,
    decode_u64,
    encode_u16_le,
    rao_to_tao,
    twox64,
    twox64_concat,
    twox128,
    xxhash64,
)
from core.yuma_engine import (
    audit_weights,
    compute_weighted_consensus,
    cosine_similarity,
    get_audit_preset,
    gini_coefficient,
    run_yuma_consensus,
    simulate_yuma_tempos,
)


# ---------------------------------------------------------------------------
# 1. Substrate Hashing, Storage Key Builders & SCALE Decoders
# ---------------------------------------------------------------------------

class TestSubstrateCryptoAndScale(unittest.TestCase):
    def test_xxhash64_standard_vectors(self) -> None:
        # Canonical Cyan4973 XXH64 reference vectors
        self.assertEqual(xxhash64(b"", 0), 0xEF46DB3751D8E999)
        self.assertEqual(xxhash64(b"a", 0), 0xD24EC4F1A98C6E5B)
        self.assertEqual(xxhash64(b"abc", 0), 0x44BC2CF5AD770999)
        # Input >= 32 bytes exercises the 4-lane stripe loop
        long_msg = b"0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"
        h0 = xxhash64(long_msg, 0)
        h1 = xxhash64(long_msg, 1)
        self.assertNotEqual(h0, h1)
        self.assertTrue(0 <= h0 <= 0xFFFFFFFFFFFFFFFF)

    def test_twox128_known_substrate_vectors(self) -> None:
        # Canonical Substrate pallet Twox128 hashes
        self.assertEqual(twox128("System"), "26aa394eea5630e07c48ae0c9558cef7")
        self.assertEqual(twox128("SubtensorModule"), "658faa385070e074c85bf6b568cf0555")
        self.assertEqual(len(twox128("TotalNetworks")), 32)

    def test_twox64_and_twox64_concat(self) -> None:
        raw = encode_u16_le(1)
        h64 = twox64(raw, 0)
        self.assertEqual(len(h64), 16)
        concat = twox64_concat(raw)
        self.assertTrue(concat.startswith(h64))
        self.assertTrue(concat.endswith("0100"))
        self.assertEqual(len(concat), 20)

    def test_blake2b_128_concat_verified_onchain_vector(self) -> None:
        # Verified directly against live Finney SubtensorModule::LiquidAlphaOn(117)
        raw_117 = encode_u16_le(117)
        expected = "153b4effa684efce4861e1aec4052ded7500"
        self.assertEqual(blake2b_128_concat(raw_117), expected)
        self.assertEqual(len(blake2b_128(raw_117)), 32)

    def test_build_storage_key_modes(self) -> None:
        k_val = build_storage_key("SubtensorModule", "TotalNetworks")
        self.assertTrue(k_val.startswith("0x658faa385070e074c85bf6b568cf0555"))
        self.assertEqual(len(k_val), 2 + 64)

        k_id = build_storage_key("SubtensorModule", "SubnetTAO", encode_u16_le(1), hasher="identity")
        self.assertTrue(k_id.endswith("0100"))
        self.assertEqual(len(k_id), 2 + 64 + 4)

        k_b2 = build_storage_key(
            "SubtensorModule", "LiquidAlphaOn", encode_u16_le(117), hasher="blake2_128_concat"
        )
        self.assertTrue(k_b2.endswith("153b4effa684efce4861e1aec4052ded7500"))
        self.assertEqual(len(k_b2), 2 + 64 + 36)

        with self.assertRaises(ValueError):
            build_storage_key("SubtensorModule", "SubnetTAO", b"\x01\x00", hasher="unknown")

    def test_scale_decoders(self) -> None:
        self.assertEqual(decode_u16("0x8f00"), 143)
        self.assertEqual(decode_u16("0xf302"), 755)
        self.assertIsNone(decode_u16(None))

        # 19,785.010386852 TAO in RAO LE hex (0x000011fe8e8417a4)
        rao = decode_u64("0xa417848efe110000")
        self.assertEqual(rao, 19_785_010_386_852)
        self.assertAlmostEqual(rao_to_tao(rao), 19785.010386852, places=6)

        self.assertIs(decode_bool("0x01"), True)
        self.assertIs(decode_bool("0x00"), False)

        # SubnetMovingPrice I96F32 live vector
        mp = decode_i96f32("0x416e3e01000000000000000000000000")
        self.assertIsNotNone(mp)
        self.assertAlmostEqual(mp, 20_868_673 / (1 << 32), places=10)

        # AlphaValues (u16, u16) live vector
        pair = decode_u16_pair("0x9a19feff")
        self.assertEqual(pair, (0x199A, 0xFFFE))


# ---------------------------------------------------------------------------
# 2. Dynamic TAO (dTAO) AMM & Emission Engine
# ---------------------------------------------------------------------------

class TestDTAOEngine(unittest.TestCase):
    def setUp(self) -> None:
        self.pool = PoolState(netuid=1, tao_in=1200.0, alpha_in=6000.0, alpha_out=10000.0)

    def test_pool_properties(self) -> None:
        self.assertAlmostEqual(self.pool.spot_price, 0.2, places=12)
        self.assertAlmostEqual(self.pool.k, 7_200_000.0, places=9)
        self.assertAlmostEqual(self.pool.total_alpha, 16000.0, places=9)
        self.assertAlmostEqual(self.pool.market_cap_tao, 3200.0, places=9)
        self.assertAlmostEqual(self.pool.liquidity_depth_tao, 2400.0, places=9)

    def test_pool_validation_rejects_invalid(self) -> None:
        with self.assertRaises(ValueError):
            PoolState(netuid=1, tao_in=0.0, alpha_in=100.0)
        with self.assertRaises(ValueError):
            PoolState(netuid=1, tao_in=100.0, alpha_in=-5.0)
        with self.assertRaises(ValueError):
            PoolState(netuid=1, tao_in=100.0, alpha_in=100.0, alpha_out=-1.0)
        with self.assertRaises(ValueError):
            PoolState(netuid=1, tao_in=100.0, alpha_in=100.0, fee_rate=1.0)

    def test_stake_constant_product_conservation(self) -> None:
        res = simulate_stake(self.pool, 200.0)
        self.assertLess(res.k_drift, 1e-9)
        self.assertAlmostEqual(res.k_before, res.k_after, delta=1e-9)
        self.assertGreater(res.output_amount, 0.0)
        self.assertGreater(res.spot_price_after, res.spot_price_before)
        self.assertGreater(res.effective_price, res.spot_price_before)
        self.assertGreater(res.price_impact_pct, 0.0)
        self.assertGreater(res.slippage_pct, 0.0)
        # Analytical check: alpha_recv = 6000 * 200 / 1400 = 857.1428571428571
        self.assertAlmostEqual(res.output_amount, 6000.0 * 200.0 / 1400.0, places=9)

    def test_unstake_constant_product_conservation(self) -> None:
        res = simulate_unstake(self.pool, 1000.0)
        self.assertLess(res.k_drift, 1e-9)
        self.assertAlmostEqual(res.k_before, res.k_after, delta=1e-9)
        self.assertGreater(res.output_amount, 0.0)
        self.assertLess(res.spot_price_after, res.spot_price_before)
        self.assertLess(res.price_impact_pct, 0.0)
        self.assertGreater(res.slippage_pct, 0.0)
        # Analytical check: tao_recv = 1200 * 1000 / 7000
        self.assertAlmostEqual(res.output_amount, 1200.0 * 1000.0 / 7000.0, places=9)

    def test_round_trip_stake_then_unstake_reversibility(self) -> None:
        stake_res = simulate_stake(self.pool, 350.0)
        unstake_res = simulate_unstake(stake_res.new_pool, stake_res.output_amount)
        self.assertAlmostEqual(unstake_res.output_amount, 350.0, places=9)
        self.assertAlmostEqual(unstake_res.new_pool.spot_price, self.pool.spot_price, places=12)
        self.assertAlmostEqual(unstake_res.new_pool.tao_in, self.pool.tao_in, places=9)
        self.assertAlmostEqual(unstake_res.new_pool.alpha_in, self.pool.alpha_in, places=9)

    def test_slippage_curve_monotonic(self) -> None:
        curve = slippage_curve(self.pool, max_tao=1000.0, steps=20)
        self.assertEqual(len(curve), 20)
        slips = [pt["slippage_pct"] for pt in curve]
        impacts = [pt["price_impact_pct"] for pt in curve]
        for a, b in zip(slips, slips[1:]):
            self.assertGreater(b, a)
        for a, b in zip(impacts, impacts[1:]):
            self.assertGreater(b, a)

    def test_price_neutral_emission_before_root_prop_cap(self) -> None:
        # At spot=0.2, tao_emit=10 -> alpha_inject_ideal = 50.
        # With alpha_emit=360 and root_prop=0.50 -> cap = 180 >= 50 (NO cap hit!)
        sim = simulate_tempos(
            self.pool,
            tempos=15,
            tao_emit_per_tempo=10.0,
            alpha_emit_per_tempo=360.0,
            root_prop=0.50,
        )
        self.assertEqual(sim.cap_triggered_tempos, 0)
        self.assertAlmostEqual(sim.total_tao_buyback, 0.0, places=12)
        self.assertAlmostEqual(sim.final_pool.spot_price, self.pool.spot_price, places=12)
        self.assertAlmostEqual(sim.price_change_pct, 0.0, places=10)
        # Pool deepened while preserving price!
        self.assertGreater(sim.final_pool.k, self.pool.k)

    def test_alpha_out_18_41_41_emission_distribution(self) -> None:
        sim = simulate_tempos(self.pool, tempos=10, tao_emit_per_tempo=10.0, alpha_emit_per_tempo=360.0, root_prop=0.50)
        expected_total_alpha_out_added = 10 * 360.0
        self.assertAlmostEqual(OWNER_EMISSION_SHARE + MINER_EMISSION_SHARE + VALIDATOR_EMISSION_SHARE, 1.0, places=12)
        self.assertAlmostEqual(sim.total_owner_alpha, expected_total_alpha_out_added * 0.18, places=9)
        self.assertAlmostEqual(sim.total_miner_alpha, expected_total_alpha_out_added * 0.41, places=9)
        self.assertAlmostEqual(sim.total_validator_alpha, expected_total_alpha_out_added * 0.41, places=9)
        self.assertAlmostEqual(
            sim.final_pool.alpha_out - self.pool.alpha_out,
            expected_total_alpha_out_added,
            places=9,
        )

    def test_root_prop_cap_triggers_automatic_buyback_and_lifts_price(self) -> None:
        # At spot=0.2, tao_emit=18 -> alpha_inject_ideal = 90.
        # With alpha_emit=360 and root_prop=0.18 -> cap = 64.8 < 90 (CAP HIT -> buyback!)
        sim = simulate_tempos(
            self.pool,
            tempos=30,
            tao_emit_per_tempo=18.0,
            alpha_emit_per_tempo=360.0,
            root_prop=0.18,
        )
        self.assertGreater(sim.cap_triggered_tempos, 0)
        self.assertGreater(sim.total_tao_buyback, 0.0)
        self.assertGreater(sim.total_alpha_bought_back, 0.0)
        self.assertGreater(sim.final_pool.spot_price, self.pool.spot_price)
        self.assertGreater(sim.price_change_pct, 0.0)
        for step in sim.steps:
            if step.cap_triggered:
                self.assertGreater(step.tao_buyback, 0.0)
                self.assertGreater(step.spot_price_after, step.spot_price_before)

    def test_whale_stress_test_zero_fee_and_frontrun_loss(self) -> None:
        res_clean = whale_stress_test(self.pool, whale_tao=300.0)
        self.assertAlmostEqual(res_clean.round_trip_pnl_tao, 0.0, places=9)
        self.assertIn(res_clean.resilience_grade, ("A", "B", "C", "D", "F"))
        self.assertEqual(len(res_clean.rug_pull_scenarios), 4)
        self.assertAlmostEqual(
            res_clean.price_depth_targets_tao["+100%"],
            self.pool.tao_in * (math.sqrt(2.0) - 1.0),
            places=9,
        )

        # If an external holder dumps 500 alpha after whale enters, whale suffers round-trip loss
        res_frontrun = whale_stress_test(self.pool, whale_tao=300.0, external_frontrun_sell_alpha=500.0)
        self.assertLess(res_frontrun.round_trip_pnl_tao, 0.0)
        self.assertLess(res_frontrun.post_exit_spot_price, self.pool.spot_price)


# ---------------------------------------------------------------------------
# 3. Yuma Consensus v3 + Liquid Alpha Engine
# ---------------------------------------------------------------------------

class TestYumaConsensusEngine(unittest.TestCase):
    def test_incentives_and_dividends_sum_to_one(self) -> None:
        stakes = [5000.0, 3000.0, 2000.0]
        weights = [
            [0.50, 0.30, 0.20],
            [0.40, 0.40, 0.20],
            [0.35, 0.35, 0.30],
        ]
        res = run_yuma_consensus(stakes, weights, kappa=0.5)
        self.assertAlmostEqual(sum(res.normalized_stakes), 1.0, places=12)
        self.assertAlmostEqual(sum(res.miner_incentives), 1.0, places=12)
        self.assertAlmostEqual(sum(res.validator_dividends), 1.0, places=12)
        self.assertTrue(all(0.0 <= t <= 1.0 + 1e-12 for t in res.miner_trust))

    def test_weighted_consensus_threshold_exact(self) -> None:
        stakes = [0.4, 0.4, 0.2]
        # Descending: (0.9, 0.2) -> cum 0.2; (0.5, 0.4) -> cum 0.6 >= 0.5 => C = 0.5
        c = compute_weighted_consensus(stakes, [0.5, 0.5, 0.9], kappa=0.5)
        self.assertAlmostEqual(c, 0.5, places=12)

    def test_outlier_clipping_reduces_validator_dividend(self) -> None:
        stakes = [4000.0, 4000.0, 2000.0]  # V2 has 20% stake
        weights_aligned = [
            [0.5, 0.5],
            [0.5, 0.5],
            [0.5, 0.5],
        ]
        weights_outlier = [
            [0.5, 0.5],
            [0.5, 0.5],
            [0.95, 0.05],  # V2 sets severe outlier weight on miner 0
        ]
        res_aligned = run_yuma_consensus(stakes, weights_aligned, kappa=0.5, bond_penalty=1.0)
        res_outlier = run_yuma_consensus(stakes, weights_outlier, kappa=0.5, bond_penalty=1.0)

        # Aligned validator gets exact stake share (0.20); outlier gets strictly less!
        self.assertAlmostEqual(res_aligned.validator_dividends[2], 0.20, places=9)
        self.assertLess(res_outlier.validator_dividends[2], res_aligned.validator_dividends[2])
        self.assertLess(res_outlier.validator_dividend_efficiency[2], 1.0)
        self.assertGreater(res_outlier.clipping_loss_per_validator[2], 0.40)
        # Honest validators gain efficiency from clipping the outlier
        self.assertGreater(res_outlier.validator_dividend_efficiency[0], 1.0)
        self.assertAlmostEqual(sum(res_outlier.validator_dividends), 1.0, places=12)

    def test_junk_miner_outlier_yields_zero_incentive(self) -> None:
        stakes = [4500.0, 4500.0, 1000.0]
        weights = [
            [0.5, 0.5, 0.0],
            [0.5, 0.5, 0.0],
            [0.0, 0.0, 1.0],  # V2 votes exclusively for junk miner 2
        ]
        res = run_yuma_consensus(stakes, weights, kappa=0.5)
        self.assertAlmostEqual(res.consensus[2], 0.0, places=12)
        self.assertAlmostEqual(res.miner_incentives[2], 0.0, places=12)
        self.assertAlmostEqual(res.validator_dividends[2], 0.0, places=12)
        self.assertAlmostEqual(sum(res.validator_dividends), 1.0, places=12)

    def test_liquid_alpha_dynamics_vs_fixed_alpha(self) -> None:
        # Scenario: 3 validators, 3 miners.
        # Miner 0 has high established consensus; Miner 2 is an emerging low-consensus miner.
        stakes = [4000.0, 4000.0, 2000.0]
        w_t0 = [
            [0.70, 0.28, 0.02],
            [0.70, 0.28, 0.02],
            [0.65, 0.30, 0.05],
        ]
        # Tempo 1..3: V2 shifts weight onto emerging Miner 2 while V0/V1 keep old weights
        w_t1 = [
            [0.70, 0.28, 0.02],
            [0.70, 0.28, 0.02],
            [0.20, 0.20, 0.60],
        ]
        hist_liquid = simulate_yuma_tempos(
            stakes, [w_t0, w_t1, w_t1],
            kappa=0.5, bond_penalty=0.5,
            liquid_alpha_enabled=True, alpha_low=0.15, alpha_high=0.92,
        )
        hist_fixed = simulate_yuma_tempos(
            stakes, [w_t0, w_t1, w_t1],
            kappa=0.5, bond_penalty=0.5,
            liquid_alpha_enabled=False, alpha_low=0.15, alpha_high=0.92,
        )

        # Effective alpha for low-consensus emerging Miner 2 should be strictly lower (faster EMA)
        # than high-consensus Miner 0 when Liquid Alpha is enabled!
        alpha_m0 = hist_liquid[1].effective_alphas[2][0]
        alpha_m2 = hist_liquid[1].effective_alphas[2][2]
        self.assertLess(alpha_m2, alpha_m0)

        # Because Liquid Alpha lowers retention on low-consensus Miner 2, V2 accumulates
        # EMA bond on Miner 2 faster than under fixed high-alpha EMA!
        self.assertGreater(hist_liquid[2].ema_bonds[2][2], hist_fixed[2].ema_bonds[2][2])

    def test_bond_penalty_interpolation(self) -> None:
        stakes = [4000.0, 4000.0, 2000.0]
        weights = [[0.5, 0.5], [0.5, 0.5], [0.9, 0.1]]
        r_no_pen = run_yuma_consensus(stakes, weights, bond_penalty=0.0)
        r_full_pen = run_yuma_consensus(stakes, weights, bond_penalty=1.0)
        # Full bond penalty penalizes V2's outlier dividend more than zero bond penalty
        self.assertLess(r_full_pen.validator_dividends[2], r_no_pen.validator_dividends[2])

    def test_yuma_zero_weight_validator_edge_case(self) -> None:
        stakes = [5000.0, 3000.0, 2000.0]
        weights = [
            [0.6, 0.4],
            [0.5, 0.5],
            [0.0, 0.0],  # offline validator
        ]
        res = run_yuma_consensus(stakes, weights, kappa=0.5)
        self.assertAlmostEqual(res.validator_dividends[2], 0.0, places=12)
        self.assertAlmostEqual(sum(res.validator_dividends), 1.0, places=12)
        self.assertAlmostEqual(sum(res.miner_incentives), 1.0, places=12)


# ---------------------------------------------------------------------------
# 4. Pre-Flight Validator `set_weights` Auditor
# ---------------------------------------------------------------------------

class TestWeightAuditor(unittest.TestCase):
    def test_preset_healthy_high_score_no_fails(self) -> None:
        report = audit_weights(**get_audit_preset("healthy"))
        self.assertGreaterEqual(report.health_score, 85)
        self.assertEqual(report.overall_status, "PASS")
        self.assertEqual(len(report.checks), 7)
        self.assertFalse(any(c.status == "FAIL" for c in report.checks))

    def test_preset_whale_copy_flags_copy_risk(self) -> None:
        healthy = audit_weights(**get_audit_preset("healthy"))
        report = audit_weights(**get_audit_preset("whale-copy"))
        self.assertLess(report.health_score, healthy.health_score)
        self.assertGreaterEqual(report.max_peer_cosine_similarity, 0.995)
        copy_check = next(c for c in report.checks if c.id == "weight_copy_risk")
        self.assertEqual(copy_check.status, "FAIL")

    def test_preset_clipping_risk_low_score_and_multiple_fails(self) -> None:
        report = audit_weights(**get_audit_preset("clipping-risk"))
        self.assertLess(report.health_score, 60)
        self.assertEqual(report.overall_status, "FAIL")
        clip_check = next(c for c in report.checks if c.id == "consensus_clipping")
        max_w_check = next(c for c in report.checks if c.id == "max_weight_limit")
        self.assertEqual(clip_check.status, "FAIL")
        self.assertEqual(max_w_check.status, "FAIL")
        self.assertGreater(report.clipping_loss_pct, 50.0)

    def test_nan_and_negative_weights_rejected(self) -> None:
        preset = get_audit_preset("healthy")
        preset["proposed_weights"] = [float("nan"), -0.2, 0.5, 0.5, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]
        report = audit_weights(**preset)
        num_chk = next(c for c in report.checks if c.id == "numeric_integrity")
        self.assertEqual(num_chk.status, "FAIL")

    def test_min_allowed_weights_violation(self) -> None:
        preset = get_audit_preset("healthy")
        preset["proposed_weights"] = [0.5, 0.5, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]
        preset["min_allowed_weights"] = 4
        report = audit_weights(**preset)
        min_chk = next(c for c in report.checks if c.id == "min_allowed_weights")
        self.assertEqual(min_chk.status, "FAIL")

    def test_commit_reveal_staleness_fail(self) -> None:
        preset = get_audit_preset("healthy")
        preset["blocks_since_last_update"] = 800
        preset["tempo"] = 360
        report = audit_weights(**preset)
        cr_chk = next(c for c in report.checks if c.id == "commit_reveal_staleness")
        self.assertEqual(cr_chk.status, "FAIL")

    def test_math_helpers_cosine_and_gini(self) -> None:
        self.assertAlmostEqual(cosine_similarity([1.0, 2.0, 3.0], [2.0, 4.0, 6.0]), 1.0, places=12)
        self.assertAlmostEqual(cosine_similarity([1.0, 0.0], [0.0, 1.0]), 0.0, places=12)
        self.assertAlmostEqual(gini_coefficient([1.0, 1.0, 1.0, 1.0]), 0.0, places=12)
        self.assertAlmostEqual(gini_coefficient([0.0, 0.0, 0.0, 1.0]), 0.75, places=12)


# ---------------------------------------------------------------------------
# 5. Subnet Test Harness Scaffolder
# ---------------------------------------------------------------------------

class TestScaffoldGenerator(unittest.TestCase):
    def test_scaffold_generates_compilable_and_runnable_harness(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            res = generate_test_harness(netuid=19, out_dir=tmp, network="finney")
            self.assertTrue(res["syntax_verified"])
            self.assertEqual(res["netuid"], 19)
            self.assertEqual(len(res["files"]), 4)

            py_files = [Path(f) for f in res["files"] if f.endswith(".py")]
            self.assertEqual(len(py_files), 3)
            for pf in py_files:
                self.assertTrue(pf.exists())
                src = pf.read_text(encoding="utf-8")
                compile(src, str(pf), "exec")

            # Execute every generated test_* function inside a clean subprocess!
            runner = (
                "import sys; sys.path.insert(0, r'" + tmp + "'); "
                "import test_subnet_19_dtao as d, test_subnet_19_yuma as y; "
                "fns = [fn for m in (d, y) for k, fn in vars(m).items() if k.startswith('test_')]; "
                "assert len(fns) >= 7; "
                "[fn() for fn in fns]; "
                "print('EXECUTED', len(fns))"
            )
            proc = subprocess.run(
                [sys.executable, "-c", runner],
                capture_output=True,
                text=True,
                check=True,
            )
            self.assertIn("EXECUTED 7", proc.stdout)

    def test_scaffold_seeded_from_live_snapshot(self) -> None:
        fake_snap = {
            "subnet": {
                "tao_in": 9999.5,
                "alpha_in": 50000.0,
                "alpha_out": 25000.0,
                "tempo": 180,
                "min_allowed_weights": 2,
                "max_weights_limit": 0.75,
                "kappa": 0.5,
                "commit_reveal_enabled": True,
                "liquid_alpha_enabled": True,
            }
        }
        with tempfile.TemporaryDirectory() as tmp:
            res = generate_test_harness(netuid=8, out_dir=tmp, live_snapshot=fake_snap)
            self.assertTrue(res["seeded_from_live"])
            conftest_src = (Path(tmp) / "conftest.py").read_text(encoding="utf-8")
            self.assertIn("9999.500000", conftest_src)
            self.assertIn("self.tempo = 180", conftest_src)


# ---------------------------------------------------------------------------
# 6. CLI Subcommands End-to-End
# ---------------------------------------------------------------------------

class TestCLI(unittest.TestCase):
    def _run_cli(self, *args: str) -> subprocess.CompletedProcess:
        return subprocess.run(
            [sys.executable, str(_REPO_ROOT / "taopulse.py"), *args],
            capture_output=True,
            text=True,
            cwd=str(_REPO_ROOT),
        )

    def test_cli_sim_amm_json(self) -> None:
        proc = self._run_cli(
            "sim-amm", "--tao", "1200", "--alpha", "6000", "--stake", "200",
            "--tempos", "10", "--root-prop", "0.18", "--json",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        data = json.loads(proc.stdout)
        self.assertAlmostEqual(data["initial_pool"]["spot_price"], 0.2, places=9)
        self.assertLess(data["stake_simulation"]["k_drift"], 1e-9)
        self.assertGreater(data["tempo_simulation"]["price_change_pct"], 0.0)

    def test_cli_audit_weights_json_and_fail_under(self) -> None:
        p_ok = self._run_cli("audit-weights", "--preset", "healthy", "--fail-under", "85", "--json")
        self.assertEqual(p_ok.returncode, 0, p_ok.stderr)
        d_ok = json.loads(p_ok.stdout)
        self.assertGreaterEqual(d_ok["health_score"], 85)

        p_bad = self._run_cli("audit-weights", "--preset", "clipping-risk", "--fail-under", "60", "--json")
        self.assertEqual(p_bad.returncode, 2)
        d_bad = json.loads(p_bad.stdout)
        self.assertLess(d_bad["health_score"], 60)

    def test_cli_scaffold_json(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            proc = self._run_cli("scaffold", "--netuid", "1", "--out", tmp, "--json")
            self.assertEqual(proc.returncode, 0, proc.stderr)
            data = json.loads(proc.stdout)
            self.assertTrue(data["syntax_verified"])
            self.assertEqual(len(data["files"]), 4)


# ---------------------------------------------------------------------------
# 7. Live Bittensor Finney Mainnet & Testnet RPC Integration Tests
# ---------------------------------------------------------------------------

class TestLiveSubtensorRPC(unittest.TestCase):
    def test_live_finney_network_overview_and_subnet_1(self) -> None:
        with SubtensorRPCClient(network="finney", timeout=20.0) as client:
            overview = client.get_network_overview()
            self.assertEqual(overview.chain, "Bittensor")
            self.assertEqual(overview.spec_name, "node-subtensor")
            self.assertGreater(overview.spec_version, 0)
            self.assertGreater(overview.block_number, 9_000_000)
            self.assertGreater(overview.total_networks, 50)
            self.assertIsNotNone(overview.total_issuance_tao)
            self.assertGreater(overview.total_issuance_tao, 5_000_000.0)

            sn1 = client.get_subnet_state(1)
            self.assertEqual(sn1.netuid, 1)
            self.assertGreater(sn1.tao_in, 100.0)
            self.assertGreater(sn1.alpha_in, 1000.0)
            self.assertGreater(sn1.alpha_out, 1000.0)
            self.assertGreater(sn1.spot_price, 0.0)
            self.assertIsNotNone(sn1.moving_price)
            self.assertGreater(sn1.moving_price, 0.0)
            self.assertGreater(sn1.pool_k, 0.0)
            self.assertIsNotNone(sn1.tempo)
            self.assertIsNotNone(sn1.subnetwork_n)
            self.assertGreater(sn1.subnetwork_n, 0)

    def test_live_finney_blake2_128_concat_liquid_alpha_storage(self) -> None:
        # Subnet 117 on Finney has LiquidAlphaOn stored under Blake2b-128Concat
        with SubtensorRPCClient(network="finney", timeout=20.0) as client:
            sn117 = client.get_subnet_state(117)
            self.assertIn("LiquidAlphaOn", sn117.storage_keys)
            self.assertTrue(
                sn117.storage_keys["LiquidAlphaOn"].endswith("153b4effa684efce4861e1aec4052ded7500")
            )
            self.assertIsInstance(sn117.liquid_alpha_enabled, bool)

    def test_live_testnet_network_overview_and_subnet_1(self) -> None:
        with SubtensorRPCClient(network="testnet", timeout=20.0) as client:
            overview = client.get_network_overview()
            self.assertEqual(overview.chain, "Bittensor")
            self.assertEqual(overview.spec_name, "node-subtensor")
            self.assertGreater(overview.block_number, 8_000_000)
            self.assertGreater(overview.total_networks, 10)

            sn1 = client.get_subnet_state(1)
            self.assertEqual(sn1.netuid, 1)
            self.assertGreater(sn1.tao_in, 0.0)
            self.assertGreater(sn1.alpha_in, 0.0)
            self.assertGreater(sn1.alpha_out, 0.0)
            self.assertGreater(sn1.spot_price, 0.0)

    def test_live_cli_finney_json(self) -> None:
        proc = subprocess.run(
            [sys.executable, str(_REPO_ROOT / "taopulse.py"), "live", "--network", "finney", "--netuid", "1", "--json"],
            capture_output=True,
            text=True,
            cwd=str(_REPO_ROOT),
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        data = json.loads(proc.stdout)
        self.assertEqual(data["network"]["chain"], "Bittensor")
        self.assertGreater(data["subnet"]["tao_in"], 0.0)
        self.assertGreater(data["subnet"]["spot_price"], 0.0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
