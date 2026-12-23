/**
 * TaoPulse — Interactive Workbench Controller.
 * Wires live Subtensor telemetry, dTAO AMM & Buyback Lab, Yuma v3 Liquid Alpha Lab,
 * 7-Point Pre-Flight set_weights Auditor, and Subnet pytest Scaffold + RPC Console.
 */
(function () {
  'use strict';

  const Dtao = window.TaoPulseDtao;
  const Yuma = window.TaoPulseYuma;
  const Subtensor = window.TaoPulseSubtensor;
  const Charts = window.TaoPulseCharts;

  // Global Application State
  const state = {
    activeTab: 'tab-dtao',
    network: 'finney',
    telemetry: null,

    // Tab 1: dTAO
    dtao: { ...Dtao.PRESETS.young_sn42 },
    dtaoLastCurve: null,
    dtaoLastSim: null,
    slippageHoverX: null,
    tempoHoverX: null,

    // Tab 2: Yuma
    yumaScenarioId: 'healthy',
    yumaKappa: Yuma.SCENARIOS.healthy.kappa,
    yumaLiquidAlpha: Yuma.SCENARIOS.healthy.liquidAlpha,
    yumaBondsPenalty: Yuma.SCENARIOS.healthy.bondsPenalty,
    heatmapMode: 'weights',
    heatmapHoverCell: null,
    heatmapGeom: null,
    yumaResult: null,

    // Tab 3: Auditor
    auditPresetId: 'healthy_prod',
    auditResult: null,

    // Tab 4: Scaffold & RPC
    rpcMethod: 'chain_getHeader',
    rpcLastResponse: null
  };

  const $ = (id) => document.getElementById(id);

  function fmtNum(val, dec = 2) {
    return Number(val).toLocaleString('en-US', {
      minimumFractionDigits: dec,
      maximumFractionDigits: dec
    });
  }

  function fmtInt(val) {
    return Math.round(Number(val)).toLocaleString('en-US');
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  async function copyText(text, label) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      showToast(`Copied ${label}`);
    } catch (_) {
      showToast(`Copy failed — select manually`);
    }
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`Downloaded ${filename}`);
  }

  // =========================================================================
  // TOP LIVE SUBTENSOR TELEMETRY BAR
  // =========================================================================

  function renderTelemetry(tel) {
    state.telemetry = tel;
    $('tel-block').textContent = `#${fmtInt(tel.blockNumber)}`;
    $('tel-runtime').textContent = `${tel.specName} v${tel.specVersion}`;
    $('tel-peers').textContent = tel.peers !== null ? String(tel.peers) : '—';
    $('tel-latency').textContent = tel.latencyMs !== null ? `${tel.latencyMs} ms` : 'SNAPSHOT';

    const net = Subtensor.getNetwork(state.network);
    const badge = $('tel-provenance');
    const badgeText = $('tel-provenance-text');
    badge.classList.remove('badge-live', 'badge-snapshot', 'badge-connecting');

    if (tel.isLive) {
      badge.classList.add('badge-live');
      badgeText.textContent = `${net.shortLabel} RPC · LIVE`;
      badge.title = `Connected live via ${tel.transport} to ${tel.endpoint} (${tel.latencyMs} ms)`;
    } else {
      badge.classList.add('badge-snapshot');
      badgeText.textContent = `${net.shortLabel} · SNAPSHOT`;
      badge.title = `Live RPC unreachable (${tel.error || 'offline'}). Displaying verified Subtensor snapshot for ${tel.networkLabel}.`;
    }

    $('rpc-endpoint-display').textContent = `${net.wsUrl}  (${net.label})`;
  }

  async function refreshTelemetry(notify) {
    const btn = $('btn-refresh-rpc');
    const badge = $('tel-provenance');
    const badgeText = $('tel-provenance-text');
    const net = Subtensor.getNetwork(state.network);

    btn.classList.add('loading');
    badge.classList.remove('badge-live', 'badge-snapshot');
    badge.classList.add('badge-connecting');
    badgeText.textContent = `${net.shortLabel} RPC · SYNC`;

    const tel = await Subtensor.fetchTelemetry(state.network, 5500);
    btn.classList.remove('loading');
    renderTelemetry(tel);

    if (notify) {
      showToast(
        tel.isLive
          ? `Live ${tel.networkLabel} block #${fmtInt(tel.blockNumber)} (${tel.latencyMs} ms)`
          : `Using Verified ${tel.networkLabel} Snapshot (#${fmtInt(tel.blockNumber)})`
      );
    }
  }

  // =========================================================================
  // TAB NAVIGATION
  // =========================================================================

  function switchTab(tabId) {
    state.activeTab = tabId;
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      const active = btn.dataset.tab === tabId;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    document.querySelectorAll('.tab-panel').forEach((sec) => {
      sec.classList.toggle('active', sec.id === tabId);
    });

    // Redraw canvases inside newly visible tab for exact DPR sizing
    requestAnimationFrame(() => {
      if (tabId === 'tab-dtao') renderDtaoCharts();
      if (tabId === 'tab-yuma') renderYumaHeatmap();
      if (tabId === 'tab-audit' && state.auditResult) {
        Charts.drawHealthGauge(
          $('canvas-health-gauge'),
          state.auditResult.score,
          state.auditResult.grade,
          state.auditResult.verdict
        );
      }
    });
  }

  // =========================================================================
  // TAB 1: dTAO AMM & BUYBACK LAB
  // =========================================================================

  function syncDtaoInputsFromState() {
    const d = state.dtao;
    $('dtao-tao').value = d.subnetTao;
    $('dtao-alpha').value = d.subnetAlphaIn;
    $('dtao-trade').value = d.tradeSizeTao;
    $('dtao-root-cap').value = Math.round(d.rootPropCap * 100);
    $('dtao-root-share').value = Math.round(d.rootNaturalShare * 100);
    $('dtao-emission').value = d.emissionTaoPerTempo;
    $('dtao-tempos').value = d.tempos;
    $('dtao-whale-tao').value = d.whaleShockTao || 0;
    $('dtao-whale-tempo').value = d.whaleShockTempo || 0;

    $('btn-dir-stake').classList.toggle('active', d.tradeDirection !== 'unstake');
    $('btn-dir-unstake').classList.toggle('active', d.tradeDirection === 'unstake');
    $('dtao-preset-desc').textContent = d.description || 'Custom dTAO constant-product AMM & emission configuration.';
  }

  function renderDtaoCharts() {
    if (!state.dtaoLastCurve || !state.dtaoLastSim) return;
    Charts.drawSlippageCurve($('canvas-slippage'), state.dtaoLastCurve, state.slippageHoverX);
    Charts.drawTempoTrajectory($('canvas-tempo'), state.dtaoLastSim, state.tempoHoverX);
  }

  function recomputeDtao() {
    const d = state.dtao;
    $('val-dtao-tao').textContent = `${fmtInt(d.subnetTao)} τ`;
    $('val-dtao-alpha').textContent = `${fmtInt(d.subnetAlphaIn)} α`;
    $('val-dtao-trade').textContent = `${fmtInt(d.tradeSizeTao)} τ`;
    $('val-dtao-root-cap').textContent = `${Math.round(d.rootPropCap * 100)}%`;
    $('val-dtao-root-share').textContent = `${Math.round(d.rootNaturalShare * 100)}%`;
    $('val-dtao-emission').textContent = `${fmtInt(d.emissionTaoPerTempo)} τ`;
    $('val-dtao-tempos').textContent = `${Math.round(d.tempos)} T`;
    $('val-dtao-whale-tao').textContent = d.whaleShockTao > 0 ? `-${fmtInt(d.whaleShockTao)} τ` : '0 τ';
    $('val-dtao-whale-tempo').textContent =
      d.whaleShockTempo > 0 && d.whaleShockTao > 0 ? `Tempo ${d.whaleShockTempo}` : 'Off';

    const curve = Dtao.generateSlippageCurve(d);
    const sim = Dtao.simulateMultiTempo(d);
    state.dtaoLastCurve = curve;
    state.dtaoLastSim = sim;

    const trade = curve.currentTrade;
    const sum = sim.summary;
    const isUnstake = d.tradeDirection === 'unstake';

    // KPI Cards
    $('kpi-spot-price').textContent = `${trade.spotPriceBefore.toFixed(4)} τ/α`;
    $('kpi-pool-k').textContent = `k = ${(trade.kBefore / 1e6).toFixed(2)}M τ·α`;

    const slipEl = $('kpi-slippage');
    slipEl.textContent = `${trade.slippagePct.toFixed(2)}%`;
    slipEl.className = 'kpi-val mono ' + (
      trade.slippagePct >= 5 ? 'accent-crimson' : trade.slippagePct >= 2 ? 'accent-amber' : 'accent-emerald'
    );
    const impSign = trade.priceImpactPct >= 0 ? '+' : '';
    $('kpi-impact').textContent = `Price Impact ${impSign}${trade.priceImpactPct.toFixed(2)}%`;

    if (isUnstake) {
      $('kpi-trade-out').textContent = `+${fmtNum(trade.taoOut, 2)} τ`;
      $('kpi-exec-price').textContent = `Sold ${fmtNum(trade.alphaIn, 1)} α @ ${trade.effectivePrice.toFixed(4)}`;
    } else {
      $('kpi-trade-out').textContent = `+${fmtNum(trade.alphaOut, 1)} α`;
      $('kpi-exec-price').textContent = `Exec ${trade.effectivePrice.toFixed(4)} τ/α`;
    }

    $('kpi-safe-depth').textContent = `${fmtNum(curve.safeDepth2Pct, 1)} / ${fmtNum(curve.safeDepth5Pct, 1)} τ`;
    $('kpi-buybacks').textContent = `${fmtNum(sum.totalBuybackTao, 1)} τ`;
    $('kpi-buyback-alpha').textContent = `${fmtNum(sum.totalBuybackAlpha, 1)} α retired`;

    const endPriceEl = $('kpi-end-price');
    endPriceEl.textContent = `${sum.finalPrice.toFixed(4)} τ/α`;
    endPriceEl.className = 'kpi-val mono ' + (sum.netPriceChangePct >= 0 ? 'accent-emerald' : 'accent-crimson');
    const upliftSign = sum.buybackUpliftPct >= 0 ? '+' : '';
    $('kpi-price-uplift').textContent = `${upliftSign}${sum.buybackUpliftPct.toFixed(2)}% vs no-cap base`;

    // Status Badges
    const slipBadge = $('slippage-badge');
    if (trade.slippagePct >= 5) {
      slipBadge.className = 'status-pill pill-fail';
      slipBadge.textContent = 'HIGH SLIPPAGE';
    } else if (trade.slippagePct >= 2) {
      slipBadge.className = 'status-pill pill-warn';
      slipBadge.textContent = 'MODERATE SLIP';
    } else {
      slipBadge.className = 'status-pill pill-pass';
      slipBadge.textContent = 'HEALTHY DEPTH';
    }

    const bbBadge = $('buyback-badge');
    if (sum.totalBuybackTao > 0.5) {
      bbBadge.className = 'status-pill pill-cyan';
      bbBadge.textContent = `BUYBACK +${fmtNum(sum.totalBuybackTao, 0)} τ`;
    } else {
      bbBadge.className = 'status-pill pill-warn';
      bbBadge.textContent = 'NO EXCESS ROOT CAP';
    }

    $('dtao-cli-cmd').textContent = Dtao.buildCliCommand(d);
    renderDtaoLadder(d);
    renderDtaoCharts();
  }

  function renderDtaoLadder(d) {
    const tbody = $('tbody-dtao-ladder');
    if (!tbody) return;
    const spot = Dtao.spotPrice(d.subnetTao, d.subnetAlphaIn);
    const tiers = [
      { label: '1.0% Pool', frac: 0.01 },
      { label: '2.5% Pool', frac: 0.025 },
      { label: '5.0% Pool', frac: 0.05 },
      { label: '10.0% Pool', frac: 0.10 },
      { label: '25.0% Pool', frac: 0.25 }
    ];

    let closestIdx = 0;
    let minDiff = Infinity;
    tiers.forEach((t, idx) => {
      const diff = Math.abs(d.subnetTao * t.frac - d.tradeSizeTao);
      if (diff < minDiff) {
        minDiff = diff;
        closestIdx = idx;
      }
    });

    tbody.innerHTML = tiers
      .map((t, idx) => {
        const sizeTao = d.subnetTao * t.frac;
        const st = Dtao.simulateStake(d.subnetTao, d.subnetAlphaIn, sizeTao, d.swapFeeBps);
        const alphaEq = spot > 0 ? sizeTao / spot : 0;
        const un = Dtao.simulateUnstake(d.subnetTao, d.subnetAlphaIn, alphaEq, d.swapFeeBps);
        const stCls = st.slippagePct >= 5 ? 'accent-crimson' : st.slippagePct >= 2 ? 'accent-amber' : 'accent-emerald';
        const unCls = un.slippagePct >= 5 ? 'accent-crimson' : un.slippagePct >= 2 ? 'accent-amber' : 'accent-emerald';
        const rowCls = idx === closestIdx ? 'row-highlight' : '';
        return `
          <tr class="${rowCls}">
            <td class="mono">${t.label}</td>
            <td class="num">${fmtNum(sizeTao, 1)} τ</td>
            <td class="num">${fmtNum(st.alphaOut, 1)} α</td>
            <td class="num ${stCls}">${st.slippagePct.toFixed(2)}%</td>
            <td class="num">${fmtNum(un.taoOut, 2)} τ</td>
            <td class="num ${unCls}">${un.slippagePct.toFixed(2)}%</td>
            <td class="num">${st.spotPriceAfter.toFixed(4)} τ/α</td>
          </tr>
        `;
      })
      .join('');
  }

  function applyDtaoPreset(presetId) {
    const preset = Dtao.PRESETS[presetId];
    if (!preset) return;
    state.dtao = { ...preset };
    document.querySelectorAll('[data-dtao-preset]').forEach((b) => {
      b.classList.toggle('active', b.dataset.dtaoPreset === presetId);
    });
    syncDtaoInputsFromState();
    recomputeDtao();
  }

  // =========================================================================
  // TAB 2: YUMA CONSENSUS v3 & LIQUID ALPHA LAB
  // =========================================================================

  function renderYumaHeatmap() {
    if (!state.yumaResult) return;
    state.heatmapGeom = Charts.drawYumaHeatmap(
      $('canvas-yuma-heatmap'),
      state.yumaResult,
      state.heatmapMode,
      state.heatmapHoverCell
    );
  }

  function updateYumaInspector(cell) {
    const el = $('yuma-cell-inspector');
    const res = state.yumaResult;
    if (!res || !cell) {
      el.innerHTML = 'Hover over a Validator × Miner tile above to inspect raw weight, consensus threshold C<sub>j</sub>, clipping delta, and Liquid Alpha bond share.';
      return;
    }
    const v = res.validators[cell.row];
    const m = res.miners[cell.col];
    const rawW = res.matrices.weights[cell.row][cell.col] * 100;
    const clipW = res.matrices.clipped[cell.row][cell.col] * 100;
    const lossW = res.matrices.clipLoss[cell.row][cell.col] * 100;
    const bond = res.matrices.bonds[cell.row][cell.col] * 100;
    const alphaEff = res.matrices.effectiveAlphas[cell.row][cell.col];
    const cons = m.consensusWeight * 100;

    el.innerHTML =
      `<span class="accent-emerald">${v.name}</span> → <span class="accent-cyan">${m.name}</span> &nbsp;|&nbsp; ` +
      `Raw W: <strong>${rawW.toFixed(1)}%</strong> &nbsp;·&nbsp; ` +
      `Consensus C: <strong>${cons.toFixed(1)}%</strong> &nbsp;·&nbsp; ` +
      `Clipped: <strong>${clipW.toFixed(1)}%</strong> &nbsp;·&nbsp; ` +
      `Loss: <strong class="${lossW > 2 ? 'accent-crimson' : 'accent-emerald'}">${lossW.toFixed(1)}%</strong> &nbsp;·&nbsp; ` +
      `Bond B: <strong class="accent-cyan">${bond.toFixed(1)}%</strong> (α<sub>ij</sub>=${alphaEff.toFixed(2)})`;
  }

  function recomputeYuma() {
    const scenario = Yuma.SCENARIOS[state.yumaScenarioId] || Yuma.SCENARIOS.healthy;
    $('val-yuma-kappa').textContent = state.yumaKappa.toFixed(2);
    $('val-yuma-liquid-alpha').textContent = state.yumaLiquidAlpha.toFixed(2);
    $('val-yuma-bonds-penalty').textContent = state.yumaBondsPenalty.toFixed(2);
    $('yuma-scenario-desc').textContent = scenario.description;

    const res = Yuma.runYumaConsensus({
      validators: scenario.validators,
      miners: scenario.miners,
      weights: scenario.weights,
      prevWeights: scenario.prevWeights,
      kappa: state.yumaKappa,
      liquidAlpha: state.yumaLiquidAlpha,
      bondsPenalty: state.yumaBondsPenalty
    });
    state.yumaResult = res;

    // KPIs
    const vtEl = $('kpi-yuma-vtrust');
    vtEl.textContent = res.summary.avgVTrust.toFixed(3);
    vtEl.className = 'kpi-val mono ' + (res.summary.avgVTrust >= 0.9 ? 'accent-emerald' : res.summary.avgVTrust >= 0.78 ? 'accent-amber' : 'accent-crimson');

    const clEl = $('kpi-yuma-cliploss');
    clEl.textContent = `${res.summary.avgClipLossPct.toFixed(1)}%`;
    clEl.className = 'kpi-val mono ' + (res.summary.avgClipLossPct <= 8 ? 'accent-emerald' : res.summary.avgClipLossPct <= 18 ? 'accent-amber' : 'accent-crimson');

    const cfEl = $('kpi-yuma-cartel');
    cfEl.textContent = `${res.summary.cartelFlagCount} ${res.summary.cartelFlagCount === 1 ? 'pair' : 'pairs'}`;
    cfEl.className = 'kpi-val mono ' + (res.summary.cartelFlagCount === 0 ? 'accent-emerald' : 'accent-crimson');

    $('kpi-yuma-gini').textContent = res.summary.incentiveGini.toFixed(3);

    // Cartel Alert Box
    const alertBox = $('yuma-cartel-alerts');
    if (res.flaggedPairs.length > 0) {
      const items = res.flaggedPairs
        .slice(0, 4)
        .map((p) => `<strong>${p.valA} / ${p.valB}</strong> (cos = ${p.similarity.toFixed(4)})`)
        .join(' &nbsp;·&nbsp; ');
      alertBox.innerHTML =
        `<strong>WEIGHT-COPYING ALERT:</strong> ${res.flaggedPairs.length} validator pairs exceed cos ≥ 0.985 — ${items}. ` +
        `Raise <strong>Liquid Alpha</strong> to penalize lagged bond capture.`;
      alertBox.classList.remove('hidden');
    } else {
      alertBox.classList.add('hidden');
    }

    // Validator Table
    $('tbody-yuma-validators').innerHTML = res.validators
      .map((v) => {
        const effClass = v.yieldEfficiency >= 1.03
          ? 'accent-emerald'
          : v.yieldEfficiency <= 0.90
            ? 'accent-crimson'
            : '';
        const pillClass = v.status === 'HEALTHY'
          ? 'pill-pass'
          : v.status === 'COPY-RISK'
            ? 'pill-warn'
            : 'pill-fail';
        return `
          <tr>
            <td><strong>${v.name}</strong> <span class="muted-sm">(${v.role})</span></td>
            <td class="num">${v.stakeSharePct.toFixed(1)}%</td>
            <td class="num ${v.vTrust < 0.8 ? 'accent-crimson' : 'accent-emerald'}">${v.vTrust.toFixed(3)}</td>
            <td class="num ${v.clipLossPct > 15 ? 'accent-crimson' : ''}">${v.clipLossPct.toFixed(1)}%</td>
            <td class="num"><strong>${v.dividendPct.toFixed(2)}%</strong></td>
            <td class="num ${effClass}"><strong>${v.yieldEfficiency.toFixed(2)}×</strong></td>
            <td><span class="status-pill ${pillClass}">${v.status}</span></td>
          </tr>
        `;
      })
      .join('');

    // Miner Table
    $('tbody-yuma-miners').innerHTML = res.miners
      .map((m) => `
        <tr>
          <td><strong>${m.name}</strong> <span class="muted-sm">${m.specialty}</span></td>
          <td class="num">${(m.consensusWeight * 100).toFixed(1)}%</td>
          <td class="num accent-emerald"><strong>${m.incentivePct.toFixed(2)}%</strong></td>
          <td class="mono">${m.topBondHolder} <span class="muted-sm">(${m.topBondPct.toFixed(1)}%)</span></td>
        </tr>
      `)
      .join('');

    renderYumaHeatmap();
    updateYumaInspector(state.heatmapHoverCell);
  }

  function applyYumaScenario(scenarioId) {
    const sc = Yuma.SCENARIOS[scenarioId];
    if (!sc) return;
    state.yumaScenarioId = scenarioId;
    state.yumaKappa = sc.kappa;
    state.yumaLiquidAlpha = sc.liquidAlpha;
    state.yumaBondsPenalty = sc.bondsPenalty;

    $('yuma-kappa').value = sc.kappa;
    $('yuma-liquid-alpha').value = sc.liquidAlpha;
    $('yuma-bonds-penalty').value = sc.bondsPenalty;

    document.querySelectorAll('[data-yuma-preset]').forEach((b) => {
      b.classList.toggle('active', b.dataset.yumaPreset === scenarioId);
    });
    recomputeYuma();
  }

  // =========================================================================
  // TAB 3: PRE-FLIGHT SET_WEIGHTS AUDITOR
  // =========================================================================

  function loadAuditPreset(presetId) {
    const preset = Yuma.AUDIT_PRESETS[presetId];
    if (!preset) return;
    state.auditPresetId = presetId;
    document.querySelectorAll('[data-audit-preset]').forEach((b) => {
      b.classList.toggle('active', b.dataset.auditPreset === presetId);
    });
    $('audit-json-input').value = JSON.stringify(preset.payload, null, 2);
    $('audit-json-error').classList.add('hidden');
    runAuditFromEditor();
  }

  function runAuditFromEditor() {
    const errEl = $('audit-json-error');
    let parsed;
    try {
      parsed = JSON.parse($('audit-json-input').value);
      errEl.classList.add('hidden');
    } catch (e) {
      errEl.textContent = `JSON Parse Error: ${e.message}`;
      errEl.classList.remove('hidden');
      return;
    }

    const res = Yuma.auditSetWeights(parsed);
    state.auditResult = res;

    Charts.drawHealthGauge($('canvas-health-gauge'), res.score, res.grade, res.verdict);

    $('audit-netuid-chip').textContent = `SN-${res.netuid}`;
    $('audit-pass-count').textContent = String(res.passCount);
    $('audit-warn-count').textContent = String(res.warnCount);
    $('audit-fail-count').textContent = String(res.failCount);

    $('audit-m-clip').textContent = `${res.metrics.clipLossPct.toFixed(1)}%`;
    $('audit-m-cos').textContent = res.metrics.maxCosine.toFixed(4);
    $('audit-m-gini').textContent = `${res.metrics.gini.toFixed(2)} · ${res.metrics.effectiveMiners.toFixed(1)}`;
    $('audit-m-blk').textContent = `${res.metrics.blocksElapsed} blk`;

    $('audit-checks-grid').innerHTML = res.checks
      .map((c) => {
        const pillCls = c.status === 'PASS' ? 'pill-pass' : c.status === 'WARN' ? 'pill-warn' : 'pill-fail';
        return `
          <div class="check-card status-${c.status}">
            <div class="check-top">
              <div class="check-title">${c.title}</div>
              <span class="status-pill ${pillCls}">${c.status} · ${c.points}/${c.maxPoints}</span>
            </div>
            <div class="check-meta">
              <span>${c.id}</span>
              <span>·</span>
              <strong>${c.metric}</strong>
            </div>
            <div class="check-detail">${c.detail}</div>
          </div>
        `;
      })
      .join('');

    $('audit-cli-cmd').textContent = res.cliCommand;
  }

  // =========================================================================
  // TAB 4: SUBNET PYTEST HARNESS GENERATOR & LIVE RPC CONSOLE
  // =========================================================================

  function generatePytestScaffold() {
    const netuid = Math.max(1, Math.min(128, parseInt($('scaf-netuid').value, 10) || 42));
    const name = ($('scaf-name').value || `SN-${netuid} Subnet`).replace(/"/g, "'");
    const tempo = Math.max(36, parseInt($('scaf-tempo').value, 10) || 360);
    const kappa = Math.max(0.1, Math.min(0.9, parseFloat($('scaf-kappa').value) || 0.50));
    const minWeights = Math.max(1, parseInt($('scaf-min-weights').value, 10) || 4);
    const maxWeight = Math.max(0.1, Math.min(1.0, parseFloat($('scaf-max-weight').value) || 0.40));
    const rootCap = Math.max(0, Math.min(0.9, parseFloat($('scaf-root-cap').value) || 0.20));
    const maxSlip = Math.max(0.5, parseFloat($('scaf-slippage-max').value) || 5.0);

    const incDtao = $('scaf-chk-dtao').checked;
    const incYuma = $('scaf-chk-yuma').checked;
    const incAudit = $('scaf-chk-audit').checked;
    const incBuyback = $('scaf-chk-buyback').checked;

    const filename = `test_subnet_sn${netuid}.py`;
    $('scaf-filename').textContent = filename;
    $('scaf-cli-cmd').textContent =
      `python taopulse.py scaffold --netuid ${netuid} --out ./subnet_tests_sn${netuid} --network ${state.network}`;

    const lines = [
      `"""`,
      `TaoPulse Generated Bittensor Subnet Regression Harness`,
      `Subnet: ${name} (netuid=${netuid})`,
      `Hyperparameters: tempo=${tempo}, kappa=${kappa.toFixed(2)}, min_allowed_weights=${minWeights}, max_weight_limit=${maxWeight.toFixed(2)}, root_prop_cap=${rootCap.toFixed(2)}`,
      `Run: pytest ${filename} -v`,
      `"""`,
      `import math`,
      `import pytest`,
      ``,
      `NETUID = ${netuid}`,
      `TEMPO = ${tempo}`,
      `KAPPA = ${kappa.toFixed(2)}`,
      `MIN_ALLOWED_WEIGHTS = ${minWeights}`,
      `MAX_WEIGHT_LIMIT = ${maxWeight.toFixed(2)}`,
      `ROOT_PROP_CAP = ${rootCap.toFixed(2)}`,
      `MAX_ALLOWED_SLIPPAGE_PCT = ${maxSlip.toFixed(1)}`,
      `SWAP_FEE_RATE = 0.0005  # 5 bps subtensor AMM fee`,
      ``
    ];

    if (incDtao || incBuyback) {
      lines.push(
        `def dtao_stake(r_tao: float, r_alpha: float, tao_in: float, fee: float = SWAP_FEE_RATE):`,
        `    p0 = r_tao / r_alpha`,
        `    k = r_tao * r_alpha`,
        `    eff_in = tao_in * (1.0 - fee)`,
        `    new_alpha = k / (r_tao + eff_in)`,
        `    alpha_out = r_alpha - new_alpha`,
        `    exec_price = tao_in / alpha_out`,
        `    slippage_pct = ((exec_price - p0) / p0) * 100.0`,
        `    return alpha_out, r_tao + tao_in, new_alpha, slippage_pct`,
        ``
      );
    }

    if (incDtao) {
      lines.push(
        `def test_sn${netuid}_dtao_amm_invariant_and_slippage():`,
        `    """Verify CPMM k-invariant non-decrease and institutional clip slippage bound."""`,
        `    r_tao, r_alpha = 2500.0, 10000.0`,
        `    k_before = r_tao * r_alpha`,
        `    alpha_out, new_tao, new_alpha, slip_pct = dtao_stake(r_tao, r_alpha, tao_in=50.0)`,
        `    assert alpha_out > 0.0`,
        `    assert new_tao * new_alpha >= k_before - 1e-6`,
        `    assert slip_pct <= MAX_ALLOWED_SLIPPAGE_PCT, f"Slippage {slip_pct:.2f}% > {MAX_ALLOWED_SLIPPAGE_PCT}%"`,
        ``
      );
    }

    if (incBuyback) {
      lines.push(
        `def test_sn${netuid}_root_proportion_cap_buyback_uplift():`,
        `    """Verify excess Root share above ROOT_PROP_CAP routes into price-accretive Alpha buybacks."""`,
        `    r_tao, r_alpha = 1200.0, 4000.0`,
        `    base_tao, base_alpha = r_tao, r_alpha`,
        `    emission_tao = 24.0`,
        `    natural_root_share = max(ROOT_PROP_CAP + 0.18, 0.45)`,
        `    for _ in range(12):`,
        `        # Price-neutral emission injection`,
        `        p_act = r_tao / r_alpha`,
        `        r_tao += emission_tao`,
        `        r_alpha += min(emission_tao / p_act, 360.0)`,
        `        p_base = base_tao / base_alpha`,
        `        base_tao += emission_tao`,
        `        base_alpha += min(emission_tao / p_base, 360.0)`,
        `        # Automatic Root Cap AMM buyback`,
        `        excess = max(0.0, natural_root_share - ROOT_PROP_CAP)`,
        `        if excess > 0:`,
        `            _, r_tao, r_alpha, _ = dtao_stake(r_tao, r_alpha, emission_tao * excess)`,
        `    assert (r_tao / r_alpha) > (base_tao / base_alpha)`,
        ``
      );
    }

    if (incYuma) {
      lines.push(
        `def weighted_kappa_median(stakes, weights, kappa=KAPPA):`,
        `    total_s = sum(stakes)`,
        `    pairs = sorted(((w, s / total_s) for s, w in zip(stakes, weights)), reverse=True)`,
        `    cum = 0.0`,
        `    for w, s in pairs:`,
        `        cum += s`,
        `        if cum >= kappa - 1e-12:`,
        `            return w`,
        `    return pairs[-1][0]`,
        ``,
        `def test_sn${netuid}_yuma_v3_outlier_clipping():`,
        `    """Confirm outlier validator gets clipped by κ-consensus while honest validators retain high VTrust."""`,
        `    stakes = [30000.0, 26000.0, 24000.0, 20000.0]`,
        `    # 3 consensus validators vs 1 outlier assigning 0.85 to miner 3`,
        `    W = [`,
        `        [0.40, 0.30, 0.25, 0.05],`,
        `        [0.38, 0.32, 0.25, 0.05],`,
        `        [0.39, 0.31, 0.24, 0.06],`,
        `        [0.05, 0.05, 0.05, 0.85],`,
        `    ]`,
        `    consensus = [weighted_kappa_median(stakes, [row[j] for row in W]) for j in range(4)]`,
        `    vtrust = [sum(min(W[i][j], consensus[j]) for j in range(4)) for i in range(4)]`,
        `    assert vtrust[0] >= 0.95`,
        `    assert vtrust[3] < 0.30, f"Outlier VTrust should collapse, got {vtrust[3]:.3f}"`,
        ``
      );
    }

    if (incAudit) {
      lines.push(
        `def test_sn${netuid}_preflight_set_weights_constraints():`,
        `    """Guard validator set_weights against NotEnoughWeights, MaxWeightExceeded & rate-limit reverts."""`,
        `    proposed = {10: 0.26, 11: 0.24, 12: 0.20, 13: 0.16, 14: 0.14}`,
        `    total = sum(proposed.values())`,
        `    norm = {uid: w / total for uid, w in proposed.items() if w > 0}`,
        `    assert math.isclose(sum(norm.values()), 1.0, rel_tol=1e-6)`,
        `    assert len(norm) >= MIN_ALLOWED_WEIGHTS`,
        `    assert max(norm.values()) <= MAX_WEIGHT_LIMIT + 1e-9`,
        `    blocks_since_last_set = int(TEMPO * 0.65)`,
        `    assert 100 <= blocks_since_last_set <= TEMPO * 2`,
        ``
      );
    }

    const code = lines.join('\n');
    $('scaf-code-preview').textContent = code;
    return { filename, code };
  }

  async function runRpcConsole() {
    const method = ($('rpc-method-input').value || 'chain_getHeader').trim();
    const rawParams = ($('rpc-params-input').value || '[]').trim();
    let params = [];
    try {
      params = rawParams ? JSON.parse(rawParams) : [];
      if (!Array.isArray(params)) throw new Error('Params must be a JSON array');
    } catch (e) {
      $('rpc-decoded-summary').textContent = `Params JSON Error: ${e.message}`;
      return;
    }

    const pill = $('rpc-source-pill');
    pill.textContent = 'CALLING…';
    $('btn-exec-rpc').disabled = true;

    const res = await Subtensor.executeRpc(state.network, method, params, 5500);
    state.rpcLastResponse = res;
    $('btn-exec-rpc').disabled = false;

    pill.textContent = res.isLive ? `${res.transport} LIVE · ${res.latencyMs}ms` : 'VERIFIED SNAPSHOT';
    pill.className = 'chip mono ' + (res.isLive ? 'accent-emerald' : 'accent-amber');

    // Friendly decoded one-liner
    const resultObj = res.payload && res.payload.result;
    let decoded = `${method} → ${res.provenance}`;
    if (method === 'chain_getHeader' && resultObj && resultObj.number) {
      decoded = `Block #${fmtInt(parseInt(resultObj.number, 16))} (${resultObj.number}) · ${res.provenance}` +
        (res.latencyMs !== null ? ` · ${res.latencyMs} ms` : '');
    } else if (method === 'state_getRuntimeVersion' && resultObj && resultObj.specName) {
      decoded = `Runtime ${resultObj.specName} v${resultObj.specVersion} (tx v${resultObj.transactionVersion}) · ${res.provenance}`;
    } else if (method === 'system_health' && resultObj && typeof resultObj.peers === 'number') {
      decoded = `Peers: ${resultObj.peers} · Syncing: ${resultObj.isSyncing} · ${res.provenance}`;
    } else if (typeof resultObj === 'string') {
      decoded = `${resultObj} · ${res.provenance}`;
    }

    $('rpc-decoded-summary').textContent = decoded;
    $('rpc-response-output').textContent = JSON.stringify(res.payload, null, 2);
  }

  // =========================================================================
  // EVENT WIRING & INITIALIZATION
  // =========================================================================

  function bindEvents() {
    // Top Network Toggle
    document.querySelectorAll('[data-network]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const net = btn.dataset.network;
        if (net === state.network) return;
        state.network = net;
        document.querySelectorAll('[data-network]').forEach((b) => {
          b.classList.toggle('active', b.dataset.network === net);
        });
        refreshTelemetry(true);
        generatePytestScaffold();
        if (state.activeTab === 'tab-scaffold') runRpcConsole();
      });
    });

    $('btn-refresh-rpc').addEventListener('click', () => refreshTelemetry(true));

    // Tab Navigation + 1-4 Keyboard Shortcuts
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    window.addEventListener('keydown', (e) => {
      if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === '1') switchTab('tab-dtao');
      else if (e.key === '2') switchTab('tab-yuma');
      else if (e.key === '3') switchTab('tab-audit');
      else if (e.key === '4') switchTab('tab-scaffold');
    });

    // Tab 1: dTAO Presets & Controls
    document.querySelectorAll('[data-dtao-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        applyDtaoPreset(btn.dataset.dtaoPreset);
        showToast(`Loaded preset: ${btn.textContent}`);
      });
    });

    const clearDtaoPresetHighlight = () => {
      document.querySelectorAll('[data-dtao-preset]').forEach((b) => b.classList.remove('active'));
      state.dtao.description = 'Custom dTAO constant-product AMM & Root Proportion Cap configuration.';
      $('dtao-preset-desc').textContent = state.dtao.description;
    };

    const bindSlider = (id, handler) => {
      $(id).addEventListener('input', (e) => {
        clearDtaoPresetHighlight();
        handler(Number(e.target.value));
        recomputeDtao();
      });
    };

    bindSlider('dtao-tao', (v) => { state.dtao.subnetTao = v; });
    bindSlider('dtao-alpha', (v) => { state.dtao.subnetAlphaIn = v; });
    bindSlider('dtao-trade', (v) => { state.dtao.tradeSizeTao = v; });
    bindSlider('dtao-root-cap', (v) => { state.dtao.rootPropCap = v / 100; });
    bindSlider('dtao-root-share', (v) => { state.dtao.rootNaturalShare = v / 100; });
    bindSlider('dtao-emission', (v) => { state.dtao.emissionTaoPerTempo = v; });
    bindSlider('dtao-tempos', (v) => { state.dtao.tempos = v; });
    bindSlider('dtao-whale-tao', (v) => {
      state.dtao.whaleShockTao = v;
      if (v > 0 && !state.dtao.whaleShockTempo) {
        state.dtao.whaleShockTempo = 8;
        $('dtao-whale-tempo').value = 8;
      }
    });
    bindSlider('dtao-whale-tempo', (v) => { state.dtao.whaleShockTempo = v; });

    document.querySelectorAll('[data-dir]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.dtao.tradeDirection = btn.dataset.dir;
        $('btn-dir-stake').classList.toggle('active', state.dtao.tradeDirection === 'stake');
        $('btn-dir-unstake').classList.toggle('active', state.dtao.tradeDirection === 'unstake');
        recomputeDtao();
      });
    });

    // Interactive Canvas Hover: Slippage Curve
    const slipCanvas = $('canvas-slippage');
    slipCanvas.addEventListener('mousemove', (e) => {
      const rect = slipCanvas.getBoundingClientRect();
      state.slippageHoverX = e.clientX - rect.left;
      Charts.drawSlippageCurve(slipCanvas, state.dtaoLastCurve, state.slippageHoverX);
    });
    slipCanvas.addEventListener('mouseleave', () => {
      state.slippageHoverX = null;
      Charts.drawSlippageCurve(slipCanvas, state.dtaoLastCurve, null);
    });

    // Interactive Canvas Hover: Multi-Tempo Trajectory
    const tempoCanvas = $('canvas-tempo');
    tempoCanvas.addEventListener('mousemove', (e) => {
      const rect = tempoCanvas.getBoundingClientRect();
      state.tempoHoverX = e.clientX - rect.left;
      Charts.drawTempoTrajectory(tempoCanvas, state.dtaoLastSim, state.tempoHoverX);
    });
    tempoCanvas.addEventListener('mouseleave', () => {
      state.tempoHoverX = null;
      Charts.drawTempoTrajectory(tempoCanvas, state.dtaoLastSim, null);
    });

    $('btn-copy-dtao-cli').addEventListener('click', () => {
      copyText($('dtao-cli-cmd').textContent, 'dTAO CLI command');
    });
    $('btn-copy-dtao-json').addEventListener('click', () => {
      const snapshot = {
        params: state.dtao,
        currentTrade: state.dtaoLastCurve.currentTrade,
        summary: state.dtaoLastSim.summary
      };
      copyText(JSON.stringify(snapshot, null, 2), 'dTAO telemetry JSON');
    });

    // Tab 2: Yuma Scenarios, Sliders & Heatmap Hover
    document.querySelectorAll('[data-yuma-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        applyYumaScenario(btn.dataset.yumaPreset);
        showToast(`Loaded Yuma scenario: ${btn.textContent}`);
      });
    });

    $('yuma-kappa').addEventListener('input', (e) => {
      state.yumaKappa = Number(e.target.value);
      recomputeYuma();
    });
    $('yuma-liquid-alpha').addEventListener('input', (e) => {
      state.yumaLiquidAlpha = Number(e.target.value);
      recomputeYuma();
    });
    $('yuma-bonds-penalty').addEventListener('input', (e) => {
      state.yumaBondsPenalty = Number(e.target.value);
      recomputeYuma();
    });

    document.querySelectorAll('[data-hm-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.heatmapMode = btn.dataset.hmMode;
        document.querySelectorAll('[data-hm-mode]').forEach((b) => {
          b.classList.toggle('active', b.dataset.hmMode === state.heatmapMode);
        });
        renderYumaHeatmap();
      });
    });

    const hmCanvas = $('canvas-yuma-heatmap');
    hmCanvas.addEventListener('mousemove', (e) => {
      const g = state.heatmapGeom;
      if (!g) return;
      const rect = hmCanvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const col = Math.floor((x - g.pad.left) / g.cellW);
      const row = Math.floor((y - g.pad.top) / g.cellH);
      if (row >= 0 && row < g.rows && col >= 0 && col < g.cols) {
        if (!state.heatmapHoverCell || state.heatmapHoverCell.row !== row || state.heatmapHoverCell.col !== col) {
          state.heatmapHoverCell = { row, col };
          renderYumaHeatmap();
          updateYumaInspector(state.heatmapHoverCell);
        }
      } else if (state.heatmapHoverCell) {
        state.heatmapHoverCell = null;
        renderYumaHeatmap();
        updateYumaInspector(null);
      }
    });
    hmCanvas.addEventListener('mouseleave', () => {
      state.heatmapHoverCell = null;
      renderYumaHeatmap();
      updateYumaInspector(null);
    });

    // Tab 3: Pre-Flight Auditor
    document.querySelectorAll('[data-audit-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        loadAuditPreset(btn.dataset.auditPreset);
        showToast(`Loaded audit payload: ${btn.textContent}`);
      });
    });

    $('btn-run-audit').addEventListener('click', () => {
      runAuditFromEditor();
      if (state.auditResult) {
        showToast(`Audit complete: ${state.auditResult.score}/100 (${state.auditResult.verdict})`);
      }
    });

    $('btn-format-audit-json').addEventListener('click', () => {
      try {
        const obj = JSON.parse($('audit-json-input').value);
        $('audit-json-input').value = JSON.stringify(obj, null, 2);
        $('audit-json-error').classList.add('hidden');
        showToast('Formatted payload JSON');
      } catch (e) {
        $('audit-json-error').textContent = `JSON Parse Error: ${e.message}`;
        $('audit-json-error').classList.remove('hidden');
      }
    });

    $('btn-sync-live-block').addEventListener('click', () => {
      if (!state.telemetry) return;
      try {
        const obj = JSON.parse($('audit-json-input').value);
        const liveBlk = state.telemetry.blockNumber;
        const prevDelta = Math.max(120, Math.min(300, (obj.current_block || liveBlk) - (obj.last_set_block || liveBlk - 220)));
        obj.current_block = liveBlk;
        if (!obj.last_set_block || obj.last_set_block > liveBlk) {
          obj.last_set_block = liveBlk - prevDelta;
        }
        $('audit-json-input').value = JSON.stringify(obj, null, 2);
        runAuditFromEditor();
        showToast(`Synced current_block to #${fmtInt(liveBlk)}`);
      } catch (e) {
        $('audit-json-error').textContent = `Cannot sync block — fix JSON first: ${e.message}`;
        $('audit-json-error').classList.remove('hidden');
      }
    });

    $('btn-copy-audit-cli').addEventListener('click', () => {
      copyText($('audit-cli-cmd').textContent, 'taopulse.py audit CLI');
    });

    $('btn-download-audit-json').addEventListener('click', () => {
      const netuid = state.auditResult ? state.auditResult.netuid : 42;
      downloadFile(`weights_sn${netuid}.json`, $('audit-json-input').value, 'application/json');
    });

    // Tab 4: Scaffold Generator & RPC Console
    [
      'scaf-netuid', 'scaf-name', 'scaf-tempo', 'scaf-kappa',
      'scaf-min-weights', 'scaf-max-weight', 'scaf-root-cap', 'scaf-slippage-max',
      'scaf-chk-dtao', 'scaf-chk-yuma', 'scaf-chk-audit', 'scaf-chk-buyback'
    ].forEach((id) => {
      $(id).addEventListener('input', generatePytestScaffold);
      $(id).addEventListener('change', generatePytestScaffold);
    });

    $('btn-copy-scaffold').addEventListener('click', () => {
      const { code, filename } = generatePytestScaffold();
      copyText(code, filename);
    });
    $('btn-download-scaffold').addEventListener('click', () => {
      const { code, filename } = generatePytestScaffold();
      downloadFile(filename, code, 'text/x-python');
    });
    $('btn-copy-scaf-cli').addEventListener('click', () => {
      copyText($('scaf-cli-cmd').textContent, 'scaffold CLI command');
    });

    document.querySelectorAll('[data-rpc-method]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const m = btn.dataset.rpcMethod;
        $('rpc-method-input').value = m;
        $('rpc-params-input').value = '[]';
        document.querySelectorAll('[data-rpc-method]').forEach((b) => {
          b.classList.toggle('active', b.dataset.rpcMethod === m);
        });
        runRpcConsole();
      });
    });

    $('btn-exec-rpc').addEventListener('click', runRpcConsole);
    $('btn-copy-rpc-resp').addEventListener('click', () => {
      copyText($('rpc-response-output').textContent, 'RPC JSON response');
    });
    $('btn-copy-rpc-curl').addEventListener('click', () => {
      const method = ($('rpc-method-input').value || 'chain_getHeader').trim();
      let params = [];
      try { params = JSON.parse($('rpc-params-input').value || '[]'); } catch (_) {}
      copyText(Subtensor.buildCurlExample(state.network, method, params), 'Subtensor cURL command');
    });

    // Debounced window resize redraw for retina canvases
    let resizeTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (state.activeTab === 'tab-dtao') renderDtaoCharts();
        if (state.activeTab === 'tab-yuma') renderYumaHeatmap();
        if (state.activeTab === 'tab-audit' && state.auditResult) {
          Charts.drawHealthGauge(
            $('canvas-health-gauge'),
            state.auditResult.score,
            state.auditResult.grade,
            state.auditResult.verdict
          );
        }
      }, 80);
    });
  }

  function init() {
    bindEvents();
    applyDtaoPreset('young_sn42');
    applyYumaScenario('healthy');
    loadAuditPreset('healthy_prod');
    generatePytestScaffold();

    // Immediately show verified Finney snapshot while live RPC query races in
    const initSnap = Subtensor.getNetwork('finney').verifiedSnapshot;
    renderTelemetry({
      network: 'finney',
      networkLabel: 'Finney Mainnet',
      endpoint: Subtensor.getNetwork('finney').wsUrl,
      isLive: false,
      provenance: 'VERIFIED SNAPSHOT',
      transport: 'SNAPSHOT',
      latencyMs: null,
      blockNumber: initSnap.blockNumber,
      specName: initSnap.specName,
      specVersion: initSnap.specVersion,
      peers: initSnap.peers
    });

    // Kick off live browser Subtensor WSS/HTTPS connection + initial RPC console call
    refreshTelemetry(false);
    runRpcConsole();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
