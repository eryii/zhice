/* 智策 · 页面：客户列表 / 客户 360（关系图谱 + 关联排查） */
(function (ZC) {
  'use strict';
  const esc = ZC.esc, ui = ZC.ui;

  const EDGE_STYLE = {
    guarantee: { color: 'var(--s2)', name: '担保' },
    equity: { color: 'var(--s1)', name: '股权' },
    supply: { color: 'var(--s3)', name: '供应链' },
    txn: { color: 'var(--s4)', name: '交易' },
    person: { color: 'var(--s5)', name: '人员' },
  };

  /* ---------- 客户列表 ---------- */
  ZC.route('/customers', function (main) {
    const q = ZC._custQ || '';
    const list = ZC.store.state.customers.filter(c => !q || c.name.includes(q) || c.industry.includes(q));
    main.innerHTML = `
      <div class="page-head"><h2>🏢 客户 360</h2><span class="sub">营销与风控共用同一张图谱</span></div>
      <div class="filter-row"><input id="cust-q" placeholder="搜索客户名 / 行业…" value="${esc(q)}" style="width:240px"></div>
      <div class="card">${ui.table(['客户', '类型 / 行业', '评级', '归属', '用信敞口', '标签'],
        list.map(c => ({
          href: '/customer/' + c.id,
          cells: [`<b>${esc(c.name)}</b>`, esc(c.type) + ' · ' + esc(c.industry), esc(c.rating), esc(c.org) + '<br><span style="color:var(--ink-3);font-size:11px">' + esc(c.manager) + '</span>',
            c.exposure.used ? ZC.fmtMoney(c.exposure.used) : '—',
            c.tags.map(t => ui.badge(t, 'gray')).join(' ')],
        })))}</div>`;
    ZC.qs('#cust-q', main).addEventListener('input', e => { ZC._custQ = e.target.value; ZC.renderRoute(); ZC.qs('#cust-q').focus(); });
  });

  /* ---------- 关系图谱 SVG ---------- */
  function renderGraph(centerId, depth) {
    const { nodes, edges } = ZC.store.neighbors(centerId, null, depth);
    const W = 640, H = 420, cx = W / 2, cy = H / 2;
    const pos = { [centerId]: [cx, cy] };
    const d1 = [], d2 = [];
    const direct = new Set();
    edges.forEach(e => { if (e.a === centerId) direct.add(e.b); if (e.b === centerId) direct.add(e.a); });
    nodes.forEach(n => { if (n === centerId) return; (direct.has(n) ? d1 : d2).push(n); });
    d1.forEach((n, i) => {
      const ang = (i / d1.length) * Math.PI * 2 - Math.PI / 2;
      pos[n] = [cx + Math.cos(ang) * 130, cy + Math.sin(ang) * 105];
    });
    d2.forEach((n, i) => {
      const ang = (i / Math.max(d2.length, 1)) * Math.PI * 2 - Math.PI / 3;
      pos[n] = [cx + Math.cos(ang) * 250, cy + Math.sin(ang) * 175];
    });
    let edgesSvg = '', nodesSvg = '';
    edges.forEach(e => {
      const pa = pos[e.a], pb = pos[e.b];
      if (!pa || !pb) return;
      const st = EDGE_STYLE[e.type] || { color: 'var(--line-2)' };
      const mx = (pa[0] + pb[0]) / 2, my = (pa[1] + pb[1]) / 2;
      edgesSvg += `<line class="gedge" x1="${pa[0]}" y1="${pa[1]}" x2="${pb[0]}" y2="${pb[1]}" stroke="${st.color}" ${e.mutual ? 'stroke-dasharray="none" stroke-width="2.5"' : ''} data-tip="${esc(st.name)}：${esc(e.label)}"/>
        <text class="gedge-label" x="${mx}" y="${my - 4}" text-anchor="middle">${esc(e.label)}</text>`;
    });
    nodes.forEach(n => {
      const c = ZC.store.customer(n);
      if (!c || !pos[n]) return;
      const [x, y] = pos[n];
      const isCenter = n === centerId;
      const risky = c.tags.includes('关注类') || (ZC.store.ordersOf(n).some(o => o.engine === 'rk' && ['NEW', 'WORKING', 'ESCALATED'].includes(o.status)));
      const fill = isCenter ? 'var(--brand)' : risky ? 'var(--critical)' : 'var(--surface)';
      const nm = c.name.length > 8 ? c.name.slice(0, 8) + '…' : c.name;
      nodesSvg += `<g class="gnode" data-cid="${n}" data-tip="${esc(c.name)} · ${esc(c.rating)} · 用信 ${ZC.fmtMoney(c.exposure.used)}">
        <circle cx="${x}" cy="${y}" r="${isCenter ? 26 : 18}" fill="${fill}" stroke="${isCenter ? 'var(--brand)' : risky ? 'var(--critical)' : 'var(--line-2)'}"/>
        <text x="${x}" y="${y + (isCenter ? 40 : 32)}" text-anchor="middle">${esc(nm)}</text>
        <text x="${x}" y="${y + 4}" text-anchor="middle" style="font-size:${isCenter ? 13 : 11}px;fill:${isCenter || risky ? '#fff' : 'var(--ink-2)'}">${esc(c.type === '个人' ? '👤' : c.name.slice(0, 2))}</text>
      </g>`;
    });
    const legend = Object.entries(EDGE_STYLE).map(([k, v]) => `<span><span class="sw" style="background:${v.color}"></span>${v.name}</span>`).join('');
    return `<div class="graph-box"><svg viewBox="0 0 ${W} ${H}">${edgesSvg}${nodesSvg}</svg></div><div class="graph-legend">${legend}<span style="margin-left:auto">共 ${nodes.length} 个主体（${depth} 度）</span></div>`;
  }

  /* ---------- 客户 360 ---------- */
  ZC.route('/customer/:id', function (main, params) {
    const c = ZC.store.customer(params.id);
    if (!c) { main.innerHTML = '<div class="card"><div class="empty">客户不存在</div></div>'; return; }
    const depth = ZC._graphDepth || 1;
    const orders = ZC.store.ordersOf(c.id).slice().sort((a, b) => b.createdAt - a.createdAt);
    const inCircle = c.tags.some(t => t.includes('担保圈'));
    const events = [
      ...ZC.store.state.signals.filter(s => s.customerId === c.id).map(s => ({ time: s.time, text: '信号：' + s.title })),
      ...orders.flatMap(o => (o.timeline || []).map(t => ({ time: t.time, text: `[${o.id}] ` + t.text }))),
    ].sort((a, b) => b.time - a.time).slice(0, 10);

    main.innerHTML = `
      <div class="page-head">
        <h2>${esc(c.name)}</h2>
        ${c.tags.map(t => ui.badge(t, t.includes('担保圈') || t === '关注类' ? 'orange' : 'gray')).join(' ')}
        <div class="spacer"></div>
        <a class="btn sm" href="#/customers">← 客户列表</a>
      </div>
      <div class="grid cols-3">
        <div class="card"><h3>基本信息</h3>
          <dl class="kv">
            <dt>类型/行业</dt><dd>${esc(c.type)} · ${esc(c.industry)}</dd>
            <dt>评级</dt><dd>${esc(c.rating)}</dd>
            <dt>归属</dt><dd>${esc(c.org)} · ${esc(c.manager)}</dd>
            <dt>联系电话</dt><dd>${esc(ZC.maskPhone(c.phone))} <span class="hint" style="font-size:11px;color:var(--ink-3)">（已脱敏）</span></dd>
            <dt>账号</dt><dd>${c.acct === '—' ? '未开户' : esc(ZC.maskAcct(c.acct))}</dd>
          </dl>
        </div>
        <div class="card"><h3>敞口</h3>
          <dl class="kv">
            <dt>授信总额</dt><dd><b>${ZC.fmtMoney(c.exposure.credit)}</b></dd>
            <dt>用信余额</dt><dd><b>${ZC.fmtMoney(c.exposure.used)}</b>（${c.exposure.credit ? Math.round(c.exposure.used / c.exposure.credit * 100) : 0}%）</dd>
            <dt>对外担保</dt><dd>${ZC.fmtMoney(c.exposure.guarantee)}</dd>
            ${c.aum != null ? `<dt>AUM</dt><dd>${ZC.fmtMoney(c.aum)}</dd>` : ''}
          </dl>
        </div>
        <div class="card"><h3>在途工单（${orders.filter(o => o.status !== 'DONE').length}）</h3>
          ${orders.slice(0, 4).map(o => `<div style="margin-bottom:6px;font-size:12.5px"><a href="#/order/${o.id}">${esc(o.id)}</a> ${ui.statusBadge(o.status)}<br><span style="color:var(--ink-3)">${esc(o.title.slice(0, 26))}…</span></div>`).join('') || '<div class="empty">无</div>'}
        </div>
      </div>
      <div class="card" style="margin-top:14px">
        <h3>关系图谱
          <span class="hint">点节点可跳转 · 悬停看关系</span>
          <span style="margin-left:auto;display:flex;gap:8px">
            <button class="btn sm ${depth === 1 ? 'primary' : ''}" data-d="1">1 度</button>
            <button class="btn sm ${depth === 2 ? 'primary' : ''}" data-d="2">2 度</button>
            ${inCircle ? '<button class="btn sm danger" id="btn-scan">🔍 顺着担保关系查一圈</button>' : ''}
          </span>
        </h3>
        ${renderGraph(c.id, depth)}
      </div>
      <div class="card" style="margin-top:14px">
        <h3>事件时间轴</h3>
        <ul class="timeline">${events.map(e => `<li><div class="t">${ZC.fmtTime(e.time)}</div><div>${esc(e.text)}</div></li>`).join('') || '<div class="empty">暂无事件</div>'}</ul>
      </div>`;

    ZC.qsa('[data-d]', main).forEach(b => b.addEventListener('click', () => { ZC._graphDepth = +b.dataset.d; ZC.renderRoute(); }));
    ZC.qsa('.gnode', main).forEach(g => g.addEventListener('click', () => { if (g.dataset.cid !== c.id) ZC.nav('/customer/' + g.dataset.cid); }));

    const scanBtn = ZC.qs('#btn-scan', main);
    if (scanBtn) scanBtn.addEventListener('click', async () => {
      scanBtn.disabled = true; scanBtn.textContent = '⏳ 沿担保链扫描中…';
      const created = await ZC.engine.relatedScan(c.id, ['guarantee']);
      ui.toast(`关联排查完成：圈内 ${created.length} 家主体已自动生成排查工单`, 'ok');
      await ui.modal('🔍 关联排查结果', `
        <p>以 <b>${esc(c.name)}</b> 为风险源，沿<b>担保关系</b>扫描 2 度，命中 ${created.length} 家关联主体，已批量生成排查工单：</p>
        ${ui.table(['工单', '客户', '等级'], created.map(o => ({ href: '/order/' + o.id, cells: [o.id, esc((ZC.store.customer(o.customerId) || {}).name), ui.levelBadge(o.level)] })))}
        <p style="color:var(--ink-3);font-size:12px">这是"单点风险变成面上排查"——只有营销风控共用一张关系图谱才能做到。</p>`,
        [{ text: '去风控工作台查看', value: 'go', primary: true }, { text: '留在本页', value: null }]).then(v => { if (v === 'go') ZC.nav('/risk'); else ZC.renderRoute(); });
      ZC.renderSidebar();
    });
  });
})(window.ZC);
