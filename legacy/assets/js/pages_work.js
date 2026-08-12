/* 智策 · 页面：营销工作台 / 风控工作台 / 我的工单 / 收件箱 */
(function (ZC) {
  'use strict';
  const esc = ZC.esc, ui = ZC.ui;

  function orderRow(o) {
    const c = ZC.store.customer(o.customerId);
    const sla = o.slaDue && ['NEW', 'WORKING', 'ESCALATED'].includes(o.status) ? ZC.fmtCountdown(o.slaDue) : null;
    return {
      href: '/order/' + o.id,
      cells: [
        `<b>${esc(o.id)}</b><br><span style="color:var(--ink-3);font-size:11.5px">${esc(o.scene)}</span>`,
        c ? `<a href="#/customer/${c.id}">${esc(c.name)}</a>` : '—',
        esc(o.aiSummary || '').slice(0, 46) + '…',
        ui.levelBadge(o.level) + ' ' + ui.statusBadge(o.status),
        sla ? `<span class="sla-count ${sla.cls}">${sla.text}</span>` : '—',
        o.value ? ZC.fmtMoney(o.value) + (o.prob ? `<br><span style="color:var(--ink-3);font-size:11px">成功率 ${(o.prob * 100).toFixed(0)}%</span>` : '') : '—',
      ],
    };
  }
  const HEADERS = ['工单 / 场景', '客户', 'AI 摘要', '等级 / 状态', 'SLA', '预估价值'];

  /* ---------- 营销工作台 ---------- */
  ZC.route('/marketing', function (main) {
    const view = ZC._mkView || 'list';
    const orders = ZC.store.state.orders.filter(o => o.engine === 'mk');
    const cols = [['NEW', '待跟进'], ['WORKING', '跟进中'], ['DONE', '已转化/办结'], ['FROZEN', '已冻结']];
    let body;
    if (view === 'list') {
      body = ui.table(HEADERS, orders.map(orderRow), { empty: '暂无商机工单' });
    } else {
      body = `<div class="kanban">` + cols.map(([stKey, label]) => {
        const items = orders.filter(o => o.status === stKey);
        return `<div class="kanban-col"><h4>${label}<span>${items.length}</span></h4>` + items.map(o => {
          const c = ZC.store.customer(o.customerId);
          return `<div class="kcard" data-href="/order/${o.id}">
            <div class="t">${esc(c ? c.name : o.title)}</div>
            <div class="m">${esc(o.scene)} · ${o.value ? ZC.fmtMoney(o.value) : ''} ${o.prob ? '· ' + (o.prob * 100).toFixed(0) + '%' : ''}</div>
            <div class="m">${esc((o.aiSummary || '').slice(0, 32))}…</div>
            ${stKey === 'NEW' ? `<button class="btn sm" data-claim="${o.id}" style="margin-top:6px">认领</button>` : ''}
          </div>`;
        }).join('') + `</div>`;
      }).join('') + `</div>`;
    }
    main.innerHTML = `
      <div class="page-head"><h2>🟢 营销工作台</h2><span class="sub">MK-* 场景 · ${orders.length} 条</span>
        <div class="spacer"></div>
        <button class="btn sm ${view === 'list' ? 'primary' : ''}" data-v="list">列表</button>
        <button class="btn sm ${view === 'kanban' ? 'primary' : ''}" data-v="kanban">看板</button>
      </div>
      <div class="card">${body}</div>`;
    ZC.qsa('[data-v]', main).forEach(b => b.addEventListener('click', () => { ZC._mkView = b.dataset.v; ZC.renderRoute(); }));
    ZC.qsa('[data-claim]', main).forEach(b => b.addEventListener('click', e => {
      e.stopPropagation();
      const o = ZC.store.order(b.dataset.claim);
      o.status = 'WORKING';
      o.timeline.push({ time: ZC.clock.now(), text: ZC.store.role().name + ' 认领工单' });
      ZC.store.audit(ZC.store.role().name, '认领工单', o.id);
      ui.toast('已认领 ' + o.id, 'ok');
      ZC.renderRoute();
    }));
  });

  /* ---------- 风控工作台 ---------- */
  ZC.route('/risk', function (main) {
    const stage = ZC._rkStage || 'all';
    let orders = ZC.store.state.orders.filter(o => o.engine === 'rk');
    const stages = ['贷前', '贷中', '贷后', '合规', '通道'];
    if (stage !== 'all') orders = orders.filter(o => (ZC.store.scene(o.scene) || {}).stage === stage);
    orders = orders.slice().sort((a, b) => {
      const act = o => ['NEW', 'WORKING', 'ESCALATED'].includes(o.status) ? 0 : 1;
      return act(a) - act(b) || (a.slaDue || 9e15) - (b.slaDue || 9e15);
    });
    main.innerHTML = `
      <div class="page-head"><h2>🔴 风控工作台</h2><span class="sub">RK-* 场景 · 按 SLA 倒计时排序</span></div>
      <div class="chip-row" style="margin-bottom:12px">
        <span class="chip ${stage === 'all' ? 'on' : ''}" data-s="all">全部</span>
        ${stages.map(s => `<span class="chip ${stage === s ? 'on' : ''}" data-s="${s}">${s}</span>`).join('')}
      </div>
      <div class="card">${ui.table(['工单 / 场景', '客户', 'AI 摘要', '等级 / 状态', 'SLA', '敞口'],
        orders.map(o => { const r = orderRow(o); r.cells[5] = (ZC.store.customer(o.customerId) || { exposure: { used: 0 } }).exposure ? ZC.fmtMoney((ZC.store.customer(o.customerId) || { exposure: { used: 0 } }).exposure.used) : '—'; return r; }),
        { empty: '本周期段暂无风险工单' })}</div>`;
    ZC.qsa('[data-s]', main).forEach(c => c.addEventListener('click', () => { ZC._rkStage = c.dataset.s; ZC.renderRoute(); }));
  });

  /* ---------- 我的工单 ---------- */
  ZC.route('/orders', function (main) {
    const kind = ZC._myKind || 'todo';
    const role = ZC.store.state.role;
    const kinds = [['todo', '待我处理'], ['created', '我参与'], ['done', '我已办结']];
    let orders;
    if (kind === 'todo') orders = ZC.store.myOrders(role, 'todo');
    else if (kind === 'done') orders = ZC.store.myOrders(role, 'done');
    else orders = ZC.store.state.orders.filter(o => o.assignee === role);
    main.innerHTML = `
      <div class="page-head"><h2>📋 我的工单</h2><span class="sub">当前身份：${esc(ZC.store.role().name)}</span></div>
      <div class="tabs">${kinds.map(([k, l]) => `<button class="tab ${kind === k ? 'active' : ''}" data-k="${k}">${l}（${k === 'todo' ? ZC.store.myOrders(role, 'todo').length : k === 'done' ? ZC.store.myOrders(role, 'done').length : ZC.store.state.orders.filter(o => o.assignee === role).length}）</button>`).join('')}</div>
      <div class="card">${ui.table(HEADERS, orders.map(orderRow), { empty: '当前身份没有此类工单，试试右上角切换身份' })}</div>`;
    ZC.qsa('[data-k]', main).forEach(t => t.addEventListener('click', () => { ZC._myKind = t.dataset.k; ZC.renderRoute(); }));
  });

  /* ---------- 收件箱 ---------- */
  const CH_ICON = { todo: '📌', mail: '✉️', imsg: '📢', workorder: '📋' };
  const CH_NAME = { todo: '待办', mail: '邮件', imsg: '信息号', workorder: '工单' };
  const RECEIPT_STEPS = ['sent', 'delivered', 'read', 'clicked'];
  const RECEIPT_NAME = { sent: '发送', delivered: '送达', read: '已读', clicked: '已点击' };

  ZC.route('/inbox', function (main) {
    const role = ZC.store.state.role;
    const ch = ZC._inboxCh || 'all';
    let msgs = ZC.store.state.inbox.filter(m => m.to === role);
    if (ch !== 'all') msgs = msgs.filter(m => m.channel === ch);
    msgs = msgs.slice().sort((a, b) => b.time - a.time);
    main.innerHTML = `
      <div class="page-head"><h2>📨 我的收件箱</h2><span class="sub">${esc(ZC.store.role().name)} · 信息号 / 邮件 / 待办三渠道聚合</span></div>
      <div class="chip-row" style="margin-bottom:12px">
        <span class="chip ${ch === 'all' ? 'on' : ''}" data-c="all">全部</span>
        ${Object.keys(CH_NAME).filter(k => k !== 'workorder').map(k => `<span class="chip ${ch === k ? 'on' : ''}" data-c="${k}">${CH_ICON[k]} ${CH_NAME[k]}</span>`).join('')}
      </div>
      <div class="card">
        ${msgs.length ? msgs.map(m => {
          const stepIdx = RECEIPT_STEPS.indexOf(m.receipt);
          return `<div class="inbox-item" data-mid="${m.id}" ${m.orderId ? `data-oid="${m.orderId}"` : ''}>
            <div class="ch">${CH_ICON[m.channel] || '📄'}</div>
            <div class="bd">
              <div class="ti">${esc(m.title)} ${stepIdx < 2 ? '<span class="badge red" style="font-size:10px">新</span>' : ''}</div>
              <div class="pv">${esc(m.body || '')}</div>
              <div class="receipt-steps">${RECEIPT_STEPS.map((s, i) => `<span class="${i <= stepIdx ? 'on' : ''}">${RECEIPT_NAME[s]}</span>`).join('')}
                <span style="background:none">${ZC.fmtAgo(m.time)}</span></div>
            </div>
          </div>`;
        }).join('') : '<div class="empty">当前身份此渠道暂无消息</div>'}
      </div>`;
    ZC.qsa('[data-c]', main).forEach(c => c.addEventListener('click', () => { ZC._inboxCh = c.dataset.c; ZC.renderRoute(); }));
    ZC.qsa('.inbox-item', main).forEach(it => it.addEventListener('click', () => {
      const m = ZC.store.state.inbox.find(x => x.id === it.dataset.mid);
      if (m) { m.receipt = m.orderId ? 'clicked' : 'read'; ZC.store.save(); }
      if (it.dataset.oid) ZC.nav('/order/' + it.dataset.oid); else ZC.renderRoute();
      ZC.renderSidebar();
    }));
  });

  // 收件箱回执实时刷新
  ZC.on('inbox:update', () => { if (ZC.currentHash() === '/inbox') ZC.renderRoute(); ZC.renderSidebar(); });
})(window.ZC);
