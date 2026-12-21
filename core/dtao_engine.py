"""
TaoPulse — Bittensor Dynamic TAO (dTAO) AMM & Emission Simulator.

Exact pure-Python implementation of:
- Constant-product AMM pool state (k = tao_in * alpha_in, spot_price = tao_in / alpha_in)
- Exact stake (TAO -> Alpha) and unstake (Alpha -> TAO) swap pricing, impact, and slippage
- Slippage curve generator for liquidity depth analysis
- Multi-tempo (360 blocks/tempo) emission simulator with:
  * Price-neutral liquidity injection (alpha_inject = tao_emit / p)
  * 18% Subnet Owner / 41% Miners / 41% Validators+Stakers alpha_out split
  * Root Proportion Injection Cap (cap = root_prop * alpha_emit) triggering automatic
    chain buybacks off the AMM pool, lifting spot price
- Whale entry/exit & rug-pull liquidity depth stress testing
"""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass, field
from typing import Any, Dict, List, Optional

DEFAULT_BLOCKS_PER_TEMPO: int = 360
OWNER_EMISSION_SHARE: float = 0.18
MINER_EMISSION_SHARE: float = 0.41
VALIDATOR_EMISSION_SHARE: float = 0.41


@dataclass
class PoolState:
    """Dynamic TAO (dTAO) subnet constant-product AMM pool state."""

    netuid: int
    tao_in: float
    alpha_in: float
    alpha_out: float = 0.0
    fee_rate: float = 0.0

    def __post_init__(self) -> None:
        if self.tao_in <= 0.0 or not math.isfinite(self.tao_in):
            raise ValueError(f"tao_in must be finite and > 0, got {self.tao_in}")
        if self.alpha_in <= 0.0 or not math.isfinite(self.alpha_in):
            raise ValueError(f"alpha_in must be finite and > 0, got {self.alpha_in}")
        if self.alpha_out < 0.0 or not math.isfinite(self.alpha_out):
            raise ValueError(f"alpha_out must be finite and >= 0, got {self.alpha_out}")
        if not (0.0 <= self.fee_rate < 1.0):
            raise ValueError(f"fee_rate must be in [0, 1), got {self.fee_rate}")

    @property
    def spot_price(self) -> float:
        """Current spot price of 1 Alpha in TAO: p = tao_in / alpha_in."""
        return self.tao_in / self.alpha_in

    @property
    def k(self) -> float:
        """Constant product invariant k = tao_in * alpha_in."""
        return self.tao_in * self.alpha_in

    @property
    def total_alpha(self) -> float:
        """Total subnet Alpha supply (in pool + staked/circulating out)."""
        return self.alpha_in + self.alpha_out

    @property
    def market_cap_tao(self) -> float:
        """Fully-diluted subnet Alpha valuation in TAO at spot price."""
        return self.total_alpha * self.spot_price

    @property
    def liquidity_depth_tao(self) -> float:
        """Total two-sided pool value denominated in TAO (2 * tao_in)."""
        return 2.0 * self.tao_in

    def clone(self) -> "PoolState":
        return PoolState(
            netuid=self.netuid,
            tao_in=self.tao_in,
            alpha_in=self.alpha_in,
            alpha_out=self.alpha_out,
            fee_rate=self.fee_rate,
        )

    def to_dict(self) -> Dict[str, Any]:
        return {
            "netuid": self.netuid,
            "tao_in": self.tao_in,
            "alpha_in": self.alpha_in,
            "alpha_out": self.alpha_out,
            "fee_rate": self.fee_rate,
            "spot_price": self.spot_price,
            "k": self.k,
            "total_alpha": self.total_alpha,
            "market_cap_tao": self.market_cap_tao,
            "liquidity_depth_tao": self.liquidity_depth_tao,
        }


@dataclass
class SwapResult:
    """Result of an exact AMM stake or unstake swap."""

    action: str  # "stake" or "unstake"
    input_amount: float
    input_asset: str
    output_amount: float
    output_asset: str
    fee_paid: float
    spot_price_before: float
    spot_price_after: float
    effective_price: float  # Always denominated in TAO per Alpha
    price_impact_pct: float
    slippage_pct: float
    k_before: float
    k_after: float
    k_drift: float
    new_pool: PoolState

    def to_dict(self) -> Dict[str, Any]:
        d = asdict(self)
        d["new_pool"] = self.new_pool.to_dict()
        return d


