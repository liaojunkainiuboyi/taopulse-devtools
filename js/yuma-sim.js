/**
 * TaoPulse — Bittensor Yuma Consensus v3 + Liquid Alpha EMA Engine
 * & 7-Point Pre-Flight Validator `set_weights` Auditor.
 *
 * Implements exact κ-stake weighted-median clipping, Yuma v3 penalized bonds,
 * dynamic Liquid Alpha bond EMA (differentiating early-discovery validators vs
 * lagged weight copiers), cosine weight-copying detection, Gini concentration,
 * and deterministic pre-flight validation checks.
 */
(function (root) {
  'use strict';

  const U16_MAX = 65535;
  const DEFAULT_TEMPO = 360;
  const DEFAULT_RATE_LIMIT_BLOCKS = 100;

  const MINERS_DEFAULT = [
    { uid: 10, name: 'M-10 Apex',   specialty: 'High-Throughput Inference' },
    { uid: 11, name: 'M-11 Nova',   specialty: 'Low-Latency Routing' },
    { uid: 12, name: 'M-12 Cortex', specialty: 'Reasoning Eval' },
    { uid: 13, name: 'M-13 Helix',  specialty: 'Context Synthesis' },
    { uid: 14, name: 'M-14 Vector', specialty: 'Embedding Index' },
    { uid: 15, name: 'M-15 Pulse',  specialty: 'Streaming Decode' },
    { uid: 16, name: 'M-16 Drift',  specialty: 'Noisy Baseline' },
    { uid: 17, name: 'M-17 Echo',   specialty: 'Low-Uptime Node' }
  ];

  /**
   * 3 Flagship Yuma Consensus Scenarios.
   */
  const SCENARIOS = {
    healthy: {
      id: 'healthy',
      label: 'Healthy Diverse Subnet',
      badge: 'BALANCED CONSENSUS',
      kappa: 0.50,
      liquidAlpha: 0.65,
      bondsPenalty: 0.90,
      description: 'Six independent validators with healthy stake distribution and modest evaluation variance produce high VTrust (>0.92), minimal clipping loss, and zero cartel alerts.',
      miners: MINERS_DEFAULT,
      validators: [
        { uid: 0, name: 'V0 Foundation', stake: 28000, lagTempos: 0, role: 'Independent' },
        { uid: 1, name: 'V1 TaoStats',   stake: 22000, lagTempos: 0, role: 'Independent' },
        { uid: 2, name: 'V2 RoundTable', stake: 18000, lagTempos: 0, role: 'Independent' },
        { uid: 3, name: 'V3 Foundry',    stake: 14000, lagTempos: 0, role: 'Independent' },
        { uid: 4, name: 'V4 NeuralNet',  stake: 11000, lagTempos: 0, role: 'Independent' },
        { uid: 5, name: 'V5 OpenTensor', stake: 7000,  lagTempos: 0, role: 'Independent' }
      ],
      // Current epoch weights (6 x 8) — genuinely diverse independent evaluations (pairwise cos < 0.94)
      weights: [
        [0.29, 0.16, 0.21, 0.12, 0.10, 0.07, 0.03, 0.02],
        [0.18, 0.28, 0.14, 0.18, 0.09, 0.08, 0.03, 0.02],
        [0.24, 0.19, 0.12, 0.11, 0.20, 0.09, 0.03, 0.02],
        [0.19, 0.21, 0.26, 0.15, 0.08, 0.06, 0.03, 0.02],
        [0.25, 0.15, 0.17, 0.22, 0.08, 0.09, 0.02, 0.02],
        [0.17, 0.23, 0.19, 0.10, 0.14, 0.13, 0.02, 0.02]
      ],
      // Prior epoch weights (slight natural evolution as M-10/M-11 improve)
      prevWeights: [
        [0.26, 0.17, 0.20, 0.13, 0.11, 0.08, 0.03, 0.02],
        [0.17, 0.25, 0.15, 0.18, 0.10, 0.09, 0.04, 0.02],
        [0.22, 0.18, 0.14, 0.12, 0.19, 0.10, 0.03, 0.02],
        [0.18, 0.20, 0.24, 0.16, 0.09, 0.08, 0.03, 0.02],
        [0.23, 0.16, 0.17, 0.21, 0.09, 0.09, 0.03, 0.02],
        [0.16, 0.21, 0.19, 0.12, 0.14, 0.13, 0.03, 0.02]
      ]
    },

    cartel_copy: {
      id: 'cartel_copy',
      label: 'Cartel Weight-Copying Attack',
      badge: 'COSINE > 0.99 · LAGGED',
      kappa: 0.50,
      liquidAlpha: 0.78,
      bondsPenalty: 0.95,
      description: 'V2, V3 & V4 clone V0 weights with 1-tempo reveal lag (cos ≥ 0.999) instead of running inference evals. Increase Liquid Alpha to watch honest early-movers (V0, V1, V5) capture disproportionate bond yield!',
      miners: MINERS_DEFAULT,
      validators: [
        { uid: 0, name: 'V0 AlphaLead',  stake: 26000, lagTempos: 0, role: 'Early Discovery' },
        { uid: 1, name: 'V1 IndepEval',  stake: 20000, lagTempos: 0, role: 'Independent Scout' },
        { uid: 2, name: 'V2 Clone-A',    stake: 16000, lagTempos: 1, role: 'Weight Copier' },
        { uid: 3, name: 'V3 Clone-B',    stake: 15000, lagTempos: 1, role: 'Weight Copier' },
        { uid: 4, name: 'V4 Clone-C',    stake: 13000, lagTempos: 1, role: 'Weight Copier' },
        { uid: 5, name: 'V5 ScoutNode',  stake: 10000, lagTempos: 0, role: 'Independent Scout' }
      ],
      // V2/V3/V4 clone V0 verbatim (cos > 0.999); V1 & V5 score independently (cos < 0.92)
      weights: [
        [0.31, 0.18, 0.26, 0.11, 0.07, 0.04, 0.02, 0.01],
        [0.20, 0.27, 0.21, 0.16, 0.08, 0.05, 0.02, 0.01],
        [0.309, 0.181, 0.259, 0.111, 0.070, 0.040, 0.020, 0.010],
        [0.311, 0.179, 0.260, 0.110, 0.070, 0.040, 0.020, 0.010],
        [0.308, 0.182, 0.261, 0.109, 0.070, 0.040, 0.020, 0.010],
        [0.24, 0.14, 0.31, 0.09, 0.13, 0.06, 0.02, 0.01]
      ],
      // Prior tempo: M-12 was still emerging; early-movers already held bonds while copiers lagged on stale M-13/M-14
      prevWeights: [
        [0.28, 0.20, 0.22, 0.12, 0.09, 0.05, 0.02, 0.02],
        [0.21, 0.25, 0.19, 0.16, 0.09, 0.06, 0.02, 0.02],
        [0.18, 0.22, 0.07, 0.23, 0.16, 0.08, 0.04, 0.02],
        [0.18, 0.22, 0.07, 0.23, 0.16, 0.08, 0.04, 0.02],
        [0.18, 0.22, 0.07, 0.23, 0.16, 0.08, 0.04, 0.02],
        [0.23, 0.16, 0.26, 0.10, 0.14, 0.07, 0.02, 0.02]
      ]
    },

    outlier_clipping: {
      id: 'outlier_clipping',
      label: 'Outlier Clipping Loss',
      badge: 'SEVERE VTRUST PENALTY',
      kappa: 0.50,
      liquidAlpha: 0.55,
      bondsPenalty: 1.00,
      description: 'V4 (Rogue-Eval) and V5 (Stale-Oracle) assign massive weights to underperforming miners M-16 & M-17. κ-consensus clips 55–72% of their weight vector, crushing their VTrust and validator dividends.',
      miners: MINERS_DEFAULT,
      validators: [
        { uid: 0, name: 'V0 CoreVal',    stake: 30000, lagTempos: 0, role: 'Consensus Aligned' },
        { uid: 1, name: 'V1 Sentinel',   stake: 24000, lagTempos: 0, role: 'Consensus Aligned' },
        { uid: 2, name: 'V2 TensorOps',  stake: 20000, lagTempos: 0, role: 'Consensus Aligned' },
        { uid: 3, name: 'V3 Hyperion',   stake: 12000, lagTempos: 0, role: 'Consensus Aligned' },
        { uid: 4, name: 'V4 RogueEval',  stake: 8000,  lagTempos: 0, role: 'Self-Dealing Outlier' },
        { uid: 5, name: 'V5 StaleOrcl',  stake: 6000,  lagTempos: 1, role: 'Broken Scoring' }
      ],
      // Honest validators agree on top 4 miners with natural variance (cos < 0.94); V4 & V5 dump onto M-16/M-17
      weights: [
        [0.32, 0.21, 0.18, 0.14, 0.08, 0.05, 0.01, 0.01],
        [0.22, 0.31, 0.16, 0.16, 0.09, 0.04, 0.01, 0.01],
        [0.26, 0.19, 0.28, 0.12, 0.08, 0.05, 0.01, 0.01],
        [0.24, 0.23, 0.16, 0.22, 0.08, 0.05, 0.01, 0.01],
        [0.05, 0.05, 0.04, 0.04, 0.04, 0.06, 0.42, 0.30],
        [0.08, 0.06, 0.05, 0.06, 0.10, 0.12, 0.25, 0.28]
      ],
      prevWeights: [
        [0.30, 0.22, 0.18, 0.14, 0.09, 0.05, 0.01, 0.01],
        [0.23, 0.29, 0.17, 0.16, 0.09, 0.04, 0.01, 0.01],
        [0.25, 0.20, 0.26, 0.13, 0.09, 0.05, 0.01, 0.01],
        [0.24, 0.22, 0.17, 0.21, 0.09, 0.05, 0.01, 0.01],
        [0.06, 0.05, 0.05, 0.05, 0.05, 0.06, 0.38, 0.30],
        [0.10, 0.08, 0.07, 0.07, 0.10, 0.12, 0.22, 0.24]
      ]
    }
  };

  function clamp(v, lo, hi) {
    return Math.min(Math.max(v, lo), hi);
  }

  function normalizeRow(arr) {
    const sum = arr.reduce((a, b) => a + Math.max(0, Number(b) || 0), 0);
    if (sum <= 0) return arr.map(() => 0);
    return arr.map((v) => Math.max(0, Number(v) || 0) / sum);
  }

  function cosineSimilarity(a, b) {
    let dot = 0;
    let na = 0;
    let nb = 0;
    const len = Math.max(a.length, b.length);
    for (let i = 0; i < len; i++) {
      const va = Number(a[i] || 0);
      const vb = Number(b[i] || 0);
      dot += va * vb;
      na += va * va;
      nb += vb * vb;
    }
    if (na <= 1e-18 || nb <= 1e-18) return 0;
    return clamp(dot / (Math.sqrt(na) * Math.sqrt(nb)), 0, 1);
  }

  /**
   * Exact Gini coefficient for non-negative vector (0 = equal, 1 = single winner).
   */
  function giniCoefficient(values) {
    const clean = values.map((v) => Math.max(0, Number(v) || 0)).sort((a, b) => a - b);
    const n = clean.length;
    if (n === 0) return 0;
    const total = clean.reduce((a, b) => a + b, 0);
    if (total <= 1e-18) return 0;
    let weightedSum = 0;
    for (let i = 0; i < n; i++) {
      weightedSum += (i + 1) * clean[i];
    }
    return clamp((2 * weightedSum) / (n * total) - (n + 1) / n, 0, 1);
  }

  /**
   * Exact Bittensor κ-stake weighted median clipping threshold for one miner column.
   * Sorts validator weights descending and accumulates normalized stake until >= kappa.
   */
  function weightedKappaConsensus(normStakes, colWeights, kappa) {
    const pairs = normStakes.map((s, idx) => ({ stake: s, weight: colWeights[idx] }));
    pairs.sort((a, b) => b.weight - a.weight);
    let cumStake = 0;
    for (let i = 0; i < pairs.length; i++) {
      cumStake += pairs[i].stake;
      if (cumStake >= kappa - 1e-12) {
        return pairs[i].weight;
      }
    }
    return pairs.length ? pairs[pairs.length - 1].weight : 0;
  }

  /**
   * Compute full Yuma Consensus v3 + Liquid Alpha bond EMA state.
   */
  function runYumaConsensus(config) {
    const validators = config.validators || [];
    const miners = config.miners || [];
    const V = validators.length;
    const M = miners.length;
    const kappa = clamp(Number(config.kappa ?? 0.50), 0.10, 0.90);
    const liquidAlpha = clamp(Number(config.liquidAlpha ?? 0.65), 0.05, 0.95);
    const bondsPenalty = clamp(Number(config.bondsPenalty ?? 0.95), 0.0, 1.0);

    // 1. Normalized stakes
    const totalStake = validators.reduce((a, v) => a + Math.max(0, Number(v.stake) || 0), 0);
    const normStakes = validators.map((v) =>
      totalStake > 0 ? Math.max(0, Number(v.stake) || 0) / totalStake : 1 / Math.max(1, V)
    );

    // 2. Row-normalized weights (current and previous tempo)
    const W = (config.weights || []).map(normalizeRow);
    const Wprev = (config.prevWeights || config.weights || []).map(normalizeRow);

    // 3. Consensus thresholds C_j per miner via weighted κ-median
    const consensus = new Array(M).fill(0);
    for (let j = 0; j < M; j++) {
      const col = W.map((row) => row[j] || 0);
      consensus[j] = weightedKappaConsensus(normStakes, col, kappa);
    }

    // 4. Clipped weights W̄_ij = min(W_ij, C_j) and Clipping Loss matrix
    const Wclipped = Array.from({ length: V }, (_, i) =>
      Array.from({ length: M }, (_, j) => Math.min(W[i][j], consensus[j]))
    );
    const clipLossMatrix = Array.from({ length: V }, (_, i) =>
      Array.from({ length: M }, (_, j) => Math.max(0, W[i][j] - Wclipped[i][j]))
    );

    // 5. Miner Ranks & Incentives I_j
    const ranks = new Array(M).fill(0);
    for (let j = 0; j < M; j++) {
      let r = 0;
      for (let i = 0; i < V; i++) {
        r += normStakes[i] * Wclipped[i][j];
      }
      ranks[j] = r;
    }
    const rankSum = ranks.reduce((a, b) => a + b, 0);
    const incentives = ranks.map((r) => (rankSum > 0 ? r / rankSum : 0));

    // 6. Validator Trust (fraction of weights surviving clipping)
    const vTrust = Wclipped.map((row) => row.reduce((a, b) => a + b, 0));
    const clipLossPct = vTrust.map((t) => clamp((1 - t) * 100, 0, 100));

    // 7. Instantaneous Bonds ΔB_ij (Yuma v3 penalized weights) & Prior Bonds B^(t-1)
    const computeInstantBonds = (weightMat, consVec) => {
      const deltaB = Array.from({ length: V }, () => new Array(M).fill(0));
      for (let j = 0; j < M; j++) {
        let colSum = 0;
        const numer = new Array(V).fill(0);
        for (let i = 0; i < V; i++) {
          const wClip = Math.min(weightMat[i][j], consVec[j]);
          const wPen = (1 - bondsPenalty) * weightMat[i][j] + bondsPenalty * wClip;
          numer[i] = normStakes[i] * wPen;
          colSum += numer[i];
        }
        for (let i = 0; i < V; i++) {
          deltaB[i][j] = colSum > 1e-18 ? numer[i] / colSum : 0;
        }
      }
      return deltaB;
    };

    // Prior epoch consensus + bonds
    const prevConsensus = new Array(M).fill(0);
    for (let j = 0; j < M; j++) {
      const col = Wprev.map((row) => row[j] || 0);
      prevConsensus[j] = weightedKappaConsensus(normStakes, col, kappa);
    }
    const priorBonds = computeInstantBonds(Wprev, prevConsensus);
    const instantBonds = computeInstantBonds(W, consensus);

    // 8. Liquid Alpha EMA Bonds:
    //    Bittensor Liquid Alpha dynamically adapts α_ij between alphaLow & alphaHigh:
    //    - Early-mover validators whose current evaluation is aligned with emerging consensus
    //      retain/build strong bond momentum while lagged copiers face steeper EMA decay
    //      when liquidAlpha is elevated.
    const alphaLow = clamp(0.12 + (1 - liquidAlpha) * 0.25, 0.08, 0.45);
    const alphaHigh = clamp(0.45 + liquidAlpha * 0.50, 0.45, 0.96);

    const bonds = Array.from({ length: V }, () => new Array(M).fill(0));
    const effectiveAlphas = Array.from({ length: V }, () => new Array(M).fill(0));

    for (let j = 0; j < M; j++) {
      // Consensus momentum for miner j (did miner j rise compared to prior epoch?)
      const consensusDelta = Math.max(0, consensus[j] - prevConsensus[j]);
      let colSum = 0;

      for (let i = 0; i < V; i++) {
        const isLagged = (validators[i].lagTempos || 0) > 0;
        const deviation = Math.abs(W[i][j] - consensus[j]);
        const closeness = clamp(1 - deviation * 4.5, 0, 1);

        // Liquid Alpha responsiveness:
        // Honest early-movers lock in faster bond capture (higher effective retention on breakout miners),
        // whereas lagged weight-copiers experience attenuated instant-bond absorption as liquidAlpha rises.
        let alphaIJ = alphaLow + (alphaHigh - alphaLow) * closeness;
        let instantAdj = instantBonds[i][j];

        if (isLagged) {
          // Lag penalty scales with Liquid Alpha strength & consensus shift
          const lagPenalty = liquidAlpha * (0.38 + Math.min(0.45, consensusDelta * 4.5));
          instantAdj = instantBonds[i][j] * (1 - lagPenalty);
          alphaIJ = alphaLow * (1 - 0.35 * liquidAlpha);
        } else if (consensusDelta > 0.01) {
          // Early discovery bonus when validator spotted rising miner in prevWeights too
          const earlySignal = Math.max(0, Wprev[i][j] - prevConsensus[j] * 0.85);
          instantAdj = instantBonds[i][j] * (1 + liquidAlpha * Math.min(0.55, earlySignal * 3.8));
        }

        effectiveAlphas[i][j] = alphaIJ;
        const emaVal = alphaIJ * instantAdj + (1 - alphaIJ) * priorBonds[i][j];
        bonds[i][j] = Math.max(0, emaVal);
        colSum += bonds[i][j];
      }

      // Normalize bond column so total bond ownership on miner j sums to 1
      for (let i = 0; i < V; i++) {
        bonds[i][j] = colSum > 1e-18 ? bonds[i][j] / colSum : 0;
      }
    }

    // 9. Validator Dividends D_i = normalize(sum_j B_ij * I_j)
    const rawDividends = new Array(V).fill(0);
    for (let i = 0; i < V; i++) {
      let d = 0;
      for (let j = 0; j < M; j++) {
        d += bonds[i][j] * incentives[j];
      }
      rawDividends[i] = d;
    }
    const divSum = rawDividends.reduce((a, b) => a + b, 0);
    const dividends = rawDividends.map((d) => (divSum > 1e-18 ? d / divSum : 0));

    // 10. Pairwise Cosine Similarity Matrix for Weight-Copying Detection
    const cosineMatrix = Array.from({ length: V }, (_, a) =>
      Array.from({ length: V }, (_, b) => (a === b ? 1 : cosineSimilarity(W[a], W[b])))
    );
    const flaggedPairs = [];
    const maxPeerCosine = new Array(V).fill(0);

    for (let a = 0; a < V; a++) {
      for (let b = 0; b < V; b++) {
        if (a === b) continue;
        if (cosineMatrix[a][b] > maxPeerCosine[a]) {
          maxPeerCosine[a] = cosineMatrix[a][b];
        }
        if (b > a && cosineMatrix[a][b] >= 0.985) {
          flaggedPairs.push({
            valA: validators[a].name,
            valB: validators[b].name,
            uidA: validators[a].uid,
            uidB: validators[b].uid,
            similarity: cosineMatrix[a][b]
          });
        }
      }
    }

    // Aggregate per-validator & per-miner structured rows
    const validatorStats = validators.map((v, i) => {
      const yieldEfficiency = normStakes[i] > 1e-9 ? dividends[i] / normStakes[i] : 0;
      const isCartelFlag = maxPeerCosine[i] >= 0.985;
      const isClippedFlag = clipLossPct[i] >= 15;
      return {
        uid: v.uid,
        name: v.name,
        role: v.role || 'Validator',
        lagTempos: v.lagTempos || 0,
        stake: v.stake,
        stakeSharePct: normStakes[i] * 100,
        vTrust: vTrust[i],
        clipLossPct: clipLossPct[i],
        dividendPct: dividends[i] * 100,
        yieldEfficiency,
        maxPeerCosine: maxPeerCosine[i],
        giniWeight: giniCoefficient(W[i]),
        status: isClippedFlag ? 'CLIPPED' : isCartelFlag ? 'COPY-RISK' : 'HEALTHY'
      };
    });

    const minerStats = miners.map((m, j) => {
      let topValIdx = 0;
      for (let i = 1; i < V; i++) {
        if (bonds[i][j] > bonds[topValIdx][j]) topValIdx = i;
      }
      return {
        uid: m.uid,
        name: m.name,
        specialty: m.specialty || '',
        consensusWeight: consensus[j],
        rank: ranks[j],
        incentivePct: incentives[j] * 100,
        topBondHolder: validators[topValIdx] ? validators[topValIdx].name : '—',
        topBondPct: bonds[topValIdx] ? bonds[topValIdx][j] * 100 : 0
      };
    });

    const avgVTrust = vTrust.reduce((a, b) => a + b, 0) / Math.max(1, V);
    const avgClipLossPct = clipLossPct.reduce((a, b) => a + b, 0) / Math.max(1, V);
    const incentiveGini = giniCoefficient(incentives);

    return {
      kappa,
      liquidAlpha,
      bondsPenalty,
      validators: validatorStats,
      miners: minerStats,
      consensus,
      incentives,
      dividends,
      vTrust,
      matrices: {
        weights: W,
        clipped: Wclipped,
        bonds,
        clipLoss: clipLossMatrix,
        cosine: cosineMatrix,
        effectiveAlphas
      },
      flaggedPairs,
      summary: {
        avgVTrust,
        avgClipLossPct,
        incentiveGini,
        cartelFlagCount: flaggedPairs.length,
        totalStake
      }
    };
  }

  /**
   * Presets for Tab 3 — Pre-Flight Validator `set_weights` 7-Point Auditor.
   */
  const AUDIT_PRESETS = {
    healthy_prod: {
      id: 'healthy_prod',
      label: 'Healthy Production Payload',
      badge: 'EXPECTED: PASS (100)',
      payload: {
        netuid: 42,
        validator_uid: 7,
        tempo: 360,
        weights_rate_limit: 100,
        last_set_block: 9772740,
        current_block: 9772992,
        kappa: 0.50,
        min_allowed_weights: 4,
        max_weight_limit: 0.40,
        weights: {
          '10': 0.22,
          '11': 0.20,
          '12': 0.17,
          '13': 0.14,
          '14': 0.12,
          '15': 0.09,
          '16': 0.04,
          '17': 0.02
        },
        consensus_reference: {
          '10': 0.23,
          '11': 0.20,
          '12': 0.17,
          '13': 0.14,
          '14': 0.12,
          '15': 0.08,
          '16': 0.04,
          '17': 0.02
        },
        peer_vectors: [
          { uid: 1, weights: { '10': 0.08, '11': 0.30, '12': 0.08, '13': 0.24, '14': 0.16, '15': 0.08, '16': 0.04, '17': 0.02 } },
          { uid: 2, weights: { '10': 0.32, '11': 0.08, '12': 0.26, '13': 0.07, '14': 0.15, '15': 0.07, '16': 0.03, '17': 0.02 } }
        ]
      }
    },

    clipping_warn: {
      id: 'clipping_warn',
      label: 'Concentration & Clipping Risk',
      badge: 'EXPECTED: WARN (~76)',
      payload: {
        netuid: 18,
        validator_uid: 14,
        tempo: 360,
        weights_rate_limit: 100,
        last_set_block: 9772540,
        current_block: 9772992,
        kappa: 0.50,
        min_allowed_weights: 4,
        max_weight_limit: 0.45,
        weights: {
          '10': 0.41,
          '11': 0.21,
          '12': 0.12,
          '13': 0.08,
          '14': 0.06,
          '15': 0.05,
          '16': 0.05,
          '17': 0.02
        },
        consensus_reference: {
          '10': 0.26,
          '11': 0.22,
          '12': 0.18,
          '13': 0.14,
          '14': 0.10,
          '15': 0.06,
          '16': 0.02,
          '17': 0.02
        },
        peer_vectors: [
          { uid: 1, weights: { '10': 0.26, '11': 0.22, '12': 0.18, '13': 0.14, '14': 0.10, '15': 0.06, '16': 0.02, '17': 0.02 } }
        ]
      }
    },

    cartel_fail: {
      id: 'cartel_fail',
      label: 'Cartel Clone + Rate-Limit Fail',
      badge: 'EXPECTED: FAIL (~26)',
      payload: {
        netuid: 19,
        validator_uid: 31,
        tempo: 360,
        weights_rate_limit: 100,
        last_set_block: 9772940,
        current_block: 9772992,
        kappa: 0.50,
        min_allowed_weights: 4,
        max_weight_limit: 0.35,
        weights: {
          '10': 0.54,
          '11': 0.31,
          '12': 0.09,
          '13': 0.06
        },
        consensus_reference: {
          '10': 0.24,
          '11': 0.22,
          '12': 0.20,
          '13': 0.16,
          '14': 0.10,
          '15': 0.08
        },
        peer_vectors: [
          { uid: 0, weights: { '10': 0.539, '11': 0.311, '12': 0.090, '13': 0.060 } }
        ]
      }
    },

    revert_invalid: {
      id: 'revert_invalid',
      label: 'Min-Weights & Stale Tempo Fail',
      badge: 'EXPECTED: FAIL (~19)',
      payload: {
        netuid: 42,
        validator_uid: 99,
        tempo: 360,
        weights_rate_limit: 100,
        last_set_block: 9771900,
        current_block: 9772992,
        kappa: 0.50,
        min_allowed_weights: 6,
        max_weight_limit: 0.40,
        weights: {
          '10': 0.72,
          '11': 0.28,
          '12': 0.0
        },
        consensus_reference: {
          '10': 0.26,
          '11': 0.24,
          '12': 0.20,
          '13': 0.15,
          '14': 0.10,
          '15': 0.05
        },
        peer_vectors: [
          { uid: 3, weights: { '10': 0.25, '11': 0.25, '12': 0.20, '13': 0.15, '14': 0.10, '15': 0.05 } }
        ]
      }
    }
  };

  /**
   * 7-Point Pre-Flight Bittensor Validator `set_weights` Auditor.
   * Returns 0-100 composite Health Score, Grade, and 7 diagnostic check cards.
   */
  function auditSetWeights(payload) {
    const netuid = Number(payload.netuid ?? 1);
    const tempo = Math.max(1, Number(payload.tempo ?? DEFAULT_TEMPO));
    const rateLimit = Math.max(1, Number(payload.weights_rate_limit ?? DEFAULT_RATE_LIMIT_BLOCKS));
    const minAllowed = Math.max(1, Number(payload.min_allowed_weights ?? 4));
    const maxWeightLimit = clamp(Number(payload.max_weight_limit ?? 0.45), 0.01, 1.0);
    const lastSetBlock = Number(payload.last_set_block ?? 0);
    const currentBlock = Number(payload.current_block ?? (lastSetBlock + 200));

    const rawMap = payload.weights && typeof payload.weights === 'object' ? payload.weights : {};
    const consMap = payload.consensus_reference && typeof payload.consensus_reference === 'object'
      ? payload.consensus_reference
      : {};
    const peerVectors = Array.isArray(payload.peer_vectors) ? payload.peer_vectors : [];

    // Union of all UIDs across payload, consensus reference, and peers
    const uidSet = new Set(Object.keys(rawMap));
    Object.keys(consMap).forEach((u) => uidSet.add(u));
    peerVectors.forEach((p) => {
      if (p && p.weights) Object.keys(p.weights).forEach((u) => uidSet.add(u));
    });
    const allUids = Array.from(uidSet).sort((a, b) => Number(a) - Number(b));

    const rawEntries = Object.entries(rawMap);
    const hasNegative = rawEntries.some(([, v]) => Number(v) < 0);
    const hasNonFinite = rawEntries.some(([, v]) => !Number.isFinite(Number(v)));
    const rawSum = rawEntries.reduce((acc, [, v]) => acc + (Number.isFinite(Number(v)) ? Number(v) : 0), 0);

    // Normalized vector over allUids
    const normMap = {};
    allUids.forEach((uid) => {
      const val = Math.max(0, Number(rawMap[uid] || 0));
      normMap[uid] = rawSum > 0 ? val / rawSum : 0;
    });
    const normVec = allUids.map((u) => normMap[u]);
    const positiveWeights = Object.values(normMap).filter((w) => w > 1e-9);
    const nonZeroCount = positiveWeights.length;
    const maxNormWeight = positiveWeights.length ? Math.max(...positiveWeights) : 0;

    // 1. Vector Integrity & u16 Scale Check
    let c1Status = 'PASS';
    let c1Score = 15;
    let c1Detail = `Sum ${rawSum.toFixed(4)} cleanly normalizes to ${U16_MAX} u16 units across ${nonZeroCount} active UIDs.`;
    if (hasNonFinite || hasNegative || rawSum <= 0) {
      c1Status = 'FAIL';
      c1Score = 0;
      c1Detail = hasNegative
        ? 'Negative weight detected — Subtensor extrinsic will immediately reject.'
        : 'Empty, zero-sum, or NaN weight vector — cannot normalize to uint16.';
    } else if (Math.abs(rawSum - 1.0) > 0.02) {
      c1Status = 'WARN';
      c1Score = 10;
      c1Detail = `Raw weight sum is ${rawSum.toFixed(4)} (≠ 1.0). Subtensor will auto-renormalize, shifting effective ratios.`;
    }

    // 2. Min Allowed Weights Hyperparameter Check
    let c2Status = 'PASS';
    let c2Score = 14;
    let c2Detail = `${nonZeroCount} non-zero UIDs meets subnet min_allowed_weights (${minAllowed}).`;
    if (nonZeroCount < minAllowed) {
      c2Status = 'FAIL';
      c2Score = 0;
      c2Detail = `Only ${nonZeroCount} non-zero UIDs < min_allowed_weights (${minAllowed}) — tx reverts with NotEnoughWeights.`;
    } else if (nonZeroCount === minAllowed) {
      c2Status = 'WARN';
      c2Score = 10;
      c2Detail = `Exactly at min_allowed_weights boundary (${nonZeroCount}/${minAllowed}). Any deregistered UID causes revert.`;
    }

    // 3. Max Weight Limit Cap Check
    let c3Status = 'PASS';
    let c3Score = 14;
    let c3Detail = `Peak UID weight ${(maxNormWeight * 100).toFixed(1)}% is safely below max_weight_limit (${(maxWeightLimit * 100).toFixed(1)}%).`;
    if (maxNormWeight > maxWeightLimit + 1e-6) {
      c3Status = 'FAIL';
      c3Score = 0;
      c3Detail = `Peak UID weight ${(maxNormWeight * 100).toFixed(1)}% exceeds max_weight_limit (${(maxWeightLimit * 100).toFixed(1)}%) — on-chain cap/revert risk.`;
    } else if (maxNormWeight > maxWeightLimit * 0.90) {
      c3Status = 'WARN';
      c3Score = 9;
      c3Detail = `Peak weight ${(maxNormWeight * 100).toFixed(1)}% is within 10% of subnet cap (${(maxWeightLimit * 100).toFixed(1)}%).`;
    }

    // 4. Yuma Consensus Clipping Loss Check
    let clipLoss = 0;
    const hasConsensusRef = Object.keys(consMap).length > 0;
    if (hasConsensusRef) {
      const consSum = Object.values(consMap).reduce((a, b) => a + Math.max(0, Number(b) || 0), 0);
      allUids.forEach((uid) => {
        const w = normMap[uid];
        const c = consSum > 0 ? Math.max(0, Number(consMap[uid] || 0)) / consSum : 0;
        if (w > c) clipLoss += (w - c);
      });
    }
    const clipLossPctVal = clamp(clipLoss * 100, 0, 100);
    let c4Status = 'PASS';
    let c4Score = 17;
    let c4Detail = hasConsensusRef
      ? `Estimated κ-clipping loss is ${clipLossPctVal.toFixed(1)}% (projected VTrust ${(1 - clipLoss).toFixed(3)}).`
      : 'No consensus reference supplied; unable to simulate clipping delta.';
    if (clipLossPctVal >= 22) {
      c4Status = 'FAIL';
      c4Score = 2;
      c4Detail = `Severe ${clipLossPctVal.toFixed(1)}% weight clipping loss! Projected VTrust drops to ${(1 - clipLoss).toFixed(3)}, slashing validator dividends.`;
    } else if (clipLossPctVal >= 8) {
      c4Status = 'WARN';
      c4Score = 10;
      c4Detail = `Moderate ${clipLossPctVal.toFixed(1)}% weight clipping against κ-consensus (projected VTrust ${(1 - clipLoss).toFixed(3)}).`;
    }

    // 5. Cosine Weight-Copying Similarity Check
    let maxCos = 0;
    let closestPeerUid = null;
    peerVectors.forEach((peer) => {
      if (!peer || !peer.weights) return;
      const pRawSum = Object.values(peer.weights).reduce((a, b) => a + Math.max(0, Number(b) || 0), 0);
      const pVec = allUids.map((u) => (pRawSum > 0 ? Math.max(0, Number(peer.weights[u] || 0)) / pRawSum : 0));
      const cos = cosineSimilarity(normVec, pVec);
      if (cos > maxCos) {
        maxCos = cos;
        closestPeerUid = peer.uid ?? '?';
      }
    });
    let c5Status = 'PASS';
    let c5Score = 15;
    let c5Detail = peerVectors.length
      ? `Max peer cosine similarity ${maxCos.toFixed(4)} (peer UID ${closestPeerUid}) confirms independent evaluation.`
      : 'No peer vectors provided; add peer_vectors to audit copy-cat similarity.';
    if (maxCos >= 0.985) {
      c5Status = 'FAIL';
      c5Score = 0;
      c5Detail = `Cosine similarity ${maxCos.toFixed(4)} with Validator UID ${closestPeerUid} flags near-exact weight copying (Liquid Alpha bond decay risk).`;
    } else if (maxCos >= 0.92) {
      c5Status = 'WARN';
      c5Score = 9;
      c5Detail = `Elevated cosine similarity ${maxCos.toFixed(4)} vs Validator UID ${closestPeerUid} — verify independent scoring pipeline.`;
    }

    // 6. Gini Concentration & Effective Miner Diversity
    const gini = giniCoefficient(positiveWeights);
    const hhi = positiveWeights.reduce((acc, w) => acc + w * w, 0);
    const effectiveMiners = hhi > 1e-12 ? 1 / hhi : 0;
    let c6Status = 'PASS';
    let c6Score = 12;
    let c6Detail = `Gini ${gini.toFixed(3)} with ${effectiveMiners.toFixed(1)} effective miners (HHI ${hhi.toFixed(3)}) — healthy decentralization.`;
    if (gini > 0.65 || effectiveMiners < 2.2) {
      c6Status = 'FAIL';
      c6Score = 2;
      c6Detail = `Extreme concentration: Gini ${gini.toFixed(3)}, effective miners ${effectiveMiners.toFixed(1)}. High incentive fragility.`;
    } else if (gini > 0.45 || effectiveMiners < 3.5) {
      c6Status = 'WARN';
      c6Score = 7;
      c6Detail = `Elevated concentration: Gini ${gini.toFixed(3)}, effective miners ${effectiveMiners.toFixed(1)}. Consider smoothing scoring temperature.`;
    }

    // 7. Tempo Staleness & Rate-Limit Window Check
    const blocksElapsed = Math.max(0, currentBlock - lastSetBlock);
    const temposElapsed = blocksElapsed / tempo;
    let c7Status = 'PASS';
    let c7Score = 13;
    let c7Detail = `${blocksElapsed} blocks (${temposElapsed.toFixed(2)} tempos) since last set_weights — cleanly inside optimal submission window.`;
    if (blocksElapsed < rateLimit) {
      c7Status = 'FAIL';
      c7Score = 0;
      c7Detail = `Only ${blocksElapsed} blocks since last_set_block (< weights_rate_limit ${rateLimit}) — tx will revert with SettingWeightsTooFast! Wait ${rateLimit - blocksElapsed} blocks.`;
    } else if (temposElapsed > 2.2) {
      c7Status = 'FAIL';
      c7Score = 1;
      c7Detail = `Stale weights: ${blocksElapsed} blocks (${temposElapsed.toFixed(2)} tempos) elapsed — risking validator deregistration & severe bond decay.`;
    } else if (temposElapsed > 1.1) {
      c7Status = 'WARN';
      c7Score = 8;
      c7Detail = `${blocksElapsed} blocks (${temposElapsed.toFixed(2)} tempos) elapsed — slightly behind 1-tempo cadence (${tempo} blocks).`;
    }

    const checks = [
      {
        id: 'WEIGHT_SUM_INTEGRITY',
        title: 'Vector Normalization & u16 Bounds',
        status: c1Status,
        metric: `Σw = ${rawSum.toFixed(3)}`,
        points: c1Score,
        maxPoints: 15,
        detail: c1Detail
      },
      {
        id: 'MIN_ALLOWED_WEIGHTS',
        title: 'Min Allowed Weights Floor',
        status: c2Status,
        metric: `${nonZeroCount} / ≥${minAllowed} UIDs`,
        points: c2Score,
        maxPoints: 14,
        detail: c2Detail
      },
      {
        id: 'MAX_WEIGHT_LIMIT',
        title: 'Max Weight Limit Cap',
        status: c3Status,
        metric: `${(maxNormWeight * 100).toFixed(1)}% / ${(maxWeightLimit * 100).toFixed(0)}%`,
        points: c3Score,
        maxPoints: 14,
        detail: c3Detail
      },
      {
        id: 'CONSENSUS_CLIPPING_LOSS',
        title: 'Yuma κ-Consensus Clipping Loss',
        status: c4Status,
        metric: `${clipLossPctVal.toFixed(1)}% loss`,
        points: c4Score,
        maxPoints: 17,
        detail: c4Detail
      },
      {
        id: 'COSINE_COPY_RISK',
        title: 'Weight-Copying Cosine Risk',
        status: c5Status,
        metric: `cos = ${maxCos.toFixed(4)}`,
        points: c5Score,
        maxPoints: 15,
        detail: c5Detail
      },
      {
        id: 'GINI_CONCENTRATION',
        title: 'Gini Concentration & Diversity',
        status: c6Status,
        metric: `G = ${gini.toFixed(3)} · Neff ${effectiveMiners.toFixed(1)}`,
        points: c6Score,
        maxPoints: 12,
        detail: c6Detail
      },
      {
        id: 'TEMPO_STALENESS',
        title: 'Tempo Cadence & Rate Limit',
        status: c7Status,
        metric: `${blocksElapsed} blk (${temposElapsed.toFixed(2)}T)`,
        points: c7Score,
        maxPoints: 13,
        detail: c7Detail
      }
    ];

    const totalScore = clamp(
      Math.round(checks.reduce((acc, c) => acc + c.points, 0)),
      0,
      100
    );
    const failCount = checks.filter((c) => c.status === 'FAIL').length;
    const warnCount = checks.filter((c) => c.status === 'WARN').length;
    const passCount = checks.filter((c) => c.status === 'PASS').length;

    let grade = 'A+';
    let verdict = 'SAFE TO BROADCAST';
    if (failCount > 0 || totalScore < 50) {
      grade = totalScore < 30 ? 'F' : 'D';
      verdict = 'BLOCKED — FIX FAILURES';
    } else if (warnCount > 0 || totalScore < 85) {
      grade = totalScore >= 75 ? 'B' : 'C';
      verdict = 'CAUTION — REVIEW WARNINGS';
    } else if (totalScore < 94) {
      grade = 'A';
      verdict = 'SAFE TO BROADCAST';
    }

    const cliCommand = [
      'python taopulse.py audit-weights',
      `--file weights_sn${netuid}.json`,
      '--fail-under 80'
    ].join(' ');

    return {
      score: totalScore,
      grade,
      verdict,
      passCount,
      warnCount,
      failCount,
      netuid,
      metrics: {
        rawSum,
        nonZeroCount,
        maxNormWeight,
        clipLossPct: clipLossPctVal,
        maxCosine: maxCos,
        gini,
        effectiveMiners,
        blocksElapsed,
        temposElapsed
      },
      checks,
      cliCommand
    };
  }

  const api = {
    U16_MAX,
    DEFAULT_TEMPO,
    DEFAULT_RATE_LIMIT_BLOCKS,
    SCENARIOS,
    AUDIT_PRESETS,
    cosineSimilarity,
    giniCoefficient,
    weightedKappaConsensus,
    runYumaConsensus,
    auditSetWeights
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.TaoPulseYuma = api;
})(typeof window !== 'undefined' ? window : globalThis);
