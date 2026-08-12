/* 智策 · 页面：双擎驾驶舱 */
(function (ZC) {
  'use strict';
  const esc = ZC.esc, ui = ZC.ui;

  function dayLabels(n) {
    const out = [];
    for (let d = n - 1; d >= 0; d--) {
      const t = new Date(ZC.clock.now() - d * 86400e3);
      out.push((t.getMonth() + 1) + '/' + t.getDate());
    }
    return out;
  }
  function dailyCounts(items, n, timeKey) {
    const now = ZC.clock.now();
    const arr = new Array(n).fill(0);
    items.forEach(it => {
      const d = Math.floor((now - it[timeKey || 'time']) / 86400e3);
      if (d >= 0 && d < n) arr[n - 1 - d]++;
    });
    return arr;
  }

  ZC.route('/dashboard', function (main) {
    const st = ZC.store.state;
    const role = ZC.store.role();
    const tab = ZC._dashTab || (role.line === 'rk' ? 'rk' : 'mk');
    const orders = st.orders;
    const mk = orders.filter(o => o.engine === 'mk');
    const rk = orders.filter(o => o.engine === 'rk');

    // 指标
    const mkDone = mk.filter(o => o.status === 'DONE').length;
    const mkConv = mk.length ? Math.round(mkDone / mk.length * 100) : 0;
    const rkDone = rk.filter(o => o.status === 'DONE').length;
    const rkOverdue = rk.filter(o => ['NEW', 'WORKING', 'ESCALATED'].includes(o.status) && o.slaDue < ZC.clock.now()).length;
    const adopted = orders.filter(o => o.adopted).length;
    const adoptRate = Math.min(100, Math.round((adopted + st.feedbackStats.useful) /
      Math.max(orders.length + st.feedbackStats.useful + st.feedbackStats.useless, 1) * 100));
    const runs14 = dailyCounts(st.runs, 14);
    const mkRuns = dailyCounts(st.runs.filter(r => r.engine === 'mk'), 14);
    const rkRuns = dailyCounts(st.runs.filter(r => r.engine === 'rk'), 14);
    const grHits = dailyCounts(st.guardrailHits, 14);

    const kpisMk = [
      ui.kpi('在途商机', mk.filter(o => ['NEW', 'WORKING'].includes(o.status)).length + ' 条', { delta: 12, spark: mkRuns, color: 'var(--s1)' }),
      ui.kpi('商机转化率', mkConv + '%', { delta: 4 }),
      ui.kpi('预估价值合计', ZC.fmtMoney(ZC.sum(mk.map(o => o.value || 0))), { delta: 8 }),
      ui.kpi('AI 建议采纳率', adoptRate + '%', { delta: 5 }),
    ];
    const kpisRk = [
      ui.kpi('待处置风险', rk.filter(o => ['NEW', 'WORKING', 'ESCALATED'].includes(o.status)).length + ' 条', { delta: -6, invert: true, spark: rkRuns, color: 'var(--s2)' }),
      ui.kpi('处置率', (rk.length ? Math.round(rkDone / rk.length * 100) : 0) + '%', { delta: 3 }),
      ui.kpi('SLA 超时', rkOverdue + ' 条', { delta: -2, invert: true, deltaUnit: ' 条' }),
      ui.kpi('合规检查命中(14d)', st.guardrailHits.length + ' 次', { delta: -9, invert: true }),
    ];

    // 场景分布
    const dist = {};
    orders.filter(o => o.engine === tab).forEach(o => dist[o.scene] = (dist[o.scene] || 0) + 1);
    const distItems = Object.entries(dist).sort((a, b) => b[1] - a[1]).map(([code, v]) => ({
      label: code, value: v, color: tab === 'mk' ? 'var(--s1)' : 'var(--s2)',
      tip: code + ' ' + (ZC.store.scene(code) || {}).name + '：' + v + ' 条工单',
    }));

    // 机构排行
    const orgAgg = {};
    orders.filter(o => o.engine === tab).forEach(o => {
      const c = ZC.store.customer(o.customerId);
      const org = c ? c.org : '其他';
      orgAgg[org] = orgAgg[org] || { total: 0, done: 0 };
      orgAgg[org].total++; if (o.status === 'DONE') orgAgg[org].done++;
    });
    const orgRows = Object.entries(orgAgg).sort((a, b) => b[1].total - a[1].total).map(([org, v]) => ({
      cells: [esc(org), v.total, v.done, Math.round(v.done / v.total * 100) + '%'],
    }));

    // 实时事件流
    const events = [];
    st.runs.slice(0, 8).forEach(r => events.push({ time: r.time, text: `${r.scene} 推送完成 · ${r.counts.orders} 工单 / ${r.counts.delivered} 触达${r.degraded ? ' · ⚠️降级' : ''}`, href: '/trace/' + r.id }));
    st.audit.slice(0, 5).forEach(a => events.push({ time: a.time, text: `${a.who} · ${a.action}：${a.detail.slice(0, 40)}` }));
    events.sort((a, b) => b.time - a.time);

    main.innerHTML = `
      <div class="page-head">
        <h2>双擎驾驶舱</h2>
        <span class="sub">${esc(role.icon)} ${esc(role.name)} · ${esc(role.title)} 视角 · ${ZC.clock.speed() !== 1 ? '⏩ 时钟加速 ' + ZC.clock.speed() + '×' : '实时'}</span>
        <div class="spacer"></div>
        <button class="btn sm" onclick="ZC.nav('/console')">🎬 演示控制台</button>
      </div>
      <div class="tabs">
        <button class="tab ${tab === 'mk' ? 'active' : ''}" data-tab="mk">🟢 营销引擎</button>
        <button class="tab ${tab === 'rk' ? 'active' : ''}" data-tab="rk">🔴 风控引擎</button>
      </div>
      <div class="grid cols-4">${(tab === 'mk' ? kpisMk : kpisRk).join('')}</div>
      <div class="grid cols-2" style="margin-top:14px">
        <div class="card">
          <h3>近 14 天推送趋势 <span class="hint">按引擎</span></h3>
          ${ZC.charts.lines([
            { name: '营销', color: 'var(--s1)', values: mkRuns },
            { name: '风控', color: 'var(--s2)', values: rkRuns },
          ], dayLabels(14))}
        </div>
        <div class="card">
          <h3>${tab === 'mk' ? '商机' : '风险'}场景分布 <span class="hint">点击柱可下钻</span></h3>
          ${distItems.length ? ZC.charts.bars(distItems, { h: 190, showValue: true }) : '<div class="empty">暂无工单</div>'}
        </div>
      </div>
      <div class="grid cols-2" style="margin-top:14px">
        <div class="card">
          <h3>合规检查命中趋势 <span class="hint">给合规与监管看的那张图</span></h3>
          ${ZC.charts.lines([{ name: '命中次数', color: 'var(--s2)', values: grHits }], dayLabels(14))}
          <div style="margin-top:6px"><a href="#/guardrails">查看命中明细 →</a></div>
        </div>
        <div class="card">
          <h3>机构排行 <span class="hint">${tab === 'mk' ? '营销' : '风控'}线</span></h3>
          ${ui.table(['机构', '工单', '办结', '办结率'], orgRows, { empty: '暂无数据' })}
        </div>
      </div>
      <div class="card" style="margin-top:14px">
        <h3>实时事件流</h3>
        <div class="event-stream">
          ${events.slice(0, 12).map(e => `<div class="ev-line"><span class="ev-time">${ZC.fmtTime(e.time)}</span><span>${e.href ? `<a href="#${e.href}">${esc(e.text)}</a>` : esc(e.text)}</span></div>`).join('')}
        </div>
      </div>`;

    ZC.qsa('.tab', main).forEach(t => t.addEventListener('click', () => { ZC._dashTab = t.dataset.tab; ZC.renderRoute(); }));
    // 柱状下钻
    ZC.qsa('svg rect[data-tip]', main).forEach(r => r.style.cursor = 'pointer');
    main.addEventListener('click', e => {
      if (e.target.matches('rect[data-tip]')) ZC.nav(tab === 'mk' ? '/marketing' : '/risk');
    });
  });
})(window.ZC);
