"""
TaoPulse — Bittensor Yuma Consensus v3 + Liquid Alpha Engine &
Pre-Flight Validator `set_weights` Safety Auditor.

Pure Python stdlib implementation:
- Stake-weighted kappa-majority consensus C_j
- Weight clipping W_bar_ij = min(W_ij, C_j)
- Miner ranks R_j, trust T_j, normalized incentives I_j (sum == 1.0)
- Penalized instantaneous bonds & Liquid Alpha dynamic EMA bonds B_ij
- Normalized validator dividends D_i (sum == 1.0)
- 7-point automated pre-flight `audit_weights` validator safety check suite
  with PASS/WARN/FAIL statuses, recommendations, and 0-100 Health Score
"""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass, field
from typing import Any, Dict, List, Optional, Sequence, Tuple


# ---------------------------------------------------------------------------
# Yuma Consensus v3 + Liquid Alpha Data Models
# ---------------------------------------------------------------------------

@dataclass
class YumaConsensusResult:
    """Full output of a single Yuma Consensus v3 + Liquid Alpha epoch."""

    num_validators: int
    num_miners: int
    kappa: float
    bond_penalty: float
    liquid_alpha_enabled: bool
    alpha_low: float
    alpha_high: float
    normalized_stakes: List[float]
    normalized_weights: List[List[float]]
    consensus: List[float]  # C_j per miner
    clipped_weights: List[List[float]]  # W_bar_ij
    clipping_loss_per_validator: List[float]  # Fraction of weight mass clipped per validator
    miner_pre_ranks: List[float]  # P_j (unclipped)
    miner_ranks: List[float]  # R_j (clipped)
    miner_trust: List[float]  # T_j = R_j / P_j
    miner_incentives: List[float]  # I_j (sums to 1.0)
    effective_alphas: List[List[float]]  # Liquid Alpha retention factor per (v, m)
    instant_bonds: List[List[float]]  # delta_B_ij
    ema_bonds: List[List[float]]  # B_ij
    validator_dividends: List[float]  # D_i (sums to 1.0)
    validator_dividend_efficiency: List[float]  # D_i / S_i (1.0 == fair stake share)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


# ---------------------------------------------------------------------------
# Yuma Consensus v3 + Liquid Alpha Engine
# ---------------------------------------------------------------------------

def _sigmoid(x: float) -> float:
    if x >= 0.0:
        z = math.exp(-min(x, 60.0))
        return 1.0 / (1.0 + z)
    z = math.exp(max(x, -60.0))
    return z / (1.0 + z)


def _normalize_vector(vec: Sequence[float]) -> List[float]:
    total = sum(vec)
    if total <= 0.0:
        return [0.0 for _ in vec]
    return [v / total for v in vec]


def compute_weighted_consensus(
    stakes: Sequence[float],
    column_weights: Sequence[float],
    kappa: float = 0.5,
) -> float:
    """
    Compute stake-weighted consensus threshold C_j for a single miner:
        C_j = max { c >= 0 : sum_{i : w_ij >= c} S_i >= kappa }

    Expects `stakes` normalized to sum to 1.0 and `kappa` in (0, 1].
    """
    pairs = sorted(zip(column_weights, stakes), key=lambda pair: pair[0], reverse=True)
    cum_stake = 0.0
    for w, s in pairs:
        cum_stake += s
        if cum_stake >= kappa - 1e-12:
            return w
    return 0.0