@dataclass
class TempoStep:
    """Single tempo (default 360 blocks) emission & AMM liquidity state snapshot."""

    tempo: int
    block: int
    spot_price_before: float
    spot_price_after: float
    price_lift_pct: float
    tao_emit: float
    alpha_emit: float
    alpha_inject_ideal: float
    alpha_inject_cap: float
    alpha_injected: float
    cap_triggered: bool
    tao_injected_neutral: float
    tao_buyback: float
    alpha_bought_back: float
    owner_alpha: float
    miner_alpha: float
    validator_alpha: float
    tao_in_after: float
    alpha_in_after: float
    alpha_out_after: float
    k_after: float

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class TempoSimulationResult:
    """Aggregate results of multi-tempo Dynamic TAO emission simulation."""

    netuid: int
    tempos: int
    blocks_per_tempo: int
    total_blocks: int
    root_prop: float
    initial_pool: PoolState
    final_pool: PoolState
    price_change_pct: float
    cap_triggered_tempos: int
    total_tao_emitted: float
    total_tao_buyback: float
    total_alpha_bought_back: float
    total_alpha_injected: float
    total_owner_alpha: float
    total_miner_alpha: float
    total_validator_alpha: float
    steps: List[TempoStep] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "netuid": self.netuid,
            "tempos": self.tempos,
            "blocks_per_tempo": self.blocks_per_tempo,
            "total_blocks": self.total_blocks,
            "root_prop": self.root_prop,
            "initial_pool": self.initial_pool.to_dict(),
            "final_pool": self.final_pool.to_dict(),
            "price_change_pct": self.price_change_pct,
            "cap_triggered_tempos": self.cap_triggered_tempos,
            "total_tao_emitted": self.total_tao_emitted,
            "total_tao_buyback": self.total_tao_buyback,
            "total_alpha_bought_back": self.total_alpha_bought_back,
            "total_alpha_injected": self.total_alpha_injected,
            "total_owner_alpha": self.total_owner_alpha,
            "total_miner_alpha": self.total_miner_alpha,
            "total_validator_alpha": self.total_validator_alpha,
            "steps": [s.to_dict() for s in self.steps],
        }


@dataclass
class WhaleStressResult:
    """Whale entry/exit and rug-pull liquidity depth stress test report."""

    whale_tao: float
    whale_share_of_pool_pct: float
    entry_swap: SwapResult
    exit_swap: SwapResult
    round_trip_tao_returned: float
    round_trip_pnl_tao: float
    round_trip_pnl_pct: float
    peak_spot_price: float
    post_exit_spot_price: float
    price_depth_targets_tao: Dict[str, float]
    rug_pull_scenarios: List[Dict[str, float]]
    resilience_grade: str

    def to_dict(self) -> Dict[str, Any]:
        return {
            "whale_tao": self.whale_tao,
            "whale_share_of_pool_pct": self.whale_share_of_pool_pct,
            "entry_swap": self.entry_swap.to_dict(),
            "exit_swap": self.exit_swap.to_dict(),
            "round_trip_tao_returned": self.round_trip_tao_returned,
            "round_trip_pnl_tao": self.round_trip_pnl_tao,
            "round_trip_pnl_pct": self.round_trip_pnl_pct,
            "peak_spot_price": self.peak_spot_price,
            "post_exit_spot_price": self.post_exit_spot_price,
            "price_depth_targets_tao": self.price_depth_targets_tao,
            "rug_pull_scenarios": self.rug_pull_scenarios,
            "resilience_grade": self.resilience_grade,
        }


# ---------------------------------------------------------------------------
# Exact AMM Swap Functions
# ---------------------------------------------------------------------------

