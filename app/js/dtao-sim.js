/**
 * TaoPulse — Bittensor dTAO (Dynamic TAO) Constant-Product AMM,
 * Price-Neutral Emission Injection & Root Proportion Cap Buyback Simulator.
 *
 * Pure zero-dependency deterministic engine suitable for browser & Node.js.
 */
(function (root) {
  'use strict';

  const DEFAULT_SWAP_FEE_BPS = 5; // 0.05% subtensor swap fee (5 bps)
  const BLOCKS_PER_TEMPO = 360;   // Bittensor standard tempo (~72 min @ 12s/block)
  const MAX_ALPHA_IN_PER_TEMPO = 360; // Max alpha injected into pool per tempo

  /**
   * Presets calibrated to realistic Bittensor dTAO subnet regimes.
   */
  const PRESETS = {
    young_sn42: {
      id: 'young_sn42',
      label: 'Young Subnet SN-42',
      badge: 'LOW DEPTH · HIGH GROWTH',
      netuid: 42,
      subnetTao: 450,
      subnetAlphaIn: 3000,
      tradeSizeTao: 60,
      tradeDirection: 'stake',
      rootPropCap: 0.20,
      rootNaturalShare: 0.48,
      tempos: 24,
      emissionTaoPerTempo: 18,
      swapFeeBps: DEFAULT_SWAP_FEE_BPS,
      whaleShockTempo: 0,
      whaleShockTao: 0,
      description: 'Early-stage subnet with thin liquidity (450 τ), steep slippage curve, and strong Root Proportion Cap buyback tailwind.'
    },
    mature_sn1: {
      id: 'mature_sn1',
      label: 'Mature High-Liquidity SN-1',
      badge: 'DEEP POOL · INSTITUTIONAL',
      netuid: 1,
      subnetTao: 18500,
      subnetAlphaIn: 22000,
      tradeSizeTao: 250,
      tradeDirection: 'stake',
      rootPropCap: 0.18,
      rootNaturalShare: 0.28,
      tempos: 36,
      emissionTaoPerTempo: 55,
      swapFeeBps: DEFAULT_SWAP_FEE_BPS,
      whaleShockTempo: 0,
      whaleShockTao: 0,
      description: 'Deep flagship subnet pool (18,500 τ) exhibiting sub-1.5% slippage on 250 τ clips and smooth price-neutral emission scaling.'
    },
    whale_dump: {
      id: 'whale_dump',
      label: 'Whale Dump Stress Test',
      badge: 'SHOCK EVENT · RECOVERY',
      netuid: 19,
      subnetTao: 1200,
      subnetAlphaIn: 4000,
      tradeSizeTao: 320,
      tradeDirection: 'unstake',
      rootPropCap: 0.15,
      rootNaturalShare: 0.52,
      tempos: 30,
      emissionTaoPerTempo: 28,
      swapFeeBps: DEFAULT_SWAP_FEE_BPS,
      whaleShockTempo: 8,
      whaleShockTao: 320,
      description: '320 τ-equivalent Alpha whale dump hits at Tempo 8; models severe unstake slippage and automated Root Cap buyback recovery.'
    }
  };

  function clamp(val, min, max) {
    return Math.min(Math.max(val, min), max);
  }

  /**
   * Spot price of 1 Alpha token denominated in TAO: P = SubnetTAO / SubnetAlphaIn.
   */
  function spotPrice(subnetTao, subnetAlphaIn) {
    if (subnetAlphaIn <= 0) return 0;
    return subnetTao / subnetAlphaIn;
  }

  /**
   * Simulate staking TAO into a subnet dTAO AMM pool (TAO -> Alpha).
   * Constant product: k = R_tao * R_alpha.
   */
  function simulateStake(subnetTao, subnetAlphaIn, taoIn, swapFeeBps) {
    const rTao = Math.max(1e-9, Number(subnetTao));
    const rAlpha = Math.max(1e-9, Number(subnetAlphaIn));
    const amountIn = Math.max(0, Number(taoIn));
    const feeRate = clamp(Number(swapFeeBps ?? DEFAULT_SWAP_FEE_BPS), 0, 500) / 10000;

    const p0 = rTao / rAlpha;
    const k = rTao * rAlpha;

    if (amountIn <= 0) {
      return {
        direction: 'stake',
        taoIn: 0,
        alphaOut: 0,
        feeTao: 0,
        spotPriceBefore: p0,
        spotPriceAfter: p0,
        effectivePrice: p0,
        slippagePct: 0,
        priceImpactPct: 0,
        newSubnetTao: rTao,
        newSubnetAlphaIn: rAlpha,
        kBefore: k,
        kAfter: k
      };
    }

    const feeTao = amountIn * feeRate;
    const effectiveTaoIn = amountIn - feeTao;
    const newAlphaNoFeePool = k / (rTao + effectiveTaoIn);
    const alphaOut = rAlpha - newAlphaNoFeePool;

    // Fee retained in pool deepens reserves slightly (standard subtensor pool fee behavior)
    const newSubnetTao = rTao + amountIn;
    const newSubnetAlphaIn = newAlphaNoFeePool;
    const p1 = newSubnetTao / newSubnetAlphaIn;
    const effectivePrice = amountIn / Math.max(1e-12, alphaOut);

    const slippagePct = ((effectivePrice - p0) / p0) * 100;
    const priceImpactPct = ((p1 - p0) / p0) * 100;

    return {
      direction: 'stake',
      taoIn: amountIn,
      alphaOut,
      feeTao,
      spotPriceBefore: p0,
      spotPriceAfter: p1,
      effectivePrice,
      slippagePct,
      priceImpactPct,
      newSubnetTao,
      newSubnetAlphaIn,
      kBefore: k,
      kAfter: newSubnetTao * newSubnetAlphaIn
    };
  }

  /**
   * Simulate unstaking Alpha back to TAO (Alpha -> TAO).
   * Accepts either direct alphaIn OR taoEquivalent (converted at pre-trade spot price).
   */
  function simulateUnstake(subnetTao, subnetAlphaIn, alphaIn, swapFeeBps) {
    const rTao = Math.max(1e-9, Number(subnetTao));
    const rAlpha = Math.max(1e-9, Number(subnetAlphaIn));
    const amountAlpha = Math.max(0, Number(alphaIn));
    const feeRate = clamp(Number(swapFeeBps ?? DEFAULT_SWAP_FEE_BPS), 0, 500) / 10000;

    const p0 = rTao / rAlpha;
    const k = rTao * rAlpha;

    if (amountAlpha <= 0) {
      return {
        direction: 'unstake',
        alphaIn: 0,
        taoEquivalentIn: 0,
        taoOut: 0,
        feeAlpha: 0,
        spotPriceBefore: p0,
        spotPriceAfter: p0,
        effectivePrice: p0,
        slippagePct: 0,
        priceImpactPct: 0,
        newSubnetTao: rTao,
        newSubnetAlphaIn: rAlpha,
        kBefore: k,
        kAfter: k
      };
    }

    const feeAlpha = amountAlpha * feeRate;
    const effectiveAlphaIn = amountAlpha - feeAlpha;
    const newTaoPool = k / (rAlpha + effectiveAlphaIn);
    const taoOut = rTao - newTaoPool;

    const newSubnetTao = newTaoPool;
    const newSubnetAlphaIn = rAlpha + amountAlpha;
    const p1 = newSubnetTao / newSubnetAlphaIn;
    const effectivePrice = taoOut / Math.max(1e-12, amountAlpha);

    const idealTao = amountAlpha * p0;
    const slippagePct = ((idealTao - taoOut) / Math.max(1e-12, idealTao)) * 100;
    const priceImpactPct = ((p1 - p0) / p0) * 100; // Negative on unstake

    return {
      direction: 'unstake',
      alphaIn: amountAlpha,
      taoEquivalentIn: idealTao,
      taoOut,
      feeAlpha,
      spotPriceBefore: p0,
      spotPriceAfter: p1,
      effectivePrice,
      slippagePct,
      priceImpactPct,
      newSubnetTao,
      newSubnetAlphaIn,
      kBefore: k,
      kAfter: newSubnetTao * newSubnetAlphaIn
    };
  }

  /**
   * Simulate trade specified in TAO notional value for either 'stake' or 'unstake'.
   */
  function simulateTradeByTaoSize(subnetTao, subnetAlphaIn, tradeSizeTao, direction, swapFeeBps) {
    const p0 = spotPrice(subnetTao, subnetAlphaIn);
    if (direction === 'unstake') {
      const alphaEquiv = p0 > 0 ? tradeSizeTao / p0 : 0;
      return simulateUnstake(subnetTao, subnetAlphaIn, alphaEquiv, swapFeeBps);
    }
    return simulateStake(subnetTao, subnetAlphaIn, tradeSizeTao, swapFeeBps);
  }

  /**
   * Calculate max TAO-equivalent trade size that stays under target slippage %.
   */
  function maxTradeForSlippage(subnetTao, targetSlippagePct, swapFeeBps) {
    const feeRate = clamp(Number(swapFeeBps ?? DEFAULT_SWAP_FEE_BPS), 0, 500) / 10000;
    const targetFrac = Math.max(0, targetSlippagePct / 100 - feeRate);
    return Math.max(0, subnetTao * targetFrac);
  }

  /**
   * Generate full slippage & price impact curve across trade sizes for charting.
   */
  function generateSlippageCurve(params) {
    const rTao = Math.max(1, Number(params.subnetTao));
    const rAlpha = Math.max(1, Number(params.subnetAlphaIn));
    const selectedSize = Math.max(0, Number(params.tradeSizeTao));
    const feeBps = Number(params.swapFeeBps ?? DEFAULT_SWAP_FEE_BPS);
    const pointsCount = Number(params.points || 64);

    const maxSize = Math.max(selectedSize * 1.85, rTao * 0.35, 50);
    const points = [];

    for (let i = 0; i <= pointsCount; i++) {
      const sizeTao = (maxSize * i) / pointsCount;
      const stakeRes = simulateStake(rTao, rAlpha, sizeTao, feeBps);
      const p0 = rTao / rAlpha;
      const unstakeRes = simulateUnstake(rTao, rAlpha, sizeTao / p0, feeBps);

      points.push({
        tradeSizeTao: sizeTao,
        stakeSlippagePct: stakeRes.slippagePct,
        stakeImpactPct: stakeRes.priceImpactPct,
        stakeExecPrice: stakeRes.effectivePrice,
        stakeAlphaOut: stakeRes.alphaOut,
        unstakeSlippagePct: unstakeRes.slippagePct,
        unstakeImpactPct: unstakeRes.priceImpactPct,
        unstakeExecPrice: unstakeRes.effectivePrice,
        unstakeTaoOut: unstakeRes.taoOut
      });
    }

    const currentTrade = simulateTradeByTaoSize(
      rTao,
      rAlpha,
      selectedSize,
      params.tradeDirection || 'stake',
      feeBps
    );

    return {
      maxSizeTao: maxSize,
      selectedSizeTao: selectedSize,
      direction: params.tradeDirection || 'stake',
      points,
      currentTrade,
      safeDepth2Pct: maxTradeForSlippage(rTao, 2.0, feeBps),
      safeDepth5Pct: maxTradeForSlippage(rTao, 5.0, feeBps)
    };
  }

  /**
   * Multi-Tempo Dynamic TAO Simulation:
   * - Price-neutral emission injection (tao_in + capped alpha_in = min(tao_in / P, max_alpha_in))
   * - Root Proportion Cap automatic buybacks (excess Root share above cap buys Alpha via AMM)
   * - Optional Whale Dump Stress Test event at `whaleShockTempo`
   * - Parallel Baseline trajectory (without Root Cap buybacks) for visual A/B delta comparison
   */
  function simulateMultiTempo(params) {
    const initTao = Math.max(1, Number(params.subnetTao));
    const initAlpha = Math.max(1, Number(params.subnetAlphaIn));
    const tempos = clamp(Math.round(Number(params.tempos || 24)), 2, 120);
    const emissionPerTempo = Math.max(0, Number(params.emissionTaoPerTempo ?? 20));
    const rootPropCap = clamp(Number(params.rootPropCap ?? 0.20), 0, 1);
    const rootNaturalShare = clamp(Number(params.rootNaturalShare ?? 0.45), 0, 0.95);
    const feeBps = Number(params.swapFeeBps ?? DEFAULT_SWAP_FEE_BPS);
    const whaleShockTempo = Math.round(Number(params.whaleShockTempo || 0));
    const whaleShockTao = Math.max(0, Number(params.whaleShockTao || 0));

    // Active pool (with Root Proportion Cap buybacks)
    let tao = initTao;
    let alpha = initAlpha;
    let cumBuybackTao = 0;
    let cumBuybackAlpha = 0;
    let cumEmittedTao = 0;

    // Baseline pool (no Root Cap buybacks, identical emissions + whale shock)
    let baseTao = initTao;
    let baseAlpha = initAlpha;

    const initialPrice = spotPrice(initTao, initAlpha);
    const series = [];

    series.push({
      tempo: 0,
      blockOffset: 0,
      price: initialPrice,
      baselinePrice: initialPrice,
      subnetTao: tao,
      subnetAlphaIn: alpha,
      kLiquidity: tao * alpha,
      emissionTao: 0,
      emissionAlphaIn: 0,
      buybackTao: 0,
      buybackAlpha: 0,
      cumBuybackTao: 0,
      whaleDumpTao: 0,
      effectiveRootShare: rootNaturalShare,
      priceNeutralCapped: false
    });

    for (let t = 1; t <= tempos; t++) {
      let whaleDumpTao = 0;

      // 1. Optional Whale Dump Stress Event
      if (whaleShockTempo > 0 && t === whaleShockTempo && whaleShockTao > 0) {
        whaleDumpTao = whaleShockTao;
        const pActive = spotPrice(tao, alpha);
        const dumpAlphaActive = whaleShockTao / Math.max(1e-9, pActive);
        const shockActive = simulateUnstake(tao, alpha, dumpAlphaActive, feeBps);
        tao = shockActive.newSubnetTao;
        alpha = shockActive.newSubnetAlphaIn;

        const pBase = spotPrice(baseTao, baseAlpha);
        const dumpAlphaBase = whaleShockTao / Math.max(1e-9, pBase);
        const shockBase = simulateUnstake(baseTao, baseAlpha, dumpAlphaBase, feeBps);
        baseTao = shockBase.newSubnetTao;
        baseAlpha = shockBase.newSubnetAlphaIn;
      }

      // 2. Price-Neutral Emission Injection (Subtensor dTAO rule)
      //    alpha_in_em = min(tao_in_em / spot_price, MAX_ALPHA_IN_PER_TEMPO)
      const pBeforeEm = spotPrice(tao, alpha);
      const uncappedAlphaIn = emissionPerTempo / Math.max(1e-9, pBeforeEm);
      const injectedAlphaIn = Math.min(uncappedAlphaIn, MAX_ALPHA_IN_PER_TEMPO);
      const priceNeutralCapped = uncappedAlphaIn > MAX_ALPHA_IN_PER_TEMPO;

      tao += emissionPerTempo;
      alpha += injectedAlphaIn;
      cumEmittedTao += emissionPerTempo;

      // Mirror emission injection on baseline pool
      const pBaseBefore = spotPrice(baseTao, baseAlpha);
      const baseInjectedAlpha = Math.min(
        emissionPerTempo / Math.max(1e-9, pBaseBefore),
        MAX_ALPHA_IN_PER_TEMPO
      );
      baseTao += emissionPerTempo;
      baseAlpha += baseInjectedAlpha;

      // 3. Root Proportion Cap -> Automatic AMM Buyback
      //    As alpha ecosystem matures over tempos, natural root share gently decays
      //    proportional to cumulative emitted pool depth, keeping model realistic.
      const maturityDecay = Math.pow(0.992, t);
      const dynamicNaturalRoot = clamp(rootNaturalShare * maturityDecay, 0.05, 0.95);
      const excessRootFrac = Math.max(0, dynamicNaturalRoot - rootPropCap);

      // Excess validator TAO emission redirected from Root into Subnet AMM buybacks
      const buybackTao = emissionPerTempo * excessRootFrac;
      let buybackAlpha = 0;

      if (buybackTao > 0) {
        const bbRes = simulateStake(tao, alpha, buybackTao, feeBps);
        tao = bbRes.newSubnetTao;
        alpha = bbRes.newSubnetAlphaIn;
        buybackAlpha = bbRes.alphaOut;
        cumBuybackTao += buybackTao;
        cumBuybackAlpha += buybackAlpha;
      }

      series.push({
        tempo: t,
        blockOffset: t * BLOCKS_PER_TEMPO,
        price: spotPrice(tao, alpha),
        baselinePrice: spotPrice(baseTao, baseAlpha),
        subnetTao: tao,
        subnetAlphaIn: alpha,
        kLiquidity: tao * alpha,
        emissionTao: emissionPerTempo,
        emissionAlphaIn: injectedAlphaIn,
        buybackTao,
        buybackAlpha,
        cumBuybackTao,
        whaleDumpTao,
        effectiveRootShare: Math.min(dynamicNaturalRoot, rootPropCap),
        priceNeutralCapped
      });
    }

    const last = series[series.length - 1];
    const minPricePoint = series.reduce((m, s) => (s.price < m.price ? s : m), series[0]);
    const maxPricePoint = series.reduce((m, s) => (s.price > m.price ? s : m), series[0]);
    const netPriceChangePct = ((last.price - initialPrice) / Math.max(1e-12, initialPrice)) * 100;
    const buybackUpliftPct =
      ((last.price - last.baselinePrice) / Math.max(1e-12, last.baselinePrice)) * 100;
    const liquidityGrowthPct =
      ((last.kLiquidity - initTao * initAlpha) / Math.max(1e-12, initTao * initAlpha)) * 100;

    return {
      series,
      summary: {
        initialPrice,
        finalPrice: last.price,
        finalBaselinePrice: last.baselinePrice,
        netPriceChangePct,
        buybackUpliftPct,
        totalBuybackTao: cumBuybackTao,
        totalBuybackAlpha: cumBuybackAlpha,
        totalEmittedTao: cumEmittedTao,
        finalSubnetTao: last.subnetTao,
        finalSubnetAlphaIn: last.subnetAlphaIn,
        liquidityGrowthPct,
        maxDrawdownPct: ((minPricePoint.price - initialPrice) / Math.max(1e-12, initialPrice)) * 100,
        peakPrice: maxPricePoint.price,
        troughTempo: minPricePoint.tempo,
        whaleShockTempo
      }
    };
  }

  /**
   * Build matching `taopulse.py sim-amm` CLI command for exact reproducibility.
   */
  function buildCliCommand(params) {
    const parts = [
      'python taopulse.py sim-amm',
      `--netuid ${Math.round(Number(params.netuid || 42))}`,
      `--tao ${Number(params.subnetTao).toFixed(0)}`,
      `--alpha ${Number(params.subnetAlphaIn).toFixed(0)}`,
      `--stake ${Number(params.tradeSizeTao).toFixed(0)}`,
      `--tempos ${Math.round(Number(params.tempos || 24))}`,
      `--tao-emit ${Number(params.emissionTaoPerTempo || 18).toFixed(1)}`,
      `--root-prop ${Number(params.rootPropCap).toFixed(2)}`
    ];
    if (Number(params.whaleShockTao) > 0) {
      parts.push(`--whale ${Number(params.whaleShockTao).toFixed(0)}`);
    }
    return parts.join(' ');
  }

  const api = {
    DEFAULT_SWAP_FEE_BPS,
    BLOCKS_PER_TEMPO,
    MAX_ALPHA_IN_PER_TEMPO,
    PRESETS,
    spotPrice,
    simulateStake,
    simulateUnstake,
    simulateTradeByTaoSize,
    maxTradeForSlippage,
    generateSlippageCurve,
    simulateMultiTempo,
    buildCliCommand
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.TaoPulseDtao = api;
})(typeof window !== 'undefined' ? window : globalThis);