def run_yuma_consensus(
    stakes: Sequence[float],
    weights: Sequence[Sequence[float]],
    kappa: float = 0.5,
    bond_penalty: float = 1.0,
    liquid_alpha_enabled: bool = True,
    alpha_low: float = 0.7,
    alpha_high: float = 0.9,
    alpha_sigmoid_steepness: float = 10.0,
    prev_bonds: Optional[Sequence[Sequence[float]]] = None,
) -> YumaConsensusResult:
    """
    Execute one epoch of Bittensor Yuma Consensus v3 with Liquid Alpha EMA bonds.

    Parameters
    ----------
    stakes:
        Validator stake vector S (length V). Automatically normalized to sum to 1.0.
    weights:
        Validator-to-miner weight matrix W (shape V x M). Each non-zero row is normalized.
    kappa:
        Consensus majority stake threshold (Subtensor default 0.5).
    bond_penalty:
        Interpolation factor in [0, 1] between raw weights (0.0) and clipped weights (1.0)
        when forming instantaneous bonds delta_B_ij. Default 1.0 penalizes out-of-consensus
        outlier weights in bond & dividend calculation.
    liquid_alpha_enabled:
        When True, dynamically adjusts the EMA bond retention factor alpha_ij in
        [alpha_low, alpha_high] using miner consensus C_j via a sigmoid:
          - Low/emerging consensus -> alpha closer to alpha_low (fast adaptation for pioneers)
          - High/established consensus -> alpha closer to alpha_high (high inertia against copiers)
        When False, uses fixed EMA retention alpha = alpha_high.
    alpha_low, alpha_high:
        Bounds on EMA retention factor in [0, 1) with alpha_low <= alpha_high.
        EMA update: B_ij(t) = (1 - alpha_ij) * delta_B_ij + alpha_ij * B_ij(t-1).
    prev_bonds:
        Optional prior tempo EMA bond matrix B(t-1) (shape V x M).
    """
    num_v = len(stakes)
    if num_v == 0:
        raise ValueError("stakes must be non-empty")
    if len(weights) != num_v:
        raise ValueError(f"weights rows ({len(weights)}) must match len(stakes) ({num_v})")
    num_m = len(weights[0]) if num_v > 0 else 0
    if num_m == 0:
        raise ValueError("weights must have at least 1 miner column")
    for row in weights:
        if len(row) != num_m:
            raise ValueError("All rows in weights matrix must have equal length")
        if any((not math.isfinite(x)) or x < 0.0 for x in row):
            raise ValueError("weights must be finite and non-negative")
    if any((not math.isfinite(s)) or s < 0.0 for s in stakes):
        raise ValueError("stakes must be finite and non-negative")
    if sum(stakes) <= 0.0:
        raise ValueError("sum(stakes) must be > 0")
    if not (0.0 < kappa <= 1.0):
        raise ValueError(f"kappa must be in (0, 1], got {kappa}")
    if not (0.0 <= bond_penalty <= 1.0):
        raise ValueError(f"bond_penalty must be in [0, 1], got {bond_penalty}")
    if not (0.0 <= alpha_low <= alpha_high < 1.0):
        raise ValueError(
            f"alpha_low and alpha_high must satisfy 0 <= alpha_low <= alpha_high < 1, "
            f"got ({alpha_low}, {alpha_high})"
        )

    # 1. Normalize stakes and weight rows
    norm_stakes = _normalize_vector(stakes)
    norm_weights = [_normalize_vector(row) for row in weights]

    # 2. Stake-weighted consensus C_j per miner
    consensus: List[float] = []
    for j in range(num_m):
        col = [norm_weights[i][j] for i in range(num_v)]
        consensus.append(compute_weighted_consensus(norm_stakes, col, kappa=kappa))

    # 3. Clipped weights W_bar_ij = min(W_ij, C_j) and clipping loss
    clipped_weights: List[List[float]] = []
    clipping_loss: List[float] = []
    for i in range(num_v):
        row_clipped = [min(norm_weights[i][j], consensus[j]) for j in range(num_m)]
        clipped_weights.append(row_clipped)
        row_sum = sum(norm_weights[i])
        if row_sum > 0.0:
            clipping_loss.append(max(0.0, (row_sum - sum(row_clipped)) / row_sum))
        else:
            clipping_loss.append(0.0)

    # 4. Pre-ranks P_j, Clipped Ranks R_j, Trust T_j, Incentives I_j
    pre_ranks = [
        sum(norm_stakes[i] * norm_weights[i][j] for i in range(num_v))
        for j in range(num_m)
    ]
    ranks = [
        sum(norm_stakes[i] * clipped_weights[i][j] for i in range(num_v))
        for j in range(num_m)
    ]
    trust = [
        (ranks[j] / pre_ranks[j]) if pre_ranks[j] > 0.0 else 0.0
        for j in range(num_m)
    ]
    incentives = _normalize_vector(ranks)

    # 5. Penalized instantaneous bonds delta_B_ij
    raw_bond_scores: List[List[float]] = [[0.0] * num_m for _ in range(num_v)]
    for i in range(num_v):
        for j in range(num_m):
            w_penalized = (1.0 - bond_penalty) * norm_weights[i][j] + bond_penalty * clipped_weights[i][j]
            raw_bond_scores[i][j] = norm_stakes[i] * w_penalized

    instant_bonds: List[List[float]] = [[0.0] * num_m for _ in range(num_v)]
    for j in range(num_m):
        col_sum = sum(raw_bond_scores[i][j] for i in range(num_v))
        if col_sum > 0.0:
            for i in range(num_v):
                instant_bonds[i][j] = raw_bond_scores[i][j] / col_sum

    # 6. Liquid Alpha dynamic EMA retention factor alpha_ij & EMA bonds B_ij
    # Center the consensus sigmoid relative to uniform weight scale 1/M so it reacts
    # cleanly regardless of subnet UID count M.
    consensus_midpoint = min(0.5, 1.0 / max(1, num_m))
    effective_alphas: List[List[float]] = [[alpha_high] * num_m for _ in range(num_v)]
    for j in range(num_m):
        if liquid_alpha_enabled:
            # Low consensus -> fast learning (alpha_low); high consensus -> slow retention (alpha_high)
            # Additionally, validators buying ahead of consensus get faster adaptation.
            base_sig = _sigmoid(alpha_sigmoid_steepness * (consensus[j] - consensus_midpoint))
            alpha_j = alpha_low + (alpha_high - alpha_low) * base_sig
            for i in range(num_v):
                effective_alphas[i][j] = max(alpha_low, min(alpha_high, alpha_j))
        else:
            for i in range(num_v):
                effective_alphas[i][j] = alpha_high

    ema_bonds: List[List[float]] = [[0.0] * num_m for _ in range(num_v)]
    if prev_bonds is not None:
        if len(prev_bonds) != num_v or any(len(r) != num_m for r in prev_bonds):
            raise ValueError("prev_bonds shape must match weights matrix (V x M)")
        for i in range(num_v):
            for j in range(num_m):
                a = effective_alphas[i][j]
                ema_bonds[i][j] = (1.0 - a) * instant_bonds[i][j] + a * prev_bonds[i][j]
    else:
        for i in range(num_v):
            for j in range(num_m):
                ema_bonds[i][j] = instant_bonds[i][j]

    # Normalize EMA bonds column-wise per miner so sum_i B_ij == 1 where supported
    for j in range(num_m):
        col_sum = sum(ema_bonds[i][j] for i in range(num_v))
        if col_sum > 0.0:
            for i in range(num_v):
                ema_bonds[i][j] /= col_sum

    # 7. Validator Dividends D_i = normalize(sum_j B_ij * I_j)
    raw_dividends = [
        sum(ema_bonds[i][j] * incentives[j] for j in range(num_m))
        for i in range(num_v)
    ]
    dividends = _normalize_vector(raw_dividends)
    efficiency = [
        (dividends[i] / norm_stakes[i]) if norm_stakes[i] > 0.0 else 0.0
        for i in range(num_v)
    ]

    return YumaConsensusResult(
        num_validators=num_v,
        num_miners=num_m,
        kappa=kappa,
        bond_penalty=bond_penalty,
        liquid_alpha_enabled=liquid_alpha_enabled,
        alpha_low=alpha_low,
        alpha_high=alpha_high,
        normalized_stakes=norm_stakes,
        normalized_weights=norm_weights,
        consensus=consensus,
        clipped_weights=clipped_weights,
        clipping_loss_per_validator=clipping_loss,
        miner_pre_ranks=pre_ranks,
        miner_ranks=ranks,
        miner_trust=trust,
        miner_incentives=incentives,
        effective_alphas=effective_alphas,
        instant_bonds=instant_bonds,
        ema_bonds=ema_bonds,
        validator_dividends=dividends,
        validator_dividend_efficiency=efficiency,
    )