def simulate_stake(pool: PoolState, tao_amount: float) -> SwapResult:
    """
    Simulate staking `tao_amount` TAO into the subnet AMM pool to receive Alpha.

    Constant-product law (when fee_rate == 0):
        (tao_in + tao_amount) * (alpha_in - alpha_received) = tao_in * alpha_in = k
    """
    if tao_amount <= 0.0 or not math.isfinite(tao_amount):
        raise ValueError(f"tao_amount must be finite and > 0, got {tao_amount}")

    k_before = pool.k
    spot_before = pool.spot_price

    fee_paid = tao_amount * pool.fee_rate
    effective_tao_in = tao_amount - fee_paid

    new_tao_in = pool.tao_in + effective_tao_in
    new_alpha_in = k_before / new_tao_in
    alpha_received = pool.alpha_in - new_alpha_in

    # Protocol fee (if any) stays in pool or is burned; when fee_rate == 0, k_after == k_before
    final_tao_in = new_tao_in + fee_paid
    new_pool = PoolState(
        netuid=pool.netuid,
        tao_in=final_tao_in,
        alpha_in=new_alpha_in,
        alpha_out=pool.alpha_out + alpha_received,
        fee_rate=pool.fee_rate,
    )

    spot_after = new_pool.spot_price
    effective_price = tao_amount / alpha_received  # TAO paid per Alpha
    price_impact_pct = ((spot_after - spot_before) / spot_before) * 100.0
    slippage_pct = ((effective_price - spot_before) / spot_before) * 100.0
    k_after = new_pool.k

    return SwapResult(
        action="stake",
        input_amount=tao_amount,
        input_asset="TAO",
        output_amount=alpha_received,
        output_asset="ALPHA",
        fee_paid=fee_paid,
        spot_price_before=spot_before,
        spot_price_after=spot_after,
        effective_price=effective_price,
        price_impact_pct=price_impact_pct,
        slippage_pct=slippage_pct,
        k_before=k_before,
        k_after=k_after,
        k_drift=abs(k_after - k_before),
        new_pool=new_pool,
    )


def simulate_unstake(pool: PoolState, alpha_amount: float) -> SwapResult:
    """
    Simulate unstaking `alpha_amount` Alpha back into the subnet AMM pool to receive TAO.

    Constant-product law (when fee_rate == 0):
        (tao_in - tao_received) * (alpha_in + alpha_amount) = tao_in * alpha_in = k
    """
    if alpha_amount <= 0.0 or not math.isfinite(alpha_amount):
        raise ValueError(f"alpha_amount must be finite and > 0, got {alpha_amount}")

    k_before = pool.k
    spot_before = pool.spot_price

    fee_paid = alpha_amount * pool.fee_rate
    effective_alpha_in = alpha_amount - fee_paid

    new_alpha_in = pool.alpha_in + effective_alpha_in
    new_tao_in = k_before / new_alpha_in
    tao_received = pool.tao_in - new_tao_in

    final_alpha_in = new_alpha_in + fee_paid
    new_pool = PoolState(
        netuid=pool.netuid,
        tao_in=new_tao_in,
        alpha_in=final_alpha_in,
        alpha_out=max(0.0, pool.alpha_out - alpha_amount),
        fee_rate=pool.fee_rate,
    )

    spot_after = new_pool.spot_price
    effective_price = tao_received / alpha_amount  # TAO received per Alpha
    price_impact_pct = ((spot_after - spot_before) / spot_before) * 100.0
    # Slippage on sell is how much below spot_before the trader realized
    slippage_pct = ((spot_before - effective_price) / spot_before) * 100.0
    k_after = new_pool.k

    return SwapResult(
        action="unstake",
        input_amount=alpha_amount,
        input_asset="ALPHA",
        output_amount=tao_received,
        output_asset="TAO",
        fee_paid=fee_paid,
        spot_price_before=spot_before,
        spot_price_after=spot_after,
        effective_price=effective_price,
        price_impact_pct=price_impact_pct,
        slippage_pct=slippage_pct,
        k_before=k_before,
        k_after=k_after,
        k_drift=abs(k_after - k_before),
        new_pool=new_pool,
    )


