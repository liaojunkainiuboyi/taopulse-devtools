#!/usr/bin/env python3
"""
TaoPulse CLI — Bittensor Developer Tools & Subnet Economics Suite.

Zero external pip dependencies (Python stdlib only). Run instantly:
  python taopulse.py live --network finney --netuid 1
  python taopulse.py sim-amm --tao 1200 --alpha 6000 --stake 200 --tempos 30 --root-prop 0.18
  python taopulse.py audit-weights --preset healthy
  python taopulse.py scaffold --netuid 1 --out ./subnet_tests
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

_ROOT_DIR = str(Path(__file__).resolve().parent)
if _ROOT_DIR not in sys.path:
    sys.path.insert(0, _ROOT_DIR)

from core import __version__
from core.dtao_engine import (
    PoolState,
    simulate_stake,
    simulate_tempos,
    slippage_curve,
    whale_stress_test,
)
from core.scaffold import generate_test_harness
from core.subtensor_rpc import SubtensorRPCClient, SubtensorRPCError
from core.yuma_engine import audit_weights, get_audit_preset


def _hr(width: int = 74, char: str = "-") -> str:
    return char * width


def _banner(title: str) -> str:
    return f"\n{'=' * 74}\n  TAOPULSE v{__version__}  |  {title}\n{'=' * 74}"


def _bar(value: float, max_value: float, width: int = 24) -> str:
    if max_value <= 0:
        return "[" + " " * width + "]"
    filled = int(round(max(0.0, min(1.0, value / max_value)) * width))
    return "[" + "#" * filled + "." * (width - filled) + "]"


# ---------------------------------------------------------------------------
# Subcommand: live
# ---------------------------------------------------------------------------

def cmd_live(args: argparse.Namespace) -> int:
    try:
        with SubtensorRPCClient(
            network=args.network,
            endpoint=args.rpc_url,
            timeout=args.timeout,
        ) as client:
            snap = client.get_full_snapshot(netuid=args.netuid)
    except SubtensorRPCError as exc:
        print(f"ERROR: Failed to query Subtensor RPC: {exc}", file=sys.stderr)
        return 1

    if args.json:
        print(json.dumps(snap, indent=2))
        return 0

    net = snap["network"]
    sn = snap["subnet"]

    print(_banner(f"LIVE SUBTENSOR TELEMETRY ({net['network'].upper()} | NETUID {sn['netuid']})"))
    print(f"  Endpoint        : {net['endpoint']}")
    print(f"  Chain / Node    : {net['chain']} | {net['node_version']}")
    print(f"  Runtime Spec    : {net['spec_name']} v{net['spec_version']}")
    print(f"  Block Height    : #{net['block_number']:,}  (Syncing: {net['is_syncing']} | Peers: {net['peers']})")
    print(f"  Total Subnets   : {net['total_networks']}")
    if net["total_issuance_tao"] is not None:
        print(f"  Total Issuance  : {net['total_issuance_tao']:,.2f} TAO")
    if net["total_stake_tao"] is not None:
        print(f"  Total Stake     : {net['total_stake_tao']:,.2f} TAO")
    print(f"  RPC Latency     : {net['latency_ms']:.2f} ms (batched HTTPS JSON-RPC)")

    print(_hr())
    print(f"  SUBNET #{sn['netuid']} DYNAMIC TAO (dTAO) ON-CHAIN STATE")
    print(_hr())
    print(f"  SubnetTAO       : {sn['tao_in']:,.6f} TAO  ({sn['tao_in_rao']:,} RAO)")
    print(f"  SubnetAlphaIn   : {sn['alpha_in']:,.6f} ALPHA ({sn['alpha_in_rao']:,} RAO)")
    print(f"  SubnetAlphaOut  : {sn['alpha_out']:,.6f} ALPHA ({sn['alpha_out_rao']:,} RAO)")
    print(f"  Spot Price      : {sn['spot_price']:.8f} TAO/ALPHA")
    if sn["moving_price"] is not None:
        spread = f" ({sn['moving_price_spread_pct']:+.2f}%)" if sn["moving_price_spread_pct"] is not None else ""
        print(f"  Moving Price    : {sn['moving_price']:.8f} TAO/ALPHA{spread}")
    print(f"  Constant k      : {sn['pool_k']:,.2f}")
    print(f"  FDV Market Cap  : {sn['market_cap_tao']:,.2f} TAO")

    print(_hr())
    print(f"  SUBNET #{sn['netuid']} YUMA & HYPERPARAMETERS")
    print(_hr())
    print(f"  Active UIDs (N) : {sn['subnetwork_n']}   |  Tempo: {sn['tempo']} blocks  |  Mechanism: {sn['subnet_mechanism']}")
    max_w_str = f"{sn['max_weights_limit']:.4f} (u16={sn['max_weights_limit_u16']})" if sn["max_weights_limit"] is not None else "N/A"
    kappa_str = f"{sn['kappa']:.4f} (u16={sn['kappa_u16']})" if sn["kappa"] is not None else "N/A"
    print(f"  MinWeights      : {sn['min_allowed_weights']}  |  MaxWeightsLimit: {max_w_str}")
    cr_str = str(sn["commit_reveal_enabled"]) if sn["commit_reveal_enabled"] is not None else "False (default)"
    print(f"  Kappa           : {kappa_str}  |  Commit-Reveal: {cr_str}")
    la_str = str(sn["liquid_alpha_enabled"]) if sn["liquid_alpha_enabled"] is not None else "False (default)"
    if sn["alpha_low"] is not None and sn["alpha_high"] is not None:
        la_str += f" (alpha_low={sn['alpha_low']:.4f}, alpha_high={sn['alpha_high']:.4f})"
    print(f"  Liquid Alpha    : {la_str}")
    print("=" * 74)
    return 0


# ---------------------------------------------------------------------------
# Subcommand: sim-amm
# ---------------------------------------------------------------------------

def cmd_sim_amm(args: argparse.Namespace) -> int:
    tao_in = args.tao
    alpha_in = args.alpha
    alpha_out = args.alpha_out
    source_note = "custom parameters"

    if args.live:
        try:
            with SubtensorRPCClient(network=args.live) as client:
                sn = client.get_subnet_state(args.netuid)
            if sn.tao_in > 0 and sn.alpha_in > 0:
                tao_in = sn.tao_in
                alpha_in = sn.alpha_in
                alpha_out = sn.alpha_out
                source_note = f"live {args.live} netuid={args.netuid}"
        except SubtensorRPCError as exc:
            print(f"ERROR: Could not load live pool state: {exc}", file=sys.stderr)
            return 1

    pool = PoolState(
        netuid=args.netuid,
        tao_in=tao_in,
        alpha_in=alpha_in,
        alpha_out=alpha_out,
        fee_rate=args.fee_rate,
    )

    stake_res = simulate_stake(pool, args.stake)
    curve = slippage_curve(pool, max_tao=max(args.stake * 2.5, pool.tao_in * 0.5), steps=10)
    tempo_res = simulate_tempos(
        pool,
        tempos=args.tempos,
        tao_emit_per_tempo=args.tao_emit,
        alpha_emit_per_tempo=args.alpha_emit,
        root_prop=args.root_prop,
    )
    whale_tao = args.whale if args.whale is not None else max(args.stake * 2.0, pool.tao_in * 0.25)
    whale_res = whale_stress_test(pool, whale_tao=whale_tao)

    payload = {
        "source": source_note,
        "initial_pool": pool.to_dict(),
        "stake_simulation": stake_res.to_dict(),
        "slippage_curve": curve,
        "tempo_simulation": tempo_res.to_dict(),
        "whale_stress_test": whale_res.to_dict(),
    }

    if args.json:
        print(json.dumps(payload, indent=2))
        return 0

    print(_banner(f"DYNAMIC TAO (dTAO) AMM & EMISSION SIMULATOR ({source_note})"))
    print(f"  Initial Pool    : {pool.tao_in:,.2f} TAO  |  {pool.alpha_in:,.2f} ALPHA_in  |  {pool.alpha_out:,.2f} ALPHA_out")
    print(f"  Spot Price      : {pool.spot_price:.6f} TAO/ALPHA  |  k = {pool.k:,.2f}")

    print(_hr())
    print(f"  1. STAKE SWAP SIMULATION ({args.stake:,.2f} TAO -> ALPHA)")
    print(_hr())
    print(f"  Alpha Received  : {stake_res.output_amount:,.6f} ALPHA")
    print(f"  Effective Price : {stake_res.effective_price:.6f} TAO/ALPHA")
    print(f"  Spot After Swap : {stake_res.spot_price_after:.6f} TAO/ALPHA  (Price Impact: {stake_res.price_impact_pct:+.2f}%)")
    print(f"  Slippage        : {stake_res.slippage_pct:.2f}%   |  k drift: {stake_res.k_drift:.2e}")

    print(_hr())
    print(f"  2. MULTI-TEMPO EMISSIONS & ROOT PROPORTION CAP ({args.tempos} tempos = {tempo_res.total_blocks:,} blocks)")
    print(_hr())
    print(f"  Config          : tao_emit={args.tao_emit}/tempo, alpha_emit={args.alpha_emit}/tempo, root_prop={args.root_prop}")
    print(f"  Cap Triggered   : {tempo_res.cap_triggered_tempos} / {tempo_res.tempos} tempos")
    print(f"  Spot Price      : {tempo_res.initial_pool.spot_price:.6f} -> {tempo_res.final_pool.spot_price:.6f} TAO/ALPHA ({tempo_res.price_change_pct:+.2f}%)")
    print(f"  Chain Buybacks  : {tempo_res.total_tao_buyback:,.4f} TAO bought back {tempo_res.total_alpha_bought_back:,.4f} ALPHA")
    print(
        f"  Alpha_out Split : Owner(18%)={tempo_res.total_owner_alpha:,.1f} | "
        f"Miners(41%)={tempo_res.total_miner_alpha:,.1f} | "
        f"Validators(41%)={tempo_res.total_validator_alpha:,.1f}"
    )
    print(f"  Final Pool      : {tempo_res.final_pool.tao_in:,.2f} TAO  |  {tempo_res.final_pool.alpha_in:,.2f} ALPHA_in")

    print(_hr())
    print(f"  3. SLIPPAGE CURVE PREVIEW")
    print(_hr())
    max_slip = max(pt["slippage_pct"] for pt in curve) if curve else 1.0
    for pt in curve[::2]:
        bar = _bar(pt["slippage_pct"], max(max_slip, 1.0), width=20)
        print(
            f"  Stake {pt['tao_in_trade']:8.1f} TAO ({pt['pool_ratio_pct']:5.1f}% pool) -> "
            f"slip {pt['slippage_pct']:6.2f}% | impact {pt['price_impact_pct']:+6.2f}% {bar}"
        )

    print(_hr())
    print(f"  4. WHALE STRESS TEST ({whale_tao:,.1f} TAO = {whale_res.whale_share_of_pool_pct:.1f}% of pool)")
    print(_hr())
    print(
        f"  Resilience Grade: [{whale_res.resilience_grade}]  |  "
        f"Peak Price: {whale_res.peak_spot_price:.6f} ({whale_res.entry_swap.price_impact_pct:+.2f}%)"
    )
    print(
        f"  Depth Targets   : +10%={whale_res.price_depth_targets_tao['+10%']:,.1f} TAO | "
        f"+25%={whale_res.price_depth_targets_tao['+25%']:,.1f} TAO | "
        f"+50%={whale_res.price_depth_targets_tao['+50%']:,.1f} TAO"
    )
    rug25 = whale_res.rug_pull_scenarios[1]
    print(
        f"  25% Alpha Dump  : drains {rug25['tao_drained']:,.1f} TAO "
        f"({rug25['pool_tao_drained_pct']:.1f}% of pool), price {rug25['price_drawdown_pct']:+.2f}%"
    )
    print("=" * 74)
    return 0


# ---------------------------------------------------------------------------
# Subcommand: audit-weights
# ---------------------------------------------------------------------------

def cmd_audit_weights(args: argparse.Namespace) -> int:
    if args.file:
        path = Path(args.file)
        if not path.exists():
            print(f"ERROR: Audit JSON file not found: {path}", file=sys.stderr)
            return 1
        params = json.loads(path.read_text(encoding="utf-8"))
        params.setdefault("source_label", str(path))
    else:
        params = get_audit_preset(args.preset)

    report = audit_weights(**params)

    if args.json:
        print(json.dumps(report.to_dict(), indent=2))
    else:
        print(_banner(f"PRE-FLIGHT VALIDATOR `set_weights` AUDITOR ({report.preset_or_source})"))
        bar = _bar(report.health_score, 100.0, width=28)
        print(f"  Health Score    : {report.health_score}/100  {bar}  [{report.overall_status}]")
        print(
            f"  Summary Metrics : Clipping={report.clipping_loss_pct:.2f}% | "
            f"DivEff={report.dividend_efficiency:.2f}x | "
            f"MaxCos={report.max_peer_cosine_similarity:.4f} | "
            f"Gini={report.gini_coefficient:.4f}"
        )
        print(_hr())
        print(f"  {'STATUS':<8} {'CHECK':<42} {'METRIC'}")
        print(_hr())
        for chk in report.checks:
            print(f"  [{chk.status:<4}]   {chk.name:<42} {chk.metric}")
        print(_hr())
        print("  RECOMMENDATIONS:")
        for rec in report.recommendations:
            print(f"   * {rec}")
        print("=" * 74)

    if args.fail_under is not None and report.health_score < args.fail_under:
        return 2
    return 0


# ---------------------------------------------------------------------------
# Subcommand: scaffold
# ---------------------------------------------------------------------------

def cmd_scaffold(args: argparse.Namespace) -> int:
    live_snap: Optional[Dict[str, Any]] = None
    if args.fetch_live:
        try:
            with SubtensorRPCClient(network=args.network) as client:
                live_snap = client.get_full_snapshot(netuid=args.netuid)
        except SubtensorRPCError as exc:
            print(f"ERROR: Failed fetching live state for scaffold: {exc}", file=sys.stderr)
            return 1

    result = generate_test_harness(
        netuid=args.netuid,
        out_dir=args.out,
        network=args.network,
        live_snapshot=live_snap,
    )

    if args.json:
        print(json.dumps(result, indent=2))
        return 0

    print(_banner(f"SUBNET TEST HARNESS SCAFFOLD (NETUID {result['netuid']})"))
    print(f"  Output Dir      : {result['out_dir']}")
    print(f"  Network         : {result['network']} (Live-seeded: {result['seeded_from_live']})")
    print(f"  Syntax Verified : {result['syntax_verified']} (Python compile() check passed)")
    print(_hr())
    print("  Generated Files:")
    for fpath in result["files"]:
        print(f"   + {fpath}")
    print("=" * 74)
    return 0


# ---------------------------------------------------------------------------
# Argument Parser
# ---------------------------------------------------------------------------

def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="taopulse",
        description="TaoPulse — Bittensor Live Subtensor Telemetry, dTAO AMM Simulator, Yuma Consensus & Weight Safety CLI",
    )
    parser.add_argument("--version", action="version", version=f"TaoPulse {__version__}")

    sub = parser.add_subparsers(dest="command", required=True)

    # live
    p_live = sub.add_parser("live", help="Query live Bittensor Finney or Testnet Subtensor RPC state")
    p_live.add_argument("--network", choices=["finney", "testnet"], default="finney")
    p_live.add_argument("--netuid", type=int, default=1, help="Subnet UID to inspect (default: 1)")
    p_live.add_argument("--rpc-url", type=str, default=None, help="Optional custom HTTPS/HTTP JSON-RPC URL")
    p_live.add_argument("--timeout", type=float, default=15.0, help="RPC timeout in seconds")
    p_live.add_argument("--json", action="store_true", help="Output raw JSON")
    p_live.set_defaults(func=cmd_live)

    # sim-amm
    p_amm = sub.add_parser("sim-amm", help="Simulate Dynamic TAO (dTAO) AMM swaps, emissions & whale stress")
    p_amm.add_argument("--netuid", type=int, default=1)
    p_amm.add_argument("--tao", type=float, default=1200.0, help="Initial pool TAO reserve")
    p_amm.add_argument("--alpha", type=float, default=6000.0, help="Initial pool Alpha_in reserve")
    p_amm.add_argument("--alpha-out", type=float, default=10000.0, help="Initial circulating Alpha_out")
    p_amm.add_argument("--stake", type=float, default=200.0, help="Simulated TAO stake trade size")
    p_amm.add_argument("--tempos", type=int, default=30, help="Number of 360-block tempos to simulate")
    p_amm.add_argument("--tao-emit", type=float, default=18.0, help="TAO emitted per tempo to this subnet")
    p_amm.add_argument("--alpha-emit", type=float, default=360.0, help="Alpha emitted per tempo to alpha_out")
    p_amm.add_argument("--root-prop", type=float, default=0.18, help="Root proportion alpha injection cap ratio")
    p_amm.add_argument("--fee-rate", type=float, default=0.0, help="Optional AMM swap fee rate (default: 0.0)")
    p_amm.add_argument("--whale", type=float, default=None, help="Whale stress-test stake size in TAO")
    p_amm.add_argument("--live", choices=["finney", "testnet"], default=None, help="Seed reserves live from chain")
    p_amm.add_argument("--json", action="store_true", help="Output raw JSON")
    p_amm.set_defaults(func=cmd_sim_amm)

    # audit-weights
    p_audit = sub.add_parser("audit-weights", help="Run 7-point pre-flight validator set_weights safety audit")
    grp = p_audit.add_mutually_exclusive_group()
    grp.add_argument("--preset", choices=["healthy", "whale-copy", "clipping-risk"], default="healthy")
    grp.add_argument("--file", type=str, default=None, help="Path to custom JSON audit payload")
    p_audit.add_argument("--fail-under", type=int, default=None, help="Exit with code 2 if score < threshold (for CI)")
    p_audit.add_argument("--json", action="store_true", help="Output raw JSON")
    p_audit.set_defaults(func=cmd_audit_weights)

    # scaffold
    p_scaf = sub.add_parser("scaffold", help="Generate runnable pytest subnet validation & dTAO test harness")
    p_scaf.add_argument("--netuid", type=int, default=1, help="Subnet UID")
    p_scaf.add_argument("--out", type=str, required=True, help="Output directory path")
    p_scaf.add_argument("--network", choices=["finney", "testnet"], default="finney")
    p_scaf.add_argument("--fetch-live", action="store_true", help="Seed fixture values from live Subtensor RPC")
    p_scaf.add_argument("--json", action="store_true", help="Output raw JSON")
    p_scaf.set_defaults(func=cmd_scaffold)

    return parser


def main(argv: Optional[List[str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
