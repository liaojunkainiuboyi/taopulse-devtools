/**
 * TaoPulse — Institutional High-DPI HTML5 Canvas Visualizers.
 * Matte Charcoal / Monochrome + Disciplined Emerald (#10B981) palette.
 * Strictly zero gradients, zero glow shadows, sharp <= 2px geometry.
 *
 * Includes:
 * 1. drawSlippageCurve   — dTAO AMM Stake/Unstake Slippage & Depth Curve
 * 2. drawTempoTrajectory — Multi-Tempo Alpha Price Line + Automatic Buyback Bar Chart
 * 3. drawYumaHeatmap     — Validator × Miner Interactive Weights / Bonds / Clipping Heatmap
 * 4. drawHealthGauge     — 0–100 Pre-Flight Validator Audit Precision Arc Gauge
 */
(function (root) {
  'use strict';

  const COLORS = {
    bg: '#0D0F14',
    grid: '#1B1F2A',
    gridStrong: '#2A303E',
    axisText: '#9CA3AF',
    mutedText: '#6B7280',
    ice: '#F4F4F5',
    emerald: '#10B981',
    emeraldFill: 'rgba(16, 185, 129, 0.08)',
    silver: '#A1A1AA',
    silverFill: 'rgba(161, 161, 170, 0.24)',
    silverStroke: 'rgba(212, 212, 216, 0.55)',
    amber: '#D97706',
    amberText: '#F59E0B',
    crimson: '#DC2626',
    crimsonText: '#F87171',
    crimsonFill: 'rgba(220, 38, 38, 0.08)',
    slateLine: '#6B7280',
    tooltipBg: '#0A0B0E',
    tooltipBorder: '#323846'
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

  function drawSharpRect(ctx, x, y, w, h, r) {
    const radius = Math.min(Math.max(0, r || 0), 2, w / 2, h / 2);
    if (radius <= 0) {
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      return;
    }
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

  function clamp(v, lo, hi) {
    return Math.min(Math.max(v, lo), hi);
  }

  /**
   * 1. AMM Slippage & Price Impact Curve
   */
  function drawSlippageCurve(canvas, curveData, hoverX) {
    const { ctx, width, height } = setupCanvas(canvas);
    ctx.clearRect(0, 0, width, height);

    const pad = { top: 28, right: 20, bottom: 38, left: 52 };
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
      const py = Math.round(yToPx(val)) + 0.5;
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
      const px = Math.round(xToPx(val)) + 0.5;
      ctx.strokeStyle = COLORS.grid;
      ctx.beginPath();
      ctx.moveTo(px, pad.top);
      ctx.lineTo(px, pad.top + plotH);
      ctx.stroke();

      ctx.fillStyle = COLORS.axisText;
      ctx.fillText(formatCompact(val) + ' τ', px, pad.top + plotH + 7);
    }

    // Threshold guides: 2% Healthy & 5% Warning
    [
      { pct: 2, label: '2% DEPTH', color: 'rgba(34, 197, 94, 0.55)' },
      { pct: 5, label: '5% ALERT', color: 'rgba(217, 119, 6, 0.65)' }
    ].forEach((guide) => {
      if (guide.pct < yMax) {
        const py = Math.round(yToPx(guide.pct)) + 0.5;
        ctx.save();
        ctx.setLineDash([3, 3]);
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

    // Flat translucent area fill (zero gradients) + crisp stepped vector stroke
    const renderSeries = (key, color, fillColor, isPrimary) => {
      if (isPrimary) {
        ctx.beginPath();
        ctx.moveTo(xToPx(pts[0].tradeSizeTao), yToPx(0));
        pts.forEach((p) => ctx.lineTo(xToPx(p.tradeSizeTao), yToPx(p[key])));
        ctx.lineTo(xToPx(pts[pts.length - 1].tradeSizeTao), yToPx(0));
        ctx.closePath();
        ctx.fillStyle = fillColor;
        ctx.fill();
      }

      ctx.save();
      if (!isPrimary) ctx.setLineDash([4, 4]);
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const px = xToPx(p.tradeSizeTao);
        const py = yToPx(p[key]);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.strokeStyle = isPrimary ? color : COLORS.slateLine;
      ctx.lineWidth = isPrimary ? 2 : 1.3;
      ctx.stroke();
      ctx.restore();
    };

    renderSeries('stakeSlippagePct', COLORS.emerald, COLORS.emeraldFill, !isUnstake);
    renderSeries('unstakeSlippagePct', COLORS.crimsonText, COLORS.crimsonFill, isUnstake);

    // Selected trade crosshair marker
    const cur = curveData.currentTrade;
    const selX = xToPx(curveData.selectedSizeTao);
    const selY = yToPx(cur.slippagePct);
    const activeColor = isUnstake ? COLORS.crimsonText : COLORS.emerald;

    ctx.save();
    ctx.setLineDash([2, 3]);
    ctx.strokeStyle = activeColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(selX, pad.top);
    ctx.lineTo(selX, pad.top + plotH);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = activeColor;
    ctx.fillRect(selX - 3.5, selY - 3.5, 7, 7);
    ctx.strokeStyle = COLORS.bg;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(selX - 3.5, selY - 3.5, 7, 7);

    // Top Legend
    ctx.font = FONT_UI;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const legY = 12;
    ctx.fillStyle = !isUnstake ? COLORS.emerald : COLORS.mutedText;
    ctx.fillRect(pad.left, legY - 1.5, 10, 3);
    ctx.fillStyle = !isUnstake ? COLORS.ice : COLORS.axisText;
    ctx.fillText('Stake (τ → α)', pad.left + 15, legY);

    ctx.fillStyle = isUnstake ? COLORS.crimsonText : COLORS.mutedText;
    ctx.fillRect(pad.left + 114, legY - 1.5, 10, 3);
    ctx.fillStyle = isUnstake ? COLORS.ice : COLORS.axisText;
    ctx.fillText('Unstake (α → τ)', pad.left + 129, legY);

    // Interactive hover tooltip
    if (typeof hoverX === 'number' && hoverX >= pad.left && hoverX <= width - pad.right) {
      const ratio = (hoverX - pad.left) / plotW;
      const idx = Math.min(pts.length - 1, Math.max(0, Math.round(ratio * (pts.length - 1))));
      const pt = pts[idx];
      const hx = xToPx(pt.tradeSizeTao);
      const hy = yToPx(isUnstake ? pt.unstakeSlippagePct : pt.stakeSlippagePct);

      ctx.strokeStyle = '#4B5563';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, pad.top);
      ctx.lineTo(hx, pad.top + plotH);
      ctx.stroke();

      ctx.fillStyle = COLORS.ice;
      ctx.fillRect(hx - 3, hy - 3, 6, 6);

      const lines = [
        `SIZE   ${pt.tradeSizeTao.toFixed(1)} τ eq.`,
        `STAKE  ${pt.stakeSlippagePct.toFixed(2)}%`,
        `UNSTK  ${pt.unstakeSlippagePct.toFixed(2)}%`,
        `EXEC   ${(isUnstake ? pt.unstakeExecPrice : pt.stakeExecPrice).toFixed(4)} τ/α`
      ];
      const boxW = 158;
      const boxH = 72;
      const bx = hx + 12 + boxW > width - 8 ? hx - boxW - 12 : hx + 12;
      const by = Math.max(pad.top + 4, Math.min(hy - boxH / 2, pad.top + plotH - boxH - 4));

      drawSharpRect(ctx, bx, by, boxW, boxH, 2);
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
        ctx.fillText(ln, bx + 9, by + 8 + li * 15);
      });
    }

    ctx.font = '10px "Inter", "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = COLORS.mutedText;
    ctx.textAlign = 'center';
    ctx.fillText('Trade Size (TAO Equivalent)', pad.left + plotW / 2, height - 9);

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

    const pad = { top: 28, right: 52, bottom: 38, left: 56 };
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
      const py = Math.round(pad.top + plotH - frac * plotH) + 0.5;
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
      ctx.fillStyle = COLORS.mutedText;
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
      ctx.fillText('T' + t, px, pad.top + plotH + 7);
    }

    // Automatic Buyback Bars (monochrome silver/zinc) & Whale Shock Indicator
    const barW = Math.max(3, Math.min(16, (plotW / series.length) * 0.52));
    series.forEach((s) => {
      const px = xToPx(s.tempo);
      if (s.buybackTao > 0) {
        const bh = yBarHeight(s.buybackTao);
        const by = pad.top + plotH - bh;
        ctx.fillStyle = COLORS.silverFill;
        ctx.fillRect(px - barW / 2, by, barW, bh);
        ctx.strokeStyle = COLORS.silverStroke;
        ctx.lineWidth = 0.8;
        ctx.strokeRect(px - barW / 2, by, barW, bh);
      }

      if (s.whaleDumpTao > 0) {
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = COLORS.crimson;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(px, pad.top);
        ctx.lineTo(px, pad.top + plotH);
        ctx.stroke();
        ctx.restore();

        const badgeText = `WHALE -${s.whaleDumpTao}τ`;
        ctx.font = '600 10px "JetBrains Mono", Consolas, monospace';
        const tw = ctx.measureText(badgeText).width + 10;
        const bx = clamp(px - tw / 2, pad.left + 2, width - pad.right - tw - 2);
        drawSharpRect(ctx, bx, pad.top + 4, tw, 17, 2);
        ctx.fillStyle = '#1E1113';
        ctx.fill();
        ctx.strokeStyle = COLORS.crimson;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = COLORS.crimsonText;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeText, bx + tw / 2, pad.top + 12.5);
      }
    });

    // Baseline Price Dashed Line (No Root Cap Buybacks)
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    series.forEach((s, idx) => {
      const px = xToPx(s.tempo);
      const py = yPriceToPx(s.baselinePrice);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.strokeStyle = COLORS.slateLine;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    // Flat translucent area under Alpha Price (zero gradients)
    ctx.beginPath();
    ctx.moveTo(xToPx(series[0].tempo), pad.top + plotH);
    series.forEach((s) => ctx.lineTo(xToPx(s.tempo), yPriceToPx(s.price)));
    ctx.lineTo(xToPx(series[series.length - 1].tempo), pad.top + plotH);
    ctx.closePath();
    ctx.fillStyle = COLORS.emeraldFill;
    ctx.fill();

    // Active Alpha Price Line
    ctx.beginPath();
    series.forEach((s, idx) => {
      const px = xToPx(s.tempo);
      const py = yPriceToPx(s.price);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.strokeStyle = COLORS.emerald;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Crisp square endpoint marker
    const last = series[series.length - 1];
    ctx.fillStyle = COLORS.emerald;
    ctx.fillRect(xToPx(last.tempo) - 3, yPriceToPx(last.price) - 3, 6, 6);

    // Top Legend
    ctx.font = FONT_UI;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const ly = 12;
    ctx.fillStyle = COLORS.emerald;
    ctx.fillRect(pad.left, ly - 1.5, 10, 3);
    ctx.fillStyle = COLORS.ice;
    ctx.fillText('Alpha Price (Buybacks)', pad.left + 14, ly);

    ctx.fillStyle = COLORS.slateLine;
    ctx.fillRect(pad.left + 150, ly - 1, 10, 2);
    ctx.fillStyle = COLORS.axisText;
    ctx.fillText('No-Cap Base', pad.left + 164, ly);

    ctx.fillStyle = COLORS.silverStroke;
    ctx.fillRect(pad.left + 244, ly - 3.5, 7, 7);
    ctx.fillStyle = COLORS.axisText;
    ctx.fillText('Buyback τ', pad.left + 255, ly);

    // Interactive Hover
    if (typeof hoverX === 'number' && hoverX >= pad.left && hoverX <= width - pad.right) {
      const ratio = (hoverX - pad.left) / plotW;
      const idx = Math.min(series.length - 1, Math.max(0, Math.round(ratio * (series.length - 1))));
      const pt = series[idx];
      const hx = xToPx(pt.tempo);
      const hy = yPriceToPx(pt.price);

      ctx.strokeStyle = '#4B5563';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, pad.top);
      ctx.lineTo(hx, pad.top + plotH);
      ctx.stroke();

      ctx.fillStyle = COLORS.emerald;
      ctx.fillRect(hx - 3.5, hy - 3.5, 7, 7);
      ctx.strokeStyle = COLORS.bg;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(hx - 3.5, hy - 3.5, 7, 7);

      const lines = [
        `TEMPO ${pt.tempo} (+${pt.blockOffset} blk)`,
        `PRICE   ${pt.price.toFixed(4)} τ/α`,
        `BASE    ${pt.baselinePrice.toFixed(4)} τ/α`,
        `BUYBACK +${pt.buybackTao.toFixed(2)} τ`,
        `DEPTH   ${formatCompact(pt.subnetTao)} τ`
      ];
      const boxW = 172;
      const boxH = 86;
      const bx = hx + 12 + boxW > width - pad.right ? hx - boxW - 12 : hx + 12;
      const by = Math.max(pad.top + 4, Math.min(hy - boxH / 2, pad.top + plotH - boxH - 4));

      drawSharpRect(ctx, bx, by, boxW, boxH, 2);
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
        ctx.fillText(ln, bx + 9, by + 8 + li * 15);
      });
    }

    ctx.font = '10px "Inter", "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = COLORS.mutedText;
    ctx.textAlign = 'center';
    ctx.fillText('Subtensor Tempos (360 blocks / tempo)', pad.left + plotW / 2, height - 9);

    return { pad, plotW, plotH };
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

    const pad = { top: 42, right: 14, bottom: 46, left: 132 };
    const gridW = width - pad.left - pad.right;
    const gridH = height - pad.top - pad.bottom;
    const cellW = gridW / M;
    const cellH = gridH / V;
    const gap = 3;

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
      ctx.fillText(`UID ${miners[j].uid}`, cx, pad.top - 19);

      ctx.font = '10px "JetBrains Mono", Consolas, monospace';
      ctx.fillStyle = COLORS.axisText;
      ctx.fillText(`C=${(miners[j].consensusWeight * 100).toFixed(0)}%`, cx, pad.top - 6);
    }

    // Row Headers (Validators) + Sharp Matrix Cells
    for (let i = 0; i < V; i++) {
      const ry = pad.top + i * cellH;
      const v = vals[i];

      const statusColor = v.status === 'CLIPPED'
        ? COLORS.crimson
        : v.status === 'COPY-RISK'
          ? COLORS.amberText
          : COLORS.emerald;
      ctx.fillStyle = statusColor;
      ctx.fillRect(10, ry + cellH / 2 - 3, 6, 6);

      ctx.font = FONT_UI;
      ctx.fillStyle = COLORS.ice;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(v.name, 22, ry + cellH / 2 + 1);

      ctx.font = '10px "JetBrains Mono", Consolas, monospace';
      ctx.fillStyle = COLORS.axisText;
      ctx.textBaseline = 'top';
      ctx.fillText(`S:${v.stakeSharePct.toFixed(0)}% · VT:${v.vTrust.toFixed(2)}`, 22, ry + cellH / 2 + 3);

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
            ? '#13161D'
            : `rgba(220, 38, 38, ${(0.18 + intensity * 0.72).toFixed(3)})`;
        } else if (mode === 'bonds') {
          fillStyle = `rgba(228, 228, 231, ${(0.06 + intensity * 0.68).toFixed(3)})`;
        } else {
          fillStyle = `rgba(16, 185, 129, ${(0.06 + intensity * 0.72).toFixed(3)})`;
        }

        drawSharpRect(ctx, x, y, w, h, 2);
        ctx.fillStyle = fillStyle;
        ctx.fill();

        const isHovered = hoverCell && hoverCell.row === i && hoverCell.col === j;
        ctx.strokeStyle = isHovered
          ? COLORS.ice
          : isDangerScale && val >= 0.05
            ? 'rgba(220, 38, 38, 0.70)'
            : '#1E222D';
        ctx.lineWidth = isHovered ? 1.5 : 1;
        ctx.stroke();

        ctx.font = FONT_MONO_BOLD;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = intensity > 0.62 && !isDangerScale ? '#0A0B0E' : COLORS.ice;
        const pctStr = (val * 100).toFixed(1) + '%';
        ctx.fillText(pctStr, x + w / 2, y + h / 2);
      }
    }

    // Bottom Miner Incentive Summary Bar
    const sumY = pad.top + gridH + 9;
    ctx.font = '600 10px "JetBrains Mono", Consolas, monospace';
    ctx.fillStyle = COLORS.axisText;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('INCENTIVE Ij', 10, sumY + 13);

    for (let j = 0; j < M; j++) {
      const x = pad.left + j * cellW + gap / 2;
      const w = Math.max(8, cellW - gap);
      const incPct = miners[j].incentivePct;

      drawSharpRect(ctx, x, sumY + 2, w, 22, 2);
      ctx.fillStyle = '#111318';
      ctx.fill();
      ctx.strokeStyle = '#222631';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = FONT_MONO_BOLD;
      ctx.fillStyle = COLORS.emerald;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(incPct.toFixed(1) + '%', x + w / 2, sumY + 13);
    }

    return { pad, cellW, cellH, rows: V, cols: M };
  }

  /**
   * 4. Pre-Flight Auditor 0–100 Flat Precision Arc Gauge (Zero Glow Shadows)
   */
  function drawHealthGauge(canvas, score, grade, verdict) {
    const { ctx, width, height } = setupCanvas(canvas);
    ctx.clearRect(0, 0, width, height);

    const cx = width / 2;
    const cy = height * 0.54;
    const radius = Math.min(width * 0.35, height * 0.43);
    const startAngle = Math.PI * 0.80;
    const endAngle = Math.PI * 2.20;
    const totalSweep = endAngle - startAngle;
    const clampedScore = clamp(Number(score) || 0, 0, 100);
    const scoreAngle = startAngle + (clampedScore / 100) * totalSweep;

    const accent = clampedScore >= 80
      ? COLORS.emerald
      : clampedScore >= 50
        ? COLORS.amberText
        : COLORS.crimsonText;

    // Background track (flat butt caps, crisp technical instrument)
    ctx.lineCap = 'butt';
    ctx.lineWidth = 12;
    ctx.strokeStyle = '#1E222D';
    ctx.beginPath();
    ctx.arc(cx, cy, radius, startAngle, endAngle);
    ctx.stroke();

    // Precision tick marks
    for (let t = 0; t <= 10; t++) {
      const a = startAngle + (t / 10) * totalSweep;
      const r1 = radius - 12;
      const r2 = radius - (t % 5 === 0 ? 19 : 16);
      ctx.strokeStyle = t % 5 === 0 ? '#4B5563' : '#2A303E';
      ctx.lineWidth = t % 5 === 0 ? 1.5 : 1;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
      ctx.stroke();
    }

    // Active flat solid progress arc
    ctx.strokeStyle = accent;
    ctx.lineWidth = 12;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.arc(cx, cy, radius, startAngle, Math.max(startAngle + 0.02, scoreAngle));
    ctx.stroke();

    // Center numeric readout
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 40px "JetBrains Mono", "Cascadia Code", Consolas, monospace';
    ctx.fillStyle = COLORS.ice;
    ctx.fillText(String(clampedScore), cx, cy - 8);

    ctx.font = '600 10.5px "JetBrains Mono", Consolas, monospace';
    ctx.fillStyle = COLORS.axisText;
    ctx.fillText('HEALTH SCORE / 100', cx, cy + 19);

    // Flat rectangular verdict stamp (2px radius)
    const stampText = `GRADE ${grade} · ${verdict}`;
    ctx.font = '600 10.5px "JetBrains Mono", Consolas, monospace';
    const pw = Math.min(width - 18, ctx.measureText(stampText).width + 20);
    const py = cy + radius * 0.54;
    drawSharpRect(ctx, cx - pw / 2, py, pw, 24, 2);
    ctx.fillStyle = '#0D0F14';
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.fillText(stampText, cx, py + 12);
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