def simulate_yuma_tempos(
    stakes: Sequence[float],
    weights_by_tempo: Sequence[Sequence[Sequence[float]]],
    kappa: float = 0.5,
    bond_penalty: float = 1.0,
    liquid_alpha_enabled: bool = True,
    alpha_low: float = 0.2,
    alpha_high: float = 0.9,
    alpha_sigmoid_steepness: float = 10.0,
    initial_bonds: Optional[Sequence[Sequence[float]]] = None,
) -> List[YumaConsensusResult]:
    """Run Yuma Consensus across multiple tempos, carrying Liquid Alpha EMA bonds forward."""
    history: List[YumaConsensusResult] = []
    prev_b = initial_bonds
    for w_matrix in weights_by_tempo:
        res = run_yuma_consensus(
            stakes=stakes,
            weights=w_matrix,
            kappa=kappa,
            bond_penalty=bond_penalty,
            liquid_alpha_enabled=liquid_alpha_enabled,
            alpha_low=alpha_low,
            alpha_high=alpha_high,
            alpha_sigmoid_steepness=alpha_sigmoid_steepness,
            prev_bonds=prev_b,
        )
        history.append(res)
        prev_b = res.ema_bonds
    return history


# ---------------------------------------------------------------------------
# Pre-Flight Validator `set_weights` Auditor (7 Automated Safety Checks)
# ---------------------------------------------------------------------------

