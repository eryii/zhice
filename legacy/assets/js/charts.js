/* 智策 · 轻量 SVG 图表：迷你趋势线 / 柱状 / 折线，均带悬停提示 */
(function (ZC) {
  'use strict';

  /* ---------- 全局 tooltip ---------- */
  const tipEl = () => document.getElementById('tooltip');
  ZC.tip = {
    show(evt, html) {
      const el = tipEl(); if (!el) return;
      el.innerHTML = html; el.hidden = false;
      const pad = 12;
      let x = evt.clientX + pad, y = evt.clientY + pad;
      const r = el.getBoundingClientRect();
      if (x + r.width > window.innerWidth - 8) x = evt.clientX - r.width - pad;
      if (y + r.height > window.innerHeight - 8) y = evt.clientY - r.height - pad;
      el.style.left = x + 'px'; el.style.top = y + 'px';
    },
    hide() { const el = tipEl(); if (el) el.hidden = true; },
  };
  // 事件委托：带 data-tip 的元素自动获得提示
  document.addEventListener('mousemove', e => {
    const t = e.target.closest && e.target.closest('[data-tip]');
    if (t) ZC.tip.show(e, t.getAttribute('data-tip')); else ZC.tip.hide();
  });
  document.addEventListener('touchstart', e => {
    const t = e.target.closest && e.target.closest('[data-tip]');
    if (t) { const touch = e.touches[0]; ZC.tip.show({ clientX: touch.clientX, clientY: touch.clientY }, t.getAttribute('data-tip')); setTimeout(() => ZC.tip.hide(), 1800); }
  }, { passive: true });

  const esc = ZC.esc;

  /* ---------- 迷你趋势线（KPI 卡内） ---------- */
  ZC.charts = {};
  ZC.charts.spark = function (values, opts) {
    opts = opts || {};
    const w = opts.w || 110, h = opts.h || 28, color = opts.color || 'var(--s1)';
    if (!values.length) return '';
    const max = Math.max(...values, 1), min = Math.min(...values, 0);
    const span = max - min || 1;
    const pts = values.map((v, i) => {
      const x = (i / (values.length - 1)) * (w - 4) + 2;
      const y = h - 3 - ((v - min) / span) * (h - 6);
      return x.toFixed(1) + ',' + y.toFixed(1);
    }).join(' ');
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true">
      <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  };

  /* ---------- 柱状图 ---------- */
  // items: [{label, value, color?, tip?}]
  ZC.charts.bars = function (items, opts) {
    opts = opts || {};
    const w = opts.w || 560, h = opts.h || 200, padL = 8, padB = 34, padT = opts.showValue ? 18 : 10;
    const color = opts.color || 'var(--s1)';
    const max = Math.max(...items.map(i => i.value), 1);
    const bw = Math.min(40, (w - padL * 2) / items.length - 8);
    const step = (w - padL * 2) / items.length;
    let bars = '', labels = '', grid = '';
    // 横向网格 2 条
    [0.5, 1].forEach(f => {
      const y = padT + (1 - f) * (h - padT - padB);
      grid += `<line x1="${padL}" y1="${y}" x2="${w - padL}" y2="${y}" stroke="var(--line)" stroke-width="1"/>`;
    });
    items.forEach((it, i) => {
      const bh = Math.max(3, (it.value / max) * (h - padT - padB));
      const x = padL + i * step + (step - bw) / 2;
      const y = h - padB - bh;
      const tip = it.tip || `${esc(it.label)}：${it.value}`;
      bars += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="3.5"
        fill="${it.color || color}" data-tip="${esc(tip)}"/>`;
      labels += `<text x="${(x + bw / 2).toFixed(1)}" y="${h - padB + 14}" text-anchor="middle"
        font-size="10.5" fill="var(--ink-3)">${esc(it.label)}</text>`;
      if (opts.showValue) labels += `<text x="${(x + bw / 2).toFixed(1)}" y="${y - 4}" text-anchor="middle" font-size="10" fill="var(--ink-2)">${it.value}</text>`;
    });
    return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;max-width:${w}px" role="img">
      ${grid}
      <line x1="${padL}" y1="${h - padB}" x2="${w - padL}" y2="${h - padB}" stroke="var(--line-2)" stroke-width="1"/>
      ${bars}${labels}
    </svg>`;
  };

  /* ---------- 折线图（1~2 条序列） ---------- */
  // series: [{name, color, values}], labels: x 轴标签
  ZC.charts.lines = function (series, labels, opts) {
    opts = opts || {};
    const w = opts.w || 560, h = opts.h || 200, padL = 30, padR = 10, padB = 26, padT = 10;
    const all = series.flatMap(s => s.values);
    const max = Math.max(...all, 1);
    const n = labels.length;
    const px = i => padL + (i / Math.max(n - 1, 1)) * (w - padL - padR);
    const py = v => padT + (1 - v / max) * (h - padT - padB);
    let grid = '', axis = '', linesSvg = '', dots = '', xlabels = '';
    [0, 0.5, 1].forEach(f => {
      const y = padT + (1 - f) * (h - padT - padB);
      grid += `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--line)" stroke-width="1"/>`;
      axis += `<text x="${padL - 5}" y="${y + 3}" text-anchor="end" font-size="9.5" fill="var(--ink-3)">${Math.round(max * f)}</text>`;
    });
    series.forEach(s => {
      const pts = s.values.map((v, i) => `${px(i).toFixed(1)},${py(v).toFixed(1)}`).join(' ');
      linesSvg += `<polyline points="${pts}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
      s.values.forEach((v, i) => {
        dots += `<circle cx="${px(i).toFixed(1)}" cy="${py(v).toFixed(1)}" r="7" fill="transparent"
          data-tip="${esc(labels[i])} · ${esc(s.name)}：${v}"/>
          <circle cx="${px(i).toFixed(1)}" cy="${py(v).toFixed(1)}" r="2.5" fill="${s.color}" pointer-events="none"/>`;
      });
    });
    const every = Math.ceil(n / 7);
    labels.forEach((lb, i) => {
      if (i % every !== 0 && i !== n - 1) return;
      xlabels += `<text x="${px(i).toFixed(1)}" y="${h - padB + 14}" text-anchor="middle" font-size="9.5" fill="var(--ink-3)">${esc(lb)}</text>`;
    });
    let legend = '';
    if (series.length >= 2) {
      legend = `<div class="graph-legend">` + series.map(s =>
        `<span><span class="sw" style="background:${s.color}"></span>${esc(s.name)}</span>`).join('') + `</div>`;
    }
    return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;max-width:${w}px" role="img">
      ${grid}<line x1="${padL}" y1="${h - padB}" x2="${w - padR}" y2="${h - padB}" stroke="var(--line-2)"/>
      ${axis}${linesSvg}${dots}${xlabels}
    </svg>` + legend;
  };

  /* ---------- 横向条（维度得分对比等） ---------- */
  // rows: [{label, a, b}] 两版本对比；或 [{label, a}] 单值
  ZC.charts.hbars = function (rows, opts) {
    opts = opts || {};
    const nameA = opts.nameA || 'A', nameB = opts.nameB || 'B';
    const colorA = opts.colorA || 'var(--s1)', colorB = opts.colorB || 'var(--s2)';
    const max = opts.max || 100;
    let html = '<div>';
    rows.forEach(r => {
      html += `<div class="gantt-row"><div class="gantt-label">${esc(r.label)}</div><div class="gantt-track" style="height:${r.b != null ? 22 : 16}px">`;
      html += `<div class="gantt-bar" style="left:0;width:${(r.a / max * 100).toFixed(1)}%;background:${colorA};${r.b != null ? 'height:8px;top:2px;bottom:auto;' : ''}" data-tip="${esc(r.label)} · ${esc(nameA)}：${r.a}"></div>`;
      if (r.b != null) html += `<div class="gantt-bar" style="left:0;width:${(r.b / max * 100).toFixed(1)}%;background:${colorB};height:8px;top:12px;bottom:auto;" data-tip="${esc(r.label)} · ${esc(nameB)}：${r.b}"></div>`;
      html += `</div><div class="gantt-ms">${r.b != null ? r.a + ' / ' + r.b : r.a}</div></div>`;
    });
    html += '</div>';
    if (rows.length && rows[0].b != null) {
      html += `<div class="graph-legend"><span><span class="sw" style="background:${colorA}"></span>${esc(nameA)}</span><span><span class="sw" style="background:${colorB}"></span>${esc(nameB)}</span></div>`;
    }
    return html;
  };
})(window.ZC);