def slippage_curve(
    pool: PoolState,
    max_tao: float,
    steps: int = 20,
) -> List[Dict[str, float]]:
    """
    Generate a stake slippage & price-impact curve across `steps` trade sizes up to `max_tao`.
    Suitable for direct charting or CLI visualization.
    """
    if max_tao <= 0.0 or not math.isfinite(max_tao):
        raise ValueError(f"max_tao must be finite and > 0, got {max_tao}")
    if steps < 1:
        raise ValueError(f"steps must be >= 1, got {steps}")

    points: List[Dict[str, float]] = []
    for i in range(1, steps + 1):
        trade_tao = (max_tao * i) / steps
        res = simulate_stake(pool, trade_tao)
        points.append(
            {
                "step": float(i),
                "tao_in_trade": trade_tao,
                "pool_ratio_pct": (trade_tao / pool.tao_in) * 100.0,
                "alpha_received": res.output_amount,
                "effective_price": res.effective_price,
                "spot_price_after": res.spot_price_after,
                "price_impact_pct": res.price_impact_pct,
                "slippage_pct": res.slippage_pct,
            }
        )
    return points


# ---------------------------------------------------------------------------
# Multi-Tempo dTAO Emission & Root Proportion Cap Simulator
# ---------------------------------------------------------------------------

