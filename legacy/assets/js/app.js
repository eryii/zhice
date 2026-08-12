/* 智策 · 应用启动：主题、导航、路由、SLA 巡检 */
(function (ZC) {
  'use strict';

  /* ---------- 主题 ---------- */
  const savedTheme = ZC.store.state.theme;
  if (savedTheme) document.documentElement.setAttribute('data-theme', savedTheme);
  document.getElementById('btn-theme').addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    const isDark = cur ? cur === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
    const next = isDark ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    ZC.store.state.theme = next; ZC.store.save();
  });

  /* ---------- 移动端侧栏 ---------- */
  const sidebar = document.getElementById('sidebar');
  const mask = document.getElementById('sidebar-mask');
  document.getElementById('btn-menu').addEventListener('click', () => {
    sidebar.classList.toggle('open');
    mask.classList.toggle('show', sidebar.classList.contains('open'));
  });
  mask.addEventListener('click', () => { sidebar.classList.remove('open'); mask.classList.remove('show'); });
  sidebar.addEventListener('click', e => {
    if (e.target.closest('.nav-item')) { sidebar.classList.remove('open'); mask.classList.remove('show'); }
  });

  /* ---------- 悬浮演示控制台 ---------- */
  document.getElementById('btn-console').addEventListener('click', () => ZC.nav('/console'));

  /* ---------- SLA 超时三级升级巡检（走虚拟时钟） ---------- */
  ZC.checkEscalation = function () {
    const now = ZC.clock.now();
    let n = 0;
    ZC.store.state.orders.forEach(o => {
      if (['NEW', 'WORKING'].includes(o.status) && o.slaDue && o.slaDue < now && o.engine === 'rk' && !o._autoEsc) {
        o.status = 'ESCALATED'; o._autoEsc = true; o.escalated = (o.escalated || 0) + 1;
        o.timeline.push({ time: now, text: 'SLA 超时，系统自动升级至主管（第 ' + o.escalated + ' 级）' });
        ZC.store.state.inbox.unshift({ id: ZC.uid('msg'), to: 'wang', channel: 'todo', title: '【督办】' + o.id + ' SLA 超时升级', body: o.title, orderId: o.id, time: now, receipt: 'sent' });
        n++;
      }
    });
    if (n) {
      ZC.store.save();
      ZC.ui.toast('⏰ ' + n + ' 条工单 SLA 超时，已自动升级并推送督办', 'err');
      ZC.renderRoute(); ZC.renderSidebar();
    }
  };
  setInterval(() => { if (ZC.clock.speed() > 1) ZC.checkEscalation(); }, 4000);

  /* ---------- 联动提示 ---------- */
  ZC.on('linkage:brake', d => {
    const c = ZC.store.customer(d.customer);
    ZC.ui.toast(`🛑 双擎联动：${c ? c.name : d.customer} 红色风险命中，已冻结在途营销工单 ${d.count} 条`, 'err');
  });

  /* ---------- 路由启动 ---------- */
  window.addEventListener('hashchange', () => { ZC.renderRoute(); ZC.renderSidebar(); });
  ZC.on('state:reset', () => { ZC.renderSidebar(); ZC.renderRoleSwitch(); });

  ZC.renderRoleSwitch();
  ZC.renderSidebar();
  if (!location.hash) location.hash = '#/dashboard';
  ZC.renderRoute();
})(window.ZC);