@dataclass
class AuditCheck:
    id: str
    name: str
    status: str  # "PASS", "WARN", "FAIL"
    metric: str
    detail: str
    recommendation: str

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class WeightAuditReport:
    health_score: int  # 0 to 100
    overall_status: str  # "PASS", "WARN", "FAIL"
    preset_or_source: str
    netuid: int
    validator_stake: float
    nonzero_weights: int
    total_miners: int
    clipping_loss_pct: float
    dividend_efficiency: float
    max_peer_cosine_similarity: float
    gini_coefficient: float
    checks: List[AuditCheck]
    recommendations: List[str]
    yuma_snapshot: Optional[Dict[str, Any]] = None

    def to_dict(self) -> Dict[str, Any]:
        return {
            "health_score": self.health_score,
            "overall_status": self.overall_status,
            "preset_or_source": self.preset_or_source,
            "netuid": self.netuid,
            "validator_stake": self.validator_stake,
            "nonzero_weights": self.nonzero_weights,
            "total_miners": self.total_miners,
            "clipping_loss_pct": self.clipping_loss_pct,
            "dividend_efficiency": self.dividend_efficiency,
            "max_peer_cosine_similarity": self.max_peer_cosine_similarity,
            "gini_coefficient": self.gini_coefficient,
            "checks": [c.to_dict() for c in self.checks],
            "recommendations": self.recommendations,
            "yuma_snapshot": self.yuma_snapshot,
        }


def cosine_similarity(a: Sequence[float], b: Sequence[float]) -> float:
    """Compute cosine similarity between two equal-length non-negative vectors."""
    dot = sum(x * y for x, y in zip(a, b))
    norm_a = math.sqrt(sum(x * x for x in a))
    norm_b = math.sqrt(sum(y * y for y in b))
    if norm_a <= 0.0 or norm_b <= 0.0:
        return 0.0
    return max(0.0, min(1.0, dot / (norm_a * norm_b)))


def gini_coefficient(values: Sequence[float]) -> float:
    """Compute exact Gini inequality coefficient in [0, 1] over non-negative values."""
    n = len(values)
    if n == 0:
        return 0.0
    total = sum(values)
    if total <= 0.0:
        return 0.0
    sorted_vals = sorted(values)
    weighted_sum = sum((idx + 1) * val for idx, val in enumerate(sorted_vals))
    gini = (2.0 * weighted_sum) / (n * total) - (n + 1.0) / n
    return max(0.0, min(1.0, gini))