def simulate_tempos(
    pool: PoolState,
    tempos: int = 30,
    tao_emit_per_tempo: float = 18.0,
    alpha_emit_per_tempo: float = 360.0,
    root_prop: float = 0.18,
    blocks_per_tempo: int = DEFAULT_BLOCKS_PER_TEMPO,
    stake_inflow_per_tempo: float = 0.0,
    unstake_outflow_alpha_per_tempo: float = 0.0,
) -> TempoSimulationResult:
    """
    Simulate Bittensor Dynamic TAO (dTAO) subnet emissions over `tempos` epochs.

    At each tempo (default 360 blocks):
    1. Optional organic stake/unstake flow is applied.
    2. Compute price-neutral Alpha liquidity injection required to pair `tao_emit_per_tempo`:
           alpha_inject_ideal = tao_emit / p
    3. Enforce the Root Proportion Injection Cap:
           cap = root_prop * alpha_emit
       - If `alpha_inject_ideal <= cap`:
           Inject `(tao_emit, alpha_inject_ideal)` directly into `(tao_in, alpha_in)`.
           Spot price remains strictly price-neutral (`p_after == p_before`).
       - If `alpha_inject_ideal > cap`:
           Inject `alpha_inject = cap` paired with `tao_neutral = cap * p` (price-neutral).
           The excess TAO `tao_buyback = tao_emit - tao_neutral > 0` executes an
           **automatic chain buyback** against the AMM constant-product curve,
           removing `alpha_bought_back` from `alpha_in` and lifting spot price!
    4. Distribute `alpha_emit_per_tempo` to `alpha_out`:
           18% Subnet Owner / 41% Miners / 41% Validators + Stakers.
    """
    if tempos < 1:
        raise ValueError(f"tempos must be >= 1, got {tempos}")
    if tao_emit_per_tempo < 0.0 or alpha_emit_per_tempo < 0.0:
        raise ValueError("Emissions per tempo must be >= 0")
    if root_prop <= 0.0 or not math.isfinite(root_prop):
        raise ValueError(f"root_prop must be finite and > 0, got {root_prop}")
    if blocks_per_tempo < 1:
        raise ValueError(f"blocks_per_tempo must be >= 1, got {blocks_per_tempo}")

    initial = pool.clone()
    cur = pool.clone()
    steps: List[TempoStep] = []

    cap_triggered_count = 0
    total_tao_emitted = 0.0
    total_tao_buyback = 0.0
    total_alpha_bought_back = 0.0
    total_alpha_injected = 0.0
    total_owner = 0.0
    total_miner = 0.0
    total_validator = 0.0

    for t in range(1, tempos + 1):
        # Optional external organic flow before tempo coinbase
        if stake_inflow_per_tempo > 0.0:
            cur = simulate_stake(cur, stake_inflow_per_tempo).new_pool
        if unstake_outflow_alpha_per_tempo > 0.0:
            cur = simulate_unstake(cur, unstake_outflow_alpha_per_tempo).new_pool

        p_before = cur.spot_price
        tao_emit = tao_emit_per_tempo
        alpha_emit = alpha_emit_per_tempo

        alpha_inject_ideal = (tao_emit / p_before) if p_before > 0.0 else 0.0
        alpha_inject_cap = root_prop * alpha_emit

        if alpha_inject_ideal <= alpha_inject_cap + 1e-15:
            # Pure price-neutral liquidity injection
            cap_triggered = False
            alpha_injected = alpha_inject_ideal
            tao_neutral = tao_emit
            tao_buyback = 0.0
            alpha_bought_back = 0.0

            new_tao_in = cur.tao_in + tao_neutral
            new_alpha_in = cur.alpha_in + alpha_injected
        else:
            # Root Proportion Injection Cap hit -> excess TAO executes automatic chain buyback
            cap_triggered = True
            cap_triggered_count += 1
            alpha_injected = alpha_inject_cap
            tao_neutral = alpha_injected * p_before
            tao_buyback = max(0.0, tao_emit - tao_neutral)

            # Stage 1: price-neutral injection up to cap
            mid_tao_in = cur.tao_in + tao_neutral
            mid_alpha_in = cur.alpha_in + alpha_injected
            k_mid = mid_tao_in * mid_alpha_in

            # Stage 2: constant-product automatic buyback using excess TAO
            new_tao_in = mid_tao_in + tao_buyback
            new_alpha_in = k_mid / new_tao_in
            alpha_bought_back = mid_alpha_in - new_alpha_in

        # 18% owner / 41% miners / 41% validators+stakers alpha_out emission split
        owner_alpha = alpha_emit * OWNER_EMISSION_SHARE
        miner_alpha = alpha_emit * MINER_EMISSION_SHARE
        validator_alpha = alpha_emit * VALIDATOR_EMISSION_SHARE
        new_alpha_out = cur.alpha_out + owner_alpha + miner_alpha + validator_alpha

        cur = PoolState(
            netuid=cur.netuid,
            tao_in=new_tao_in,
            alpha_in=new_alpha_in,
            alpha_out=new_alpha_out,
            fee_rate=cur.fee_rate,
        )

        p_after = cur.spot_price
        price_lift_pct = ((p_after - p_before) / p_before) * 100.0

        total_tao_emitted += tao_emit
        total_tao_buyback += tao_buyback
        total_alpha_bought_back += alpha_bought_back
        total_alpha_injected += alpha_injected
        total_owner += owner_alpha
        total_miner += miner_alpha
        total_validator += validator_alpha

        steps.append(
            TempoStep(
                tempo=t,
                block=t * blocks_per_tempo,
                spot_price_before=p_before,
                spot_price_after=p_after,
                price_lift_pct=price_lift_pct,
                tao_emit=tao_emit,
                alpha_emit=alpha_emit,
                alpha_inject_ideal=alpha_inject_ideal,
                alpha_inject_cap=alpha_inject_cap,
                alpha_injected=alpha_injected,
                cap_triggered=cap_triggered,
                tao_injected_neutral=tao_neutral,
                tao_buyback=tao_buyback,
                alpha_bought_back=alpha_bought_back,
                owner_alpha=owner_alpha,
                miner_alpha=miner_alpha,
                validator_alpha=validator_alpha,
                tao_in_after=cur.tao_in,
                alpha_in_after=cur.alpha_in,
                alpha_out_after=cur.alpha_out,
                k_after=cur.k,
            )
        )

    overall_price_change_pct = ((cur.spot_price - initial.spot_price) / initial.spot_price) * 100.0
    return TempoSimulationResult(
        netuid=initial.netuid,
        tempos=tempos,
        blocks_per_tempo=blocks_per_tempo,
        total_blocks=tempos * blocks_per_tempo,
        root_prop=root_prop,
        initial_pool=initial,
        final_pool=cur,
        price_change_pct=overall_price_change_pct,
        cap_triggered_tempos=cap_triggered_count,
        total_tao_emitted=total_tao_emitted,
        total_tao_buyback=total_tao_buyback,
        total_alpha_bought_back=total_alpha_bought_back,
        total_alpha_injected=total_alpha_injected,
        total_owner_alpha=total_owner,
        total_miner_alpha=total_miner,
        total_validator_alpha=total_validator,
        steps=steps,
    )


# ---------------------------------------------------------------------------
# Whale Stress Test & Rug-Pull Depth Analysis
# ---------------------------------------------------------------------------

