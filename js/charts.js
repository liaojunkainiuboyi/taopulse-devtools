/**
 * TaoPulse — Custom High-DPI HTML5 Canvas Visualizers.
 * Zero CDN dependencies; crisp retina rendering tuned for 1920x1080 dark terminal UI.
 *
 * Includes:
 * 1. drawSlippageCurve   — dTAO AMM Stake/Unstake Slippage & Depth Curve
 * 2. drawTempoTrajectory — Multi-Tempo Alpha Price Line + Automatic Buyback Bar Chart
 * 3. drawYumaHeatmap     — Validator × Miner Interactive Weights / Bonds / Clipping Heatmap
 * 4. drawHealthGauge     — 0–100 Pre-Flight Validator Audit Semicircular Arc Gauge
 */
(function (root) {
  'use strict';

  const COLORS = {
    bg: '#0A0F1A',
    grid: 'rgba(148, 163, 184, 0.11)',
    gridStrong: 'rgba(148, 163, 184, 0.22)',
    axisText: '#8B9BB4',
    ice: '#E2E8F0',
    emerald: '#10F5A0',
    emeraldSoft: 'rgba(16, 245, 160, 0.16)',
    cyan: '#38BDF8',
    cyanSoft: 'rgba(56, 189, 248, 0.18)',
    amber: '#F59E0B',
    amberSoft: 'rgba(245, 158, 11, 0.22)',
    crimson: '#F43F5E',
    crimsonSoft: 'rgba(244, 63, 94, 0.18)',
    slateLine: '#64748B',
    tooltipBg: 'rgba(6, 10, 18, 0.95)',
    tooltipBorder: 'rgba(16, 245, 160, 0.45)'
  };

  const FONT_MONO = '11px "JetBrains Mono", "Cascadia Code", Consolas, monospace';
  const FONT_MONO_BOLD = '600 11px "JetBrains Mono", "Cascadia Code", Consolas, monospace';
  const FONT_UI = '600 11px "Inter", "Segoe UI", system-ui, sans-serif';

  function setupCanvas(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(260, Math.floor(rect.width || canvas.width || 600));
    const height = Math.max(180, Math.floor(rect.height || canvas.height || 300));
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, width, height };
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function formatCompact(val) {
    if (Math.abs(val) >= 1e6) return (val / 1e6).toFixed(2) + 'M';
    if (Math.abs(val) >= 1e4) return (val / 1e3).toFixed(1) + 'k';
    if (Math.abs(val) >= 100) return val.toFixed(0);
    if (Math.abs(val) >= 10) return val.toFixed(1);
    return val.toFixed(2);
  }

  /**
   * 1. AMM Slippage & Price Impact Curve
   */
  function drawSlippageCurve(canvas, curveData, hoverX) {
    const { ctx, width, height } = setupCanvas(canvas);
    ctx.clearRect(0, 0, width, height);

    const pad = { top: 28, right: 24, bottom: 40, left: 56 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    const pts = curveData.points || [];
    if (!pts.length) return null;

    const maxX = Math.max(1, curveData.maxSizeTao);
    const maxSlip = Math.max(
      10,
      ...pts.map((p) => Math.max(p.stakeSlippagePct, p.unstakeSlippagePct))
    );
    const yMax = Math.ceil(maxSlip / 5) * 5;

    const xToPx = (x) => pad.left + (x / maxX) * plotW;
    const yToPx = (y) => pad.top + plotH - (Math.min(y, yMax) / yMax) * plotH;

    // Horizontal grid & Y labels
    ctx.font = FONT_MONO;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const yTicks = 5;
    for (let i = 0; i <= yTicks; i++) {
      const val = (yMax * i) / yTicks;
      const py = yToPx(val);
      ctx.strokeStyle = i === 0 ? COLORS.gridStrong : COLORS.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad.left, py);
      ctx.lineTo(width - pad.right, py);
      ctx.stroke();

      ctx.fillStyle = COLORS.axisText;
      ctx.fillText(val.toFixed(0) + '%', pad.left - 8, py);
    }

    // Vertical grid & X labels
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const xTicks = 5;
    for (let i = 0; i <= xTicks; i++) {
      const val = (maxX * i) / xTicks;
      const px = xToPx(val);
      ctx.strokeStyle = COLORS.grid;
      ctx.beginPath();
      ctx.moveTo(px, pad.top);
      ctx.lineTo(px, pad.top + plotH);
      ctx.stroke();

      ctx.fillStyle = COLORS.axisText;
      ctx.fillText(formatCompact(val) + ' τ', px, pad.top + plotH + 8);
    }

    // Threshold guides: 2% Healthy & 5% Warning
    [
      { pct: 2, label: '2% Healthy Depth', color: 'rgba(16, 245, 160, 0.45)' },
      { pct: 5, label: '5% Caution', color: 'rgba(245, 158, 11, 0.50)' }
    ].forEach((guide) => {
      if (guide.pct < yMax) {
        const py = yToPx(guide.pct);
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = guide.color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(pad.left, py);
        ctx.lineTo(width - pad.right, py);
        ctx.stroke();
        ctx.restore();

        ctx.font = '10px "JetBrains Mono", Consolas, monospace';
        ctx.fillStyle = guide.color;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillText(guide.label, width - pad.right - 4, py - 3);
      }
    });

    const isUnstake = curveData.direction === 'unstake';

    // Helper to stroke & fill a slippage curve
    const renderSeries = (key, color, isPrimary) => {
      if (isPrimary) {
        const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
        grad.addColorStop(0, color === COLORS.emerald ? 'rgba(16, 245, 160, 0.24)' : 'rgba(244, 63, 94, 0.24)');
        grad.addColorStop(1, 'rgba(6, 8, 13, 0.0)');
        ctx.beginPath();
        ctx.moveTo(xToPx(pts[0].tradeSizeTao), yToPx(0));
        pts.forEach((p) => ctx.lineTo(xToPx(p.tradeSizeTao), yToPx(p[key])));
        ctx.lineTo(xToPx(pts[pts.length - 1].tradeSizeTao), yToPx(0));
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
      }

      ctx.save();
      if (!isPrimary) ctx.setLineDash([5, 4]);
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const px = xToPx(p.tradeSizeTao);
        const py = yToPx(p[key]);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.strokeStyle = isPrimary ? color : 'rgba(148, 163, 184, 0.55)';
      ctx.lineWidth = isPrimary ? 2.5 : 1.5;
      ctx.stroke();
      ctx.restore();
    };

    renderSeries('stakeSlippagePct', COLORS.emerald, !isUnstake);
    renderSeries('unstakeSlippagePct', COLORS.crimson, isUnstake);

    // Highlight selected trade marker
    const cur = curveData.currentTrade;
    const selX = xToPx(curveData.selectedSizeTao);
    const selY = yToPx(cur.slippagePct);
    const activeColor = isUnstake ? COLORS.crimson : COLORS.emerald;

    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = activeColor;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(selX, pad.top);
    ctx.lineTo(selX, pad.top + plotH);
    ctx.stroke();
    ctx.restore();

    // Glowing point
    ctx.beginPath();
    ctx.arc(selX, selY, 8, 0, Math.PI * 2);
    ctx.fillStyle = isUnstake ? COLORS.crimsonSoft : COLORS.emeraldSoft;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(selX, selY, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = activeColor;
    ctx.fill();
    ctx.strokeStyle = '#06080D';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Top Legend
    ctx.font = FONT_UI;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const legY = 12;
    ctx.fillStyle = !isUnstake ? COLORS.emerald : COLORS.axisText;
    ctx.fillRect(pad.left, legY - 2, 12, 3);
    ctx.fillStyle = !isUnstake ? COLORS.ice : COLORS.axisText;
    ctx.fillText('Stake (τ → α)', pad.left + 16, legY);

    ctx.fillStyle = isUnstake ? COLORS.crimson : COLORS.axisText;
    ctx.fillRect(pad.left + 114, legY - 2, 12, 3);
    ctx.fillStyle = isUnstake ? COLORS.ice : COLORS.axisText;
    ctx.fillText('Unstake (α → τ)', pad.left + 130, legY);

    // Interactive hover tooltip
    if (typeof hoverX === 'number' && hoverX >= pad.left && hoverX <= width - pad.right) {
      const ratio = (hoverX - pad.left) / plotW;
      const idx = Math.min(pts.length - 1, Math.max(0, Math.round(ratio * (pts.length - 1))));
      const pt = pts[idx];
      const hx = xToPx(pt.tradeSizeTao);
      const hy = yToPx(isUnstake ? pt.unstakeSlippagePct : pt.stakeSlippagePct);

      ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, pad.top);
      ctx.lineTo(hx, pad.top + plotH);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(hx, hy, 4, 0, Math.PI * 2);
      ctx.fillStyle = COLORS.ice;
      ctx.fill();

      const lines = [
        `Size: ${pt.tradeSizeTao.toFixed(1)} τ eq.`,
        `Stake Slip:   ${pt.stakeSlippagePct.toFixed(2)}%`,
        `Unstake Slip: ${pt.unstakeSlippagePct.toFixed(2)}%`,
        `Exec Price:   ${(isUnstake ? pt.unstakeExecPrice : pt.stakeExecPrice).toFixed(4)} τ/α`
      ];
      const boxW = 166;
      const boxH = 74;
      const bx = hx + 14 + boxW > width - 8 ? hx - boxW - 14 : hx + 14;
      const by = Math.max(pad.top + 4, Math.min(hy - boxH / 2, pad.top + plotH - boxH - 4));

      drawRoundedRect(ctx, bx, by, boxW, boxH, 6);
      ctx.fillStyle = COLORS.tooltipBg;
      ctx.fill();
      ctx.strokeStyle = COLORS.tooltipBorder;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = FONT_MONO;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      lines.forEach((ln, li) => {
        ctx.fillStyle = li === 0 ? COLORS.emerald : COLORS.ice;
        ctx.fillText(ln, bx + 10, by + 9 + li * 15);
      });
    }

    // X-Axis Caption
    ctx.font = '10px "Inter", "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = COLORS.axisText;
    ctx.textAlign = 'center';
    ctx.fillText('Trade Size (TAO Equivalent)', pad.left + plotW / 2, height - 10);

    return { pad, plotW, plotH };
  }

  /**
   * 2. Multi-Tempo Alpha Price Line + Automatic Buyback Bar Chart
   */
  function drawTempoTrajectory(canvas, simResult, hoverX) {
    const { ctx, width, height } = setupCanvas(canvas);
    ctx.clearRect(0, 0, width, height);

    const series = simResult.series || [];
    if (series.length < 2) return null;

    const pad = { top: 28, right: 54, bottom: 40, left: 60 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    const prices = series.flatMap((s) => [s.price, s.baselinePrice]);
    const rawMinP = Math.min(...prices);
    const rawMaxP = Math.max(...prices);
    const spanP = Math.max(rawMaxP - rawMinP, rawMaxP * 0.12, 0.01);
    const minP = Math.max(0, rawMinP - spanP * 0.15);
    const maxP = rawMaxP + spanP * 0.15;

    const maxBuyback = Math.max(1, ...series.map((s) => s.buybackTao));
    const maxTempo = series[series.length - 1].tempo;

    const xToPx = (t) => pad.left + (t / maxTempo) * plotW;
    const yPriceToPx = (p) => pad.top + plotH - ((p - minP) / Math.max(1e-9, maxP - minP)) * plotH;
    const yBarHeight = (bb) => (bb / (maxBuyback * 2.2)) * plotH;

    // Horizontal grid & Left Y-Axis (Price) + Right Y-Axis (Buyback TAO)
    ctx.font = FONT_MONO;
    const yTicks = 5;
    for (let i = 0; i <= yTicks; i++) {
      const frac = i / yTicks;
      const py = pad.top + plotH - frac * plotH;
      ctx.strokeStyle = i === 0 ? COLORS.gridStrong : COLORS.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad.left, py);
      ctx.lineTo(width - pad.right, py);
      ctx.stroke();

      const pVal = minP + frac * (maxP - minP);
      ctx.fillStyle = COLORS.axisText;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(pVal.toFixed(3), pad.left - 8, py);

      const bbVal = frac * maxBuyback * 2.2;
      ctx.fillStyle = 'rgba(56, 189, 248, 0.72)';
      ctx.textAlign = 'left';
      ctx.fillText(bbVal.toFixed(1) + 'τ', width - pad.right + 6, py);
    }

    // X-Axis Tempo ticks
    const step = Math.max(1, Math.ceil(maxTempo / 6));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let t = 0; t <= maxTempo; t += step) {
      const px = xToPx(t);
      ctx.fillStyle = COLORS.axisText;
      ctx.fillText('T' + t, px, pad.top + plotH + 8);
    }

    // Draw Automatic Buyback Bars & Whale Shock Indicator
    const barW = Math.max(3, Math.min(18, (plotW / series.length) * 0.56));
    series.forEach((s) => {
      const px = xToPx(s.tempo);
      if (s.buybackTao > 0) {
        const bh = yBarHeight(s.buybackTao);
        const by = pad.top + plotH - bh;
        ctx.fillStyle = 'rgba(56, 189, 248, 0.34)';
        drawRoundedRect(ctx, px - barW / 2, by, barW, bh, 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }

      if (s.whaleDumpTao > 0) {
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = COLORS.crimson;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(px, pad.top);
        ctx.lineTo(px, pad.top + plotH);
        ctx.stroke();
        ctx.restore();

        // Whale shock pill badge
        const badgeText = `WHALE DUMP -${s.whaleDumpTao}τ`;
        ctx.font = '600 10px "JetBrains Mono", Consolas, monospace';
        const tw = ctx.measureText(badgeText).width + 12;
        const bx = clamp(px - tw / 2, pad.left + 2, width - pad.right - tw - 2);
        drawRoundedRect(ctx, bx, pad.top + 4, tw, 18, 4);
        ctx.fillStyle = 'rgba(244, 63, 94, 0.22)';
        ctx.fill();
        ctx.strokeStyle = COLORS.crimson;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = '#FDA4AF';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeText, bx + tw / 2, pad.top + 13);
      }
    });

    // Baseline Price Dashed Line (No Root Cap Buybacks)
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    series.forEach((s, idx) => {
      const px = xToPx(s.tempo);
      const py = yPriceToPx(s.baselinePrice);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.strokeStyle = COLORS.slateLine;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();

    // Active Alpha Price Area + Glowing Emerald Line
    const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
    grad.addColorStop(0, 'rgba(16, 245, 160, 0.22)');
    grad.addColorStop(1, 'rgba(16, 245, 160, 0.00)');
    ctx.beginPath();
    ctx.moveTo(xToPx(series[0].tempo), pad.top + plotH);
    series.forEach((s) => ctx.lineTo(xToPx(s.tempo), yPriceToPx(s.price)));
    ctx.lineTo(xToPx(series[series.length - 1].tempo), pad.top + plotH);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    series.forEach((s, idx) => {
      const px = xToPx(s.tempo);
      const py = yPriceToPx(s.price);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.strokeStyle = COLORS.emerald;
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Endpoint dot
    const last = series[series.length - 1];
    ctx.beginPath();
    ctx.arc(xToPx(last.tempo), yPriceToPx(last.price), 4, 0, Math.PI * 2);
    ctx.fillStyle = COLORS.emerald;
    ctx.fill();

    // Top Legend
    ctx.font = FONT_UI;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const ly = 12;
    ctx.fillStyle = COLORS.emerald;
    ctx.fillRect(pad.left, ly - 2, 12, 3);
    ctx.fillStyle = COLORS.ice;
    ctx.fillText('Alpha Price (w/ Buybacks)', pad.left + 16, ly);

    ctx.fillStyle = COLORS.slateLine;
    ctx.fillRect(pad.left + 166, ly - 1, 12, 2);
    ctx.fillStyle = COLORS.axisText;
    ctx.fillText('Baseline (No Cap)', pad.left + 182, ly);

    ctx.fillStyle = 'rgba(56, 189, 248, 0.72)';
    ctx.fillRect(pad.left + 296, ly - 4, 8, 8);
    ctx.fillStyle = COLORS.cyan;
    ctx.fillText('Buyback τ', pad.left + 308, ly);

    // Interactive Hover
    if (typeof hoverX === 'number' && hoverX >= pad.left && hoverX <= width - pad.right) {
      const ratio = (hoverX - pad.left) / plotW;
      const idx = Math.min(series.length - 1, Math.max(0, Math.round(ratio * (series.length - 1))));
      const pt = series[idx];
      const hx = xToPx(pt.tempo);
      const hy = yPriceToPx(pt.price);

      ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, pad.top);
      ctx.lineTo(hx, pad.top + plotH);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(hx, hy, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = COLORS.emerald;
      ctx.fill();
      ctx.strokeStyle = '#06080D';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      const lines = [
        `Tempo ${pt.tempo} (+${pt.blockOffset} blk)`,
        `Alpha Price: ${pt.price.toFixed(4)} τ/α`,
        `No-Cap Base: ${pt.baselinePrice.toFixed(4)} τ/α`,
        `Buyback:     +${pt.buybackTao.toFixed(2)} τ`,
        `Pool Depth:  ${formatCompact(pt.subnetTao)} τ`
      ];
      const boxW = 178;
      const boxH = 88;
      const bx = hx + 14 + boxW > width - pad.right ? hx - boxW - 14 : hx + 14;
      const by = Math.max(pad.top + 4, Math.min(hy - boxH / 2, pad.top + plotH - boxH - 4));

      drawRoundedRect(ctx, bx, by, boxW, boxH, 6);
      ctx.fillStyle = COLORS.tooltipBg;
      ctx.fill();
      ctx.strokeStyle = COLORS.tooltipBorder;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = FONT_MONO;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      lines.forEach((ln, li) => {
        ctx.fillStyle = li === 0 ? COLORS.emerald : li === 3 ? COLORS.cyan : COLORS.ice;
        ctx.fillText(ln, bx + 10, by + 9 + li * 15);
      });
    }

    ctx.font = '10px "Inter", "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = COLORS.axisText;
    ctx.textAlign = 'center';
    ctx.fillText('Subtensor Tempos (360 blocks / tempo)', pad.left + plotW / 2, height - 10);

    return { pad, plotW, plotH };
  }

  function clamp(v, lo, hi) {
    return Math.min(Math.max(v, lo), hi);
  }

  /**
   * 3. Yuma Validator × Miner Weight / Bond / Clipping Heatmap
   * Returns hit-test geometry so mouse hover inspects exact (validator, miner) cell.
   */
  function drawYumaHeatmap(canvas, yumaResult, mode, hoverCell) {
    const { ctx, width, height } = setupCanvas(canvas);
    ctx.clearRect(0, 0, width, height);

    const vals = yumaResult.validators || [];
    const miners = yumaResult.miners || [];
    const V = vals.length;
    const M = miners.length;
    if (!V || !M) return null;

    let matrix = yumaResult.matrices.weights;
    let isDangerScale = false;
    if (mode === 'clipped') matrix = yumaResult.matrices.clipped;
    else if (mode === 'bonds') matrix = yumaResult.matrices.bonds;
    else if (mode === 'clipLoss') {
      matrix = yumaResult.matrices.clipLoss;
      isDangerScale = true;
    }

    const pad = { top: 44, right: 16, bottom: 48, left: 132 };
    const gridW = width - pad.left - pad.right;
    const gridH = height - pad.top - pad.bottom;
    const cellW = gridW / M;
    const cellH = gridH / V;
    const gap = 4;

    // Max scale for vivid color intensity
    let maxVal = 0.01;
    for (let i = 0; i < V; i++) {
      for (let j = 0; j < M; j++) {
        if (matrix[i][j] > maxVal) maxVal = matrix[i][j];
      }
    }
    const normMax = mode === 'bonds' ? Math.max(0.45, maxVal) : Math.max(0.32, maxVal);

    // Column Headers (Miners)
    ctx.textAlign = 'center';
    for (let j = 0; j < M; j++) {
      const cx = pad.left + j * cellW + cellW / 2;
      ctx.font = FONT_MONO_BOLD;
      ctx.fillStyle = COLORS.ice;
      ctx.textBaseline = 'bottom';
      ctx.fillText(`UID ${miners[j].uid}`, cx, pad.top - 20);

      ctx.font = '10px "JetBrains Mono", Consolas, monospace';
      ctx.fillStyle = COLORS.cyan;
      ctx.fillText(`C=${(miners[j].consensusWeight * 100).toFixed(0)}%`, cx, pad.top - 6);
    }

    // Row Headers (Validators) + Cells
    for (let i = 0; i < V; i++) {
      const ry = pad.top + i * cellH;
      const v = vals[i];

      // Status dot
      const dotColor = v.status === 'CLIPPED'
        ? COLORS.crimson
        : v.status === 'COPY-RISK'
          ? COLORS.amber
          : COLORS.emerald;
      ctx.beginPath();
      ctx.arc(14, ry + cellH / 2, 4, 0, Math.PI * 2);
      ctx.fillStyle = dotColor;
      ctx.fill();

      ctx.font = FONT_UI;
      ctx.fillStyle = COLORS.ice;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(v.name, 25, ry + cellH / 2 + 1);

      ctx.font = '10px "JetBrains Mono", Consolas, monospace';
      ctx.fillStyle = COLORS.axisText;
      ctx.textBaseline = 'top';
      ctx.fillText(`S:${v.stakeSharePct.toFixed(0)}% · VT:${v.vTrust.toFixed(2)}`, 25, ry + cellH / 2 + 3);

      for (let j = 0; j < M; j++) {
        const val = matrix[i][j];
        const intensity = clamp(val / normMax, 0, 1);
        const x = pad.left + j * cellW + gap / 2;
        const y = ry + gap / 2;
        const w = Math.max(8, cellW - gap);
        const h = Math.max(8, cellH - gap);

        let fillStyle;
        if (isDangerScale) {
          fillStyle = val < 0.004
            ? 'rgba(15, 23, 42, 0.85)'
            : `rgba(244, 63, 94, ${(0.16 + intensity * 0.78).toFixed(3)})`;
        } else if (mode === 'bonds') {
          fillStyle = `rgba(56, 189, 248, ${(0.08 + intensity * 0.78).toFixed(3)})`;
        } else {
          fillStyle = `rgba(16, 245, 160, ${(0.07 + intensity * 0.76).toFixed(3)})`;
        }

        drawRoundedRect(ctx, x, y, w, h, 5);
        ctx.fillStyle = fillStyle;
        ctx.fill();

        const isHovered = hoverCell && hoverCell.row === i && hoverCell.col === j;
        ctx.strokeStyle = isHovered
          ? COLORS.ice
          : isDangerScale && val >= 0.05
            ? 'rgba(244, 63, 94, 0.65)'
            : 'rgba(148, 163, 184, 0.14)';
        ctx.lineWidth = isHovered ? 2 : 1;
        ctx.stroke();

        // Cell value text
        ctx.font = FONT_MONO_BOLD;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = intensity > 0.62 && !isDangerScale ? '#04120C' : COLORS.ice;
        const pctStr = (val * 100).toFixed(1) + '%';
        ctx.fillText(pctStr, x + w / 2, y + h / 2);
      }
    }

    // Bottom Miner Incentive Summary Bar
    const sumY = pad.top + gridH + 10;
    ctx.font = '600 10px "Inter", "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = COLORS.emerald;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('MINER INCENTIVE', 12, sumY + 14);

    for (let j = 0; j < M; j++) {
      const x = pad.left + j * cellW + gap / 2;
      const w = Math.max(8, cellW - gap);
      const incPct = miners[j].incentivePct;

      drawRoundedRect(ctx, x, sumY + 2, w, 24, 4);
      ctx.fillStyle = 'rgba(16, 245, 160, 0.10)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(16, 245, 160, 0.28)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = FONT_MONO_BOLD;
      ctx.fillStyle = COLORS.emerald;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(incPct.toFixed(1) + '%', x + w / 2, sumY + 14);
    }

    return { pad, cellW, cellH, rows: V, cols: M };
  }

  /**
   * 4. Pre-Flight Auditor 0–100 Health Arc Gauge
   */
  function drawHealthGauge(canvas, score, grade, verdict) {
    const { ctx, width, height } = setupCanvas(canvas);
    ctx.clearRect(0, 0, width, height);

    const cx = width / 2;
    const cy = height * 0.60;
    const radius = Math.min(width * 0.37, height * 0.46);
    const startAngle = Math.PI * 0.80;
    const endAngle = Math.PI * 2.20;
    const totalSweep = endAngle - startAngle;
    const clampedScore = clamp(Number(score) || 0, 0, 100);
    const scoreAngle = startAngle + (clampedScore / 100) * totalSweep;

    const accent = clampedScore >= 80
      ? COLORS.emerald
      : clampedScore >= 50
        ? COLORS.amber
        : COLORS.crimson;

    // Background track
    ctx.lineCap = 'round';
    ctx.lineWidth = 14;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.beginPath();
    ctx.arc(cx, cy, radius, startAngle, endAngle);
    ctx.stroke();

    // Subtle zone tick marks
    for (let t = 0; t <= 10; t++) {
      const a = startAngle + (t / 10) * totalSweep;
      const r1 = radius - 16;
      const r2 = radius - 22;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = t % 5 === 0 ? 1.8 : 1;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
      ctx.stroke();
    }

    // Active progress arc with glow
    ctx.save();
    ctx.shadowColor = accent;
    ctx.shadowBlur = 16;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 14;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, radius, startAngle, Math.max(startAngle + 0.02, scoreAngle));
    ctx.stroke();
    ctx.restore();

    // Endpoint cap dot
    const ex = cx + Math.cos(scoreAngle) * radius;
    const ey = cy + Math.sin(scoreAngle) * radius;
    ctx.beginPath();
    ctx.arc(ex, ey, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#06080D';
    ctx.fill();
    ctx.strokeStyle = COLORS.ice;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Center score readout
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 42px "JetBrains Mono", "Cascadia Code", Consolas, monospace';
    ctx.fillStyle = COLORS.ice;
    ctx.fillText(String(clampedScore), cx, cy - 8);

    ctx.font = '600 11px "JetBrains Mono", Consolas, monospace';
    ctx.fillStyle = COLORS.axisText;
    ctx.fillText('HEALTH SCORE / 100', cx, cy + 20);

    // Grade pill
    const pillText = `GRADE ${grade} · ${verdict}`;
    ctx.font = '700 11px "JetBrains Mono", Consolas, monospace';
    const pw = Math.min(width - 20, ctx.measureText(pillText).width + 24);
    const py = cy + radius * 0.56;
    drawRoundedRect(ctx, cx - pw / 2, py, pw, 26, 13);
    ctx.fillStyle = clampedScore >= 80
      ? 'rgba(16, 245, 160, 0.14)'
      : clampedScore >= 50
        ? 'rgba(245, 158, 11, 0.16)'
        : 'rgba(244, 63, 94, 0.16)';
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.fillText(pillText, cx, py + 13);
  }

  const api = {
    COLORS,
    drawSlippageCurve,
    drawTempoTrajectory,
    drawYumaHeatmap,
    drawHealthGauge
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.TaoPulseCharts = api;
})(typeof window !== 'undefined' ? window : globalThis);
