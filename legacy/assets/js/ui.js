/* 智策 · UI 组件与路由基座 */
(function (ZC) {
  'use strict';
  const esc = ZC.esc;

  /* ---------- 小组件 ---------- */
  ZC.ui = {};

  ZC.ui.badge = (text, cls) => `<span class="badge ${cls || ''}">${esc(text)}</span>`;
  ZC.ui.levelBadge = lv => ZC.ui.badge(lv + '级', ZC.LEVEL_BADGE[lv] || 'gray');
  ZC.ui.statusBadge = st => {
    const m = ZC.ORDER_STATUS[st] || { label: st, cls: 'gray' };
    return ZC.ui.badge(m.label, m.cls);
  };
  ZC.ui.engineBadge = e => e === 'mk' ? ZC.ui.badge('营销', 'blue') : ZC.ui.badge('风控', 'orange');
  ZC.ui.skillStatusBadge = st => {
    const map = { draft: ['草稿', 'gray'], eval: ['评测中', 'yellow'], canary: ['灰度', 'orange'], active: ['生效', 'green'], deprecated: ['已下线', 'gray'] };
    const m = map[st] || [st, 'gray'];
    return ZC.ui.badge(m[0], m[1]);
  };

  ZC.ui.table = function (headers, rows, opts) {
    opts = opts || {};
    let html = `<div class="table-wrap"><table class="tbl"><thead><tr>`;
    headers.forEach(h => html += `<th>${h}</th>`);
    html += `</tr></thead><tbody>`;
    if (!rows.length) html += `<tr><td colspan="${headers.length}"><div class="empty">${opts.empty || '暂无数据'}</div></td></tr>`;
    rows.forEach(r => {
      html += `<tr ${r.href ? `class="clickable" data-href="${r.href}"` : ''}>`;
      r.cells.forEach(c => html += `<td>${c}</td>`);
      html += `</tr>`;
    });
    html += `</tbody></table></div>`;
    return html;
  };

  ZC.ui.toast = function (msg, kind) {
    const root = document.getElementById('toast-root');
    const el = ZC.h(`<div class="toast ${kind || ''}">${esc(msg)}</div>`);
    root.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  };

  ZC.ui.modal = function (title, bodyHtml, buttons) {
    return new Promise(resolve => {
      const root = document.getElementById('modal-root');
      const btns = (buttons || [{ text: '关闭', value: null }]).map((b, i) =>
        `<button class="btn ${b.primary ? 'primary' : ''}" data-mv="${i}">${esc(b.text)}</button>`).join('');
      const mask = ZC.h(`<div class="modal-mask"><div class="modal"><h3>${esc(title)}</h3><div class="modal-body">${bodyHtml}</div><div class="modal-foot">${btns}</div></div></div>`);
      root.appendChild(mask);
      mask.addEventListener('click', e => {
        if (e.target === mask) { mask.remove(); resolve(null); return; }
        const b = e.target.closest('[data-mv]');
        if (b) {
          const def = (buttons || [{ text: '关闭', value: null }])[+b.dataset.mv];
          if (def.keep) { resolve({ value: def.value, root: mask }); return; }
          mask.remove(); resolve(def.value);
        }
      });
    });
  };
  ZC.ui.confirm = (title, body) => ZC.ui.modal(title, body, [{ text: '取消', value: false }, { text: '确认', value: true, primary: true }]);

  ZC.ui.kpi = function (label, value, opts) {
    opts = opts || {};
    let deltaHtml = '';
    if (opts.delta != null) {
      const up = opts.delta >= 0;
      const goodDir = opts.invert ? !up : up;
      deltaHtml = `<div class="delta ${goodDir ? 'up' : 'down'}">${up ? '▲' : '▼'} ${Math.abs(opts.delta)}${opts.deltaUnit || '%'} 较上周</div>`;
    }
    const spark = opts.spark ? ZC.charts.spark(opts.spark, { color: opts.color || 'var(--s1)' }) : '';
    return `<div class="card kpi"><div class="label">${esc(label)}</div><div class="value">${value}</div>${deltaHtml}${spark}</div>`;
  };

  /* ---------- 路由 ---------- */
  const routes = [];
  ZC.route = function (pattern, handler) {
    // pattern 形如 '/order/:id'
    const keys = [];
    const rx = new RegExp('^' + pattern.replace(/:[^/]+/g, m => { keys.push(m.slice(1)); return '([^/]+)'; }) + '$');
    routes.push({ rx, keys, handler });
  };
  ZC.nav = hash => { location.hash = '#' + hash; };
  ZC.currentHash = () => (location.hash || '#/dashboard').slice(1);

  // 页面级事件监听：每次路由渲染前自动注销上个页面注册的监听
  let pageOffs = [];
  ZC.onPage = function (ev, fn) { pageOffs.push(ZC.on(ev, fn)); };

  ZC.renderRoute = function () {
    const hash = ZC.currentHash();
    const main = document.getElementById('main');
    pageOffs.forEach(f => f()); pageOffs = [];
    for (const r of routes) {
      const m = hash.match(r.rx);
      if (m) {
        const params = {};
        r.keys.forEach((k, i) => params[k] = decodeURIComponent(m[i + 1]));
        try { r.handler(main, params); } catch (e) {
          console.error(e);
          main.innerHTML = `<div class="card"><h3>页面出错了</h3><pre class="code">${esc(e.stack || e)}</pre>
            <button class="btn" onclick="ZC.store.reset();location.reload()">重置演示数据</button></div>`;
        }
        ZC.emit('route:done', hash);
        return;
      }
    }
    main.innerHTML = `<div class="card"><div class="empty">页面不存在：${esc(hash)} <br><br><a href="#/dashboard">返回驾驶舱</a></div></div>`;
  };

  /* 行点击跳转（表格通用） */
  document.addEventListener('click', e => {
    const tr = e.target.closest('tr[data-href]');
    if (tr && !e.target.closest('a,button')) ZC.nav(tr.dataset.href);
    const kc = e.target.closest('.kcard[data-href]');
    if (kc && !e.target.closest('button')) ZC.nav(kc.dataset.href);
  });

  /* ---------- 导航结构 ---------- */
  ZC.NAV = [
    { group: 'home', title: '总览', items: [{ hash: '/dashboard', icon: '🧭', label: '双擎驾驶舱' }] },
    { group: 'work', title: '工作台', items: [
      { hash: '/marketing', icon: '🟢', label: '营销工作台' },
      { hash: '/risk', icon: '🔴', label: '风控工作台' },
    ]},
    { group: 'mine', title: '我的', items: [
      { hash: '/orders', icon: '📋', label: '我的工单', cnt: () => ZC.store.myOrders(ZC.store.state.role, 'todo').length },
      { hash: '/inbox', icon: '📨', label: '我的收件箱', cnt: () => ZC.store.unreadCount(ZC.store.state.role) },
    ]},
    { group: 'cust', title: '客户', items: [{ hash: '/customers', icon: '🏢', label: '客户 360' }] },
    { group: 'intel', title: '智能中心', items: [
      { hash: '/canvas', icon: '🤖', label: '智能体编排' },
      { hash: '/skills', icon: '🧬', label: 'Skill 治理' },
      { hash: '/evals', icon: '📏', label: '评测中心' },
      { hash: '/guardrails', icon: '⚖️', label: '合规检查' },
    ]},
    { group: 'ops', title: '运营', items: [
      { hash: '/scenes', icon: '🗂️', label: '场景中心' },
      { hash: '/scheduler', icon: '⏰', label: '调度中心' },
    ]},
    { group: 'sys', title: '运维', items: [
      { hash: '/runs', icon: '📜', label: '运行台账' },
      { hash: '/audit', icon: '🔏', label: '审计流水' },
      { hash: '/console', icon: '🎬', label: '演示控制台' },
    ]},
  ];

  ZC.renderSidebar = function () {
    const sb = document.getElementById('sidebar');
    const role = ZC.store.state.role;
    const allowed = ZC.SEED.ROLE_MENUS[role] || [];
    const cur = ZC.currentHash();
    let html = '';
    ZC.NAV.forEach(g => {
      if (!allowed.includes(g.group)) return;
      html += `<div class="nav-group"><div class="nav-group-title">${g.title}</div>`;
      g.items.forEach(it => {
        const cnt = it.cnt ? it.cnt() : 0;
        const active = cur === it.hash || cur.startsWith(it.hash + '/');
        html += `<a class="nav-item ${active ? 'active' : ''}" href="#${it.hash}">
          <span>${it.icon}</span><span>${it.label}</span>${cnt ? `<span class="cnt">${cnt}</span>` : ''}</a>`;
      });
      html += `</div>`;
    });
    sb.innerHTML = html;
  };

  ZC.renderRoleSwitch = function () {
    const box = document.getElementById('role-switch');
    const opts = ZC.SEED.ROLES.map(r =>
      `<option value="${r.id}" ${r.id === ZC.store.state.role ? 'selected' : ''}>${r.icon} ${r.name} · ${r.title}</option>`).join('');
    box.innerHTML = `<select id="role-select" title="身份切换">${opts}</select>`;
    document.getElementById('role-select').addEventListener('change', e => {
      ZC.store.setRole(e.target.value);
      const r = ZC.store.role();
      ZC.ui.toast(`已切换身份：${r.name}（${r.title}）`, 'ok');
      // 若当前页对该角色不可见则回驾驶舱
      const allowed = ZC.SEED.ROLE_MENUS[r.id];
      const cur = ZC.currentHash();
      const group = ZC.NAV.find(g => g.items.some(it => cur === it.hash || cur.startsWith(it.hash + '/')));
      if (group && !allowed.includes(group.group)) ZC.nav('/dashboard');
      else { ZC.renderSidebar(); ZC.renderRoute(); }
    });
  };
})(window.ZC);