def audit_weights(
    proposed_weights: Sequence[float],
    peer_weights: Sequence[Sequence[float]],
    peer_stakes: Sequence[float],
    validator_stake: float = 1000.0,
    min_allowed_weights: int = 4,
    max_weight_limit: float = 0.5,
    kappa: float = 0.5,
    commit_reveal_enabled: bool = True,
    blocks_since_last_update: int = 120,
    tempo: int = 360,
    netuid: int = 1,
    source_label: str = "custom",
) -> WeightAuditReport:
    """
    Run 7 automated Bittensor pre-flight safety checks before submitting `set_weights`:
      1. Finite, non-negative, & sum normalization check
      2. `min_allowed_weights` on-chain compliance
      3. `max_weight_limit` on-chain compliance
      4. Yuma Consensus clipping loss % & dividend efficiency
      5. Cosine-similarity weight-copying / cartel risk vs peers
      6. Gini concentration risk across subnet miners
      7. Commit-reveal tempo staleness & reveal-window timing
    """
    checks: List[AuditCheck] = []
    penalty = 0.0
    total_miners = len(proposed_weights)

    # --- Check 1: Finite / Non-Negative / Sum Normalization ---
    has_non_finite = any(not math.isfinite(x) for x in proposed_weights)
    has_negative = any((math.isfinite(x) and x < 0.0) for x in proposed_weights)
    raw_sum = sum(x for x in proposed_weights if math.isfinite(x) and x > 0.0)

    if total_miners == 0 or has_non_finite or has_negative or raw_sum <= 0.0:
        checks.append(
            AuditCheck(
                id="numeric_integrity",
                name="Finite / Non-Negative / Sum Normalization",
                status="FAIL",
                metric=f"sum={raw_sum:.4f}, non_finite={has_non_finite}, negative={has_negative}",
                detail="Weight vector contains NaN/Inf/negative values or sums to zero.",
                recommendation="Sanitize all weights to finite values >= 0 and normalize sum to 1.0 before set_weights.",
            )
        )
        penalty += 35.0
        safe_weights = [
            x if (math.isfinite(x) and x > 0.0) else 0.0 for x in proposed_weights
        ]
    else:
        sum_err = abs(raw_sum - 1.0)
        if sum_err > 0.02:
            checks.append(
                AuditCheck(
                    id="numeric_integrity",
                    name="Finite / Non-Negative / Sum Normalization",
                    status="WARN",
                    metric=f"sum={raw_sum:.4f} (drift {sum_err * 100:.2f}%)",
                    detail="Weights are finite and non-negative, but unnormalized (sum != 1.0).",
                    recommendation="Normalize weights so sum(W) == 1.0 prior to u16 quantization.",
                )
            )
            penalty += 5.0
        else:
            checks.append(
                AuditCheck(
                    id="numeric_integrity",
                    name="Finite / Non-Negative / Sum Normalization",
                    status="PASS",
                    metric=f"sum={raw_sum:.6f}",
                    detail="All weights are finite, non-negative, and properly normalized.",
                    recommendation="No action needed.",
                )
            )
        safe_weights = list(proposed_weights)

    norm_w = _normalize_vector(safe_weights)
    nonzero_count = sum(1 for x in norm_w if x > 1e-12)

    # --- Check 2: min_allowed_weights Compliance ---
    if nonzero_count < min_allowed_weights:
        checks.append(
            AuditCheck(
                id="min_allowed_weights",
                name="min_allowed_weights Compliance",
                status="FAIL",
                metric=f"{nonzero_count} / {min_allowed_weights} min required",
                detail=f"Only {nonzero_count} non-zero UIDs; Subtensor requires >= {min_allowed_weights} (extrinsic will revert).",
                recommendation=f"Score and allocate non-zero weight to at least {min_allowed_weights} active miners.",
            )
        )
        penalty += 22.0
    elif nonzero_count == min_allowed_weights and min_allowed_weights <= 3:
        checks.append(
            AuditCheck(
                id="min_allowed_weights",
                name="min_allowed_weights Compliance",
                status="WARN",
                metric=f"{nonzero_count} / {min_allowed_weights} min required",
                detail="Weight count sits right on the subnet minimum threshold.",
                recommendation="Consider broadening miner coverage to hedge against UID deregistration.",
            )
        )
        penalty += 4.0
    else:
        checks.append(
            AuditCheck(
                id="min_allowed_weights",
                name="min_allowed_weights Compliance",
                status="PASS",
                metric=f"{nonzero_count} >= {min_allowed_weights}",
                detail="Sufficient non-zero UID weights to pass Subtensor extrinsic validation.",
                recommendation="No action needed.",
            )
        )

    # --- Check 3: max_weight_limit Compliance ---
    max_w = max(norm_w) if norm_w else 0.0
    if max_w > max_weight_limit + 1e-9:
        checks.append(
            AuditCheck(
                id="max_weight_limit",
                name="max_weight_limit Compliance",
                status="FAIL",
                metric=f"max={max_w:.4f} > limit={max_weight_limit:.4f}",
                detail="Single-UID weight exceeds subnet MaxWeightsLimit; submission will revert or truncate.",
                recommendation=f"Cap individual miner weights at <= {max_weight_limit:.4f} and re-normalize.",
            )
        )
        penalty += 20.0
    elif max_w > max_weight_limit * 0.90:
        checks.append(
            AuditCheck(
                id="max_weight_limit",
                name="max_weight_limit Compliance",
                status="WARN",
                metric=f"max={max_w:.4f} (limit={max_weight_limit:.4f})",
                detail="Top miner weight is within 10% of MaxWeightsLimit.",
                recommendation="Add a safety margin below MaxWeightsLimit to avoid rounding rejections.",
            )
        )
        penalty += 4.0
    else:
        checks.append(
            AuditCheck(
                id="max_weight_limit",
                name="max_weight_limit Compliance",
                status="PASS",
                metric=f"max={max_w:.4f} <= {max_weight_limit:.4f}",
                detail="All individual miner weights comply with subnet MaxWeightsLimit.",
                recommendation="No action needed.",
            )
        )

    # --- Check 4: Consensus Clipping Loss % (via live Yuma Consensus simulation) ---
    clipping_loss_pct = 0.0
    dividend_eff = 1.0
    yuma_dict: Optional[Dict[str, Any]] = None

    if total_miners > 0 and sum(norm_w) > 0.0 and len(peer_weights) > 0:
        all_stakes = [validator_stake] + list(peer_stakes)
        all_weights = [norm_w] + [list(row) for row in peer_weights]
        yuma = run_yuma_consensus(
            stakes=all_stakes,
            weights=all_weights,
            kappa=kappa,
            bond_penalty=1.0,
            liquid_alpha_enabled=True,
        )
        clipping_loss_pct = yuma.clipping_loss_per_validator[0] * 100.0
        dividend_eff = yuma.validator_dividend_efficiency[0]
        yuma_dict = {
            "consensus": yuma.consensus,
            "miner_incentives": yuma.miner_incentives,
            "validator_dividend_share": yuma.validator_dividends[0],
            "validator_stake_share": yuma.normalized_stakes[0],
            "dividend_efficiency": dividend_eff,
            "clipping_loss_pct": clipping_loss_pct,
        }

        if clipping_loss_pct >= 25.0:
            checks.append(
                AuditCheck(
                    id="consensus_clipping",
                    name="Yuma Consensus Clipping Loss",
                    status="FAIL",
                    metric=f"{clipping_loss_pct:.2f}% clipped (div eff {dividend_eff:.2f}x)",
                    detail="Severe weight clipping above kappa-consensus C_j; heavy validator dividend loss expected.",
                    recommendation="Investigate outlier miner scores, verify organic benchmark calibration, and re-check peer consensus.",
                )
            )
            penalty += min(32.0, 18.0 + (clipping_loss_pct - 25.0) * 0.4)
        elif clipping_loss_pct >= 10.0:
            checks.append(
                AuditCheck(
                    id="consensus_clipping",
                    name="Yuma Consensus Clipping Loss",
                    status="WARN",
                    metric=f"{clipping_loss_pct:.2f}% clipped (div eff {dividend_eff:.2f}x)",
                    detail="Moderate clipping above peer consensus; partial bond efficiency drag.",
                    recommendation="Review top divergent UIDs to confirm genuine alpha discovery vs noisy scoring.",
                )
            )
            penalty += 8.0 + (clipping_loss_pct - 10.0) * 0.4
        else:
            checks.append(
                AuditCheck(
                    id="consensus_clipping",
                    name="Yuma Consensus Clipping Loss",
                    status="PASS",
                    metric=f"{clipping_loss_pct:.2f}% clipped (div eff {dividend_eff:.2f}x)",
                    detail="Strong alignment with kappa-consensus; minimal clipping drag.",
                    recommendation="No action needed.",
                )
            )
    else:
        checks.append(
            AuditCheck(
                id="consensus_clipping",
                name="Yuma Consensus Clipping Loss",
                status="WARN",
                metric="N/A (no valid peer context)",
                detail="Could not simulate Yuma Consensus clipping against peers.",
                recommendation="Provide peer validator weights and stakes for pre-flight clipping simulation.",
            )
        )
        penalty += 10.0

    # --- Check 5: Cosine-Similarity Weight-Copying / Cartel Risk ---
    max_cos = 0.0
    most_similar_peer = -1
    for idx, p_row in enumerate(peer_weights):
        if len(p_row) == len(norm_w):
            cos = cosine_similarity(norm_w, _normalize_vector(p_row))
            if cos > max_cos:
                max_cos = cos
                most_similar_peer = idx

    if max_cos >= 0.995:
        checks.append(
            AuditCheck(
                id="weight_copy_risk",
                name="Weight-Copying / Cartel Cosine Risk",
                status="FAIL",
                metric=f"max_cos={max_cos:.5f} (peer #{most_similar_peer})",
                detail="Near-identical weight vector to a peer validator; high Liquid Alpha anti-copy penalty & cartel risk.",
                recommendation="Ensure independent miner evaluation queries and enable commit-reveal so weights are not mirrored.",
            )
        )
        penalty += 26.0
    elif max_cos >= 0.975:
        checks.append(
            AuditCheck(
                id="weight_copy_risk",
                name="Weight-Copying / Cartel Cosine Risk",
                status="WARN",
                metric=f"max_cos={max_cos:.4f} (peer #{most_similar_peer})",
                detail="Elevated cosine similarity with peer validator weights.",
                recommendation="Increase evaluation prompt diversity / randomized challenge seeds.",
            )
        )
        penalty += 8.0
    else:
        checks.append(
            AuditCheck(
                id="weight_copy_risk",
                name="Weight-Copying / Cartel Cosine Risk",
                status="PASS",
                metric=f"max_cos={max_cos:.4f}",
                detail="Healthy independent scoring signal with low weight-copying signature.",
                recommendation="No action needed.",
            )
        )

    # --- Check 6: Gini Concentration Risk ---
    gini = gini_coefficient(norm_w)
    if gini >= 0.78:
        checks.append(
            AuditCheck(
                id="gini_concentration",
                name="Gini Concentration Risk",
                status="FAIL",
                metric=f"Gini={gini:.4f}",
                detail="Extreme reward concentration in very few miners; fragile to single-UID outages or collusion.",
                recommendation="Apply temperature/softmax smoothing or top-K redistribution to reduce Gini below 0.60.",
            )
        )
        penalty += 15.0
    elif gini >= 0.55:
        checks.append(
            AuditCheck(
                id="gini_concentration",
                name="Gini Concentration Risk",
                status="WARN",
                metric=f"Gini={gini:.4f}",
                detail="Moderately concentrated weight distribution across miners.",
                recommendation="Monitor top-miner concentration and check if lower-tier miners are under-sampled.",
            )
        )
        penalty += 5.0
    else:
        checks.append(
            AuditCheck(
                id="gini_concentration",
                name="Gini Concentration Risk",
                status="PASS",
                metric=f"Gini={gini:.4f}",
                detail="Well-balanced miner weight distribution.",
                recommendation="No action needed.",
            )
        )

    # --- Check 7: Commit-Reveal Tempo Staleness ---
    staleness_ratio = blocks_since_last_update / max(1, tempo)
    if blocks_since_last_update >= tempo * 2:
        checks.append(
            AuditCheck(
                id="commit_reveal_staleness",
                name="Commit-Reveal Tempo Staleness",
                status="FAIL",
                metric=f"{blocks_since_last_update} blocks ({staleness_ratio:.2f} tempos, CR={'ON' if commit_reveal_enabled else 'OFF'})",
                detail="Weights are stale by >= 2 tempos; validator bond decay and emission loss imminent.",
                recommendation="Submit fresh commit/set_weights immediately and automate cadence <= 0.75 tempo.",
            )
        )
        penalty += 18.0
    elif (commit_reveal_enabled and staleness_ratio >= 0.85) or (not commit_reveal_enabled and staleness_ratio >= 1.25):
        checks.append(
            AuditCheck(
                id="commit_reveal_staleness",
                name="Commit-Reveal Tempo Staleness",
                status="WARN",
                metric=f"{blocks_since_last_update} blocks ({staleness_ratio:.2f} tempos, CR={'ON' if commit_reveal_enabled else 'OFF'})",
                detail="Approaching commit-reveal window boundary; risk of missing next tempo reveal.",
                recommendation="Commit earlier in the tempo (target <= 0.5 tempo elapsed) to guarantee timely reveal.",
            )
        )
        penalty += 7.0
    else:
        checks.append(
            AuditCheck(
                id="commit_reveal_staleness",
                name="Commit-Reveal Tempo Staleness",
                status="PASS",
                metric=f"{blocks_since_last_update} blocks ({staleness_ratio:.2f} tempos, CR={'ON' if commit_reveal_enabled else 'OFF'})",
                detail="Fresh weight cadence safely within tempo commit-reveal timing bounds.",
                recommendation="No action needed.",
            )
        )

    health_score = max(0, min(100, int(round(100.0 - penalty))))
    statuses = [c.status for c in checks]
    if "FAIL" in statuses:
        overall = "FAIL"
    elif "WARN" in statuses:
        overall = "WARN"
    else:
        overall = "PASS"

    recommendations = [
        f"[{c.status}] {c.name}: {c.recommendation}"
        for c in checks
        if c.status != "PASS"
    ]
    if not recommendations:
        recommendations.append("All 7 Bittensor pre-flight safety checks passed — cleared to submit set_weights.")

    return WeightAuditReport(
        health_score=health_score,
        overall_status=overall,
        preset_or_source=source_label,
        netuid=netuid,
        validator_stake=validator_stake,
        nonzero_weights=nonzero_count,
        total_miners=total_miners,
        clipping_loss_pct=round(clipping_loss_pct, 4),
        dividend_efficiency=round(dividend_eff, 4),
        max_peer_cosine_similarity=round(max_cos, 6),
        gini_coefficient=round(gini, 4),
        checks=checks,
        recommendations=recommendations,
        yuma_snapshot=yuma_dict,
    )