def whale_stress_test(
    pool: PoolState,
    whale_tao: float,
    exit_fraction: float = 1.0,
    external_frontrun_sell_alpha: float = 0.0,
) -> WhaleStressResult:
    """
    Model a whale staking `whale_tao`, optional concurrent/frontrun dumping by existing
    holders (`external_frontrun_sell_alpha`), and immediate whale exit, plus exact
    analytical liquidity depth targets and rug-pull drawdown curves.
    """
    if whale_tao <= 0.0 or not math.isfinite(whale_tao):
        raise ValueError(f"whale_tao must be finite and > 0, got {whale_tao}")
    if not (0.0 < exit_fraction <= 1.0):
        raise ValueError(f"exit_fraction must be in (0, 1], got {exit_fraction}")
    if external_frontrun_sell_alpha < 0.0:
        raise ValueError("external_frontrun_sell_alpha must be >= 0")

    entry_swap = simulate_stake(pool, whale_tao)
    post_entry_pool = entry_swap.new_pool
    peak_price = post_entry_pool.spot_price

    # Optional external holder selling into whale's elevated price before whale exits
    pre_exit_pool = post_entry_pool
    if external_frontrun_sell_alpha > 0.0:
        pre_exit_pool = simulate_unstake(post_entry_pool, external_frontrun_sell_alpha).new_pool

    whale_exit_alpha = entry_swap.output_amount * exit_fraction
    exit_swap = simulate_unstake(pre_exit_pool, whale_exit_alpha)

    tao_returned = exit_swap.output_amount
    cost_basis = whale_tao * exit_fraction
    pnl_tao = tao_returned - cost_basis
    pnl_pct = (pnl_tao / cost_basis) * 100.0

    # Exact analytical TAO required to lift spot price by +5%, +10%, +25%, +50%, +100%
    # Because p' / p = ((tao_in + dTAO) / tao_in)^2, dTAO = tao_in * (sqrt(m) - 1)
    price_depth_targets_tao = {
        "+5%": pool.tao_in * (math.sqrt(1.05) - 1.0),
        "+10%": pool.tao_in * (math.sqrt(1.10) - 1.0),
        "+25%": pool.tao_in * (math.sqrt(1.25) - 1.0),
        "+50%": pool.tao_in * (math.sqrt(1.50) - 1.0),
        "+100%": pool.tao_in * (math.sqrt(2.00) - 1.0),
    }

    # Rug-pull scenarios: what happens if 10%, 25%, 50%, 100% of alpha_out dumps at once?
    base_circ = pool.alpha_out if pool.alpha_out > 0.0 else pool.alpha_in
    rug_pull_scenarios: List[Dict[str, float]] = []
    for dump_frac in (0.10, 0.25, 0.50, 1.00):
        dump_alpha = base_circ * dump_frac
        res = simulate_unstake(pool, dump_alpha)
        pool_tao_drained_pct = (res.output_amount / pool.tao_in) * 100.0
        rug_pull_scenarios.append(
            {
                "dump_alpha_out_pct": dump_frac * 100.0,
                "alpha_dumped": dump_alpha,
                "tao_drained": res.output_amount,
                "pool_tao_drained_pct": pool_tao_drained_pct,
                "price_drawdown_pct": res.price_impact_pct,
                "post_dump_spot_price": res.spot_price_after,
            }
        )

    whale_share_pct = (whale_tao / pool.tao_in) * 100.0
    impact = abs(entry_swap.price_impact_pct)
    if impact < 5.0:
        grade = "A"
    elif impact < 15.0:
        grade = "B"
    elif impact < 35.0:
        grade = "C"
    elif impact < 70.0:
        grade = "D"
    else:
        grade = "F"

    return WhaleStressResult(
        whale_tao=whale_tao,
        whale_share_of_pool_pct=whale_share_pct,
        entry_swap=entry_swap,
        exit_swap=exit_swap,
        round_trip_tao_returned=tao_returned,
        round_trip_pnl_tao=pnl_tao,
        round_trip_pnl_pct=pnl_pct,
        peak_spot_price=peak_price,
        post_exit_spot_price=exit_swap.spot_price_after,
        price_depth_targets_tao=price_depth_targets_tao,
        rug_pull_scenarios=rug_pull_scenarios,
        resilience_grade=grade,
    )
