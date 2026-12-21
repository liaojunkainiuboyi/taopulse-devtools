"""
TaoPulse — Bittensor Subnet Economics, Live Subtensor RPC, Yuma Consensus v3
& Validator Safety DevTools Suite (100% Python stdlib, zero pip dependencies).
"""

from __future__ import annotations

from core.dtao_engine import (
    DEFAULT_BLOCKS_PER_TEMPO,
    MINER_EMISSION_SHARE,
    OWNER_EMISSION_SHARE,
    VALIDATOR_EMISSION_SHARE,
    PoolState,
    SwapResult,
    TempoSimulationResult,
    TempoStep,
    WhaleStressResult,
    simulate_stake,
    simulate_tempos,
    simulate_unstake,
    slippage_curve,
    whale_stress_test,
)
from core.scaffold import generate_test_harness
from core.subtensor_rpc import (
    NETWORK_ENDPOINTS,
    RAO_PER_TAO,
    NetworkSnapshot,
    SubnetOnChainState,
    SubtensorRPCClient,
    SubtensorRPCError,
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
    AuditCheck,
    WeightAuditReport,
    YumaConsensusResult,
    audit_weights,
    compute_weighted_consensus,
    cosine_similarity,
    get_audit_preset,
    gini_coefficient,
    run_yuma_consensus,
    simulate_yuma_tempos,
)

__version__ = "1.0.0"

__all__ = [
    "__version__",
    # Subtensor RPC
    "NETWORK_ENDPOINTS",
    "RAO_PER_TAO",
    "SubtensorRPCClient",
    "SubtensorRPCError",
    "NetworkSnapshot",
    "SubnetOnChainState",
    "xxhash64",
    "twox64",
    "twox64_concat",
    "twox128",
    "blake2b_128",
    "blake2b_128_concat",
    "encode_u16_le",
    "build_storage_key",
    "rao_to_tao",
    "decode_u16",
    "decode_u64",
    "decode_bool",
    "decode_i96f32",
    "decode_u16_pair",
    # dTAO AMM & Emissions
    "DEFAULT_BLOCKS_PER_TEMPO",
    "OWNER_EMISSION_SHARE",
    "MINER_EMISSION_SHARE",
    "VALIDATOR_EMISSION_SHARE",
    "PoolState",
    "SwapResult",
    "TempoStep",
    "TempoSimulationResult",
    "WhaleStressResult",
    "simulate_stake",
    "simulate_unstake",
    "slippage_curve",
    "simulate_tempos",
    "whale_stress_test",
    # Yuma Consensus v3 + Auditor
    "YumaConsensusResult",
    "AuditCheck",
    "WeightAuditReport",
    "compute_weighted_consensus",
    "run_yuma_consensus",
    "simulate_yuma_tempos",
    "cosine_similarity",
    "gini_coefficient",
    "audit_weights",
    "get_audit_preset",
    # Scaffold
    "generate_test_harness",
]