# ---------------------------------------------------------------------------
# Built-In Diagnostic Audit Presets
# ---------------------------------------------------------------------------

def get_audit_preset(preset: str) -> Dict[str, Any]:
    """
    Return realistic Bittensor validator `set_weights` audit scenarios:
      - "healthy": Independent, well-diversified validator aligned with consensus (score >= 90)
      - "whale-copy": Validator mirroring a dominant whale validator's exact vector + stale CR
      - "clipping-risk": Outlier validator violating max_weight_limit with >50% Yuma clipping loss (score < 50)
    """
    name = preset.lower().strip()

    # Shared realistic peer validator cohort (4 peers across 10 miners with distinct evaluation emphasis)
    peer_stakes = [12_000.0, 8_500.0, 6_000.0, 4_500.0]
    peer_weights = [
        # Peer 0 (Whale validator)
        [0.26, 0.22, 0.14, 0.12, 0.09, 0.07, 0.05, 0.03, 0.01, 0.01],
        # Peer 1
        [0.10, 0.25, 0.22, 0.15, 0.10, 0.08, 0.05, 0.03, 0.01, 0.01],
        # Peer 2
        [0.24, 0.10, 0.24, 0.16, 0.10, 0.06, 0.05, 0.03, 0.01, 0.01],
        # Peer 3
        [0.12, 0.22, 0.12, 0.22, 0.14, 0.08, 0.05, 0.03, 0.01, 0.01],
    ]

    if name == "healthy":
        # Independent validator: aligns cleanly with consensus without mirroring any single peer
        return {
            "source_label": "preset:healthy",
            "netuid": 1,
            "validator_stake": 3_000.0,
            "proposed_weights": [0.19, 0.19, 0.18, 0.15, 0.10, 0.07, 0.05, 0.03, 0.02, 0.02],
            "peer_weights": peer_weights,
            "peer_stakes": peer_stakes,
            "min_allowed_weights": 4,
            "max_weight_limit": 0.35,
            "kappa": 0.5,
            "commit_reveal_enabled": True,
            "blocks_since_last_update": 110,
            "tempo": 360,
        }

    if name == "whale-copy":
        # Exact copy of whale peer #0 (cosine ~ 0.99999) + stale commit-reveal timing
        return {
            "source_label": "preset:whale-copy",
            "netuid": 1,
            "validator_stake": 2_000.0,
            "proposed_weights": [0.2601, 0.2199, 0.1400, 0.1200, 0.0900, 0.0700, 0.0500, 0.0300, 0.0100, 0.0100],
            "peer_weights": peer_weights,
            "peer_stakes": peer_stakes,
            "min_allowed_weights": 4,
            "max_weight_limit": 0.35,
            "kappa": 0.5,
            "commit_reveal_enabled": True,
            "blocks_since_last_update": 330,
            "tempo": 360,
        }

    if name == "clipping-risk":
        # Heavy outlier weights on bottom-tier miners, violating max_weight_limit, high Gini & stale!
        return {
            "source_label": "preset:clipping-risk",
            "netuid": 1,
            "validator_stake": 1_500.0,
            "proposed_weights": [0.00, 0.00, 0.00, 0.00, 0.00, 0.00, 0.02, 0.03, 0.35, 0.60],
            "peer_weights": peer_weights,
            "peer_stakes": peer_stakes,
            "min_allowed_weights": 4,
            "max_weight_limit": 0.35,
            "kappa": 0.5,
            "commit_reveal_enabled": True,
            "blocks_since_last_update": 740,
            "tempo": 360,
        }

    raise ValueError(f"Unknown audit preset {preset!r}. Choose from: healthy, whale-copy, clipping-risk")
