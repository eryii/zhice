/* 智策 · 状态存储：localStorage 持久化 + 初始业务数据生成 + 查询辅助 */
(function (ZC) {
  'use strict';
  const KEY = 'zhice-state-v1';
  const S = ZC.SEED;

  let state = null;

  /* ---------- 初始业务数据（预置一些历史，让页面一打开就"活"） ---------- */
  function buildInitialState() {
    const now = Date.now();
    const H = 3600e3, D = 86400e3;
    const st = {
      role: 'wang',
      theme: null,
      scenes: JSON.parse(JSON.stringify(S.SCENES)),
      skills: JSON.parse(JSON.stringify(S.SKILLS)),
      customers: JSON.parse(JSON.stringify(S.CUSTOMERS)),
      edges: JSON.parse(JSON.stringify(S.EDGES)),
      signals: [], orders: [], runs: [], inbox: [], audit: [], evals: [], guardrailHits: [],
      counters: { order: 100, run: 500, sig: 300 },
      feedbackStats: { useful: 14, useless: 3 },
    };
    S.SKILLS.forEach(sk => (sk.evals || []).forEach(e => st.evals.push({ ...e, skill: sk.scene })));

    const oid = () => 'WO-2608' + (st.counters.order++);
    const addOrder = o => st.orders.push(o);
    const mkTimeline = (o, steps) => steps.map(s => ({ time: s[0], text: s[1] }));

    // 历史工单（营销）
    addOrder({ id: oid(), scene: 'MK-01', engine: 'mk', customerId: 'C023', title: '迅达精密机械 · 新增供应链对手方开户拓展', level: '绿', status: 'DONE', assignee: 'zhang', createdAt: now - 6 * D, slaDue: now - 3 * D, value: 500, prob: 0.62, aiSummary: '核心企业中核装备新增应付对手，建议携供应链保理方案上门', adopted: true, result: '已开户并叙作保理 300 万', timeline: mkTimeline(null, [[now - 6 * D, 'AI 推送生成工单'], [now - 6 * D + 2 * H, '张明认领'], [now - 4 * D, '完成上门拜访'], [now - 3 * D, '办结：开户成功']]) });
    addOrder({ id: oid(), scene: 'MK-07', engine: 'mk', customerId: 'C012', title: '星辰置业 · 项目贷款利率重定价商机', level: '绿', status: 'WORKING', assignee: 'zhang', createdAt: now - 2 * D, slaDue: now + 1 * D, value: 8000, prob: 0.45, aiSummary: '在途项目贷 2.4 亿临近重定价窗口，他行报价活跃，建议主动提交方案', adopted: false, timeline: mkTimeline(null, [[now - 2 * D, 'AI 推送生成工单'], [now - 2 * D + 3 * H, '张明认领']]) });
    addOrder({ id: oid(), scene: 'MK-01', engine: 'mk', customerId: 'C031', title: '绿谷生态农业 · 新注册企业开户拓展', level: '绿', status: 'NEW', assignee: 'zhang', createdAt: now - 8 * H, slaDue: now + 64 * H, value: 200, prob: 0.51, aiSummary: '现代农业新注册企业，有涉农补贴代收需求，建议结算+代发切入', timeline: mkTimeline(null, [[now - 8 * H, 'AI 推送生成工单']]) });
    addOrder({ id: oid(), scene: 'MK-07', engine: 'mk', customerId: 'C001', title: '宏远建设 · 基建项目银团融资商机', level: '绿', status: 'NEW', assignee: 'zhang', createdAt: now - 20 * H, slaDue: now + 28 * H, value: 12000, prob: 0.38, aiSummary: '中标市政管廊项目，存在 3.5 亿银团融资需求（注：待风险预检）', timeline: mkTimeline(null, [[now - 20 * H, 'AI 推送生成工单']]) });
    // 历史工单（风控）
    addOrder({ id: oid(), scene: 'RK-04', engine: 'rk', customerId: 'C060', title: '海川置地 · 押品评估价下调核查', level: '橙', status: 'WORKING', assignee: 'li', createdAt: now - 26 * H, slaDue: now - 2 * H, value: 18500, aiSummary: '抵押率 74% 逼近红线，建议 5 个工作日内重估并追加担保', timeline: mkTimeline(null, [[now - 26 * H, 'AI 推送生成工单'], [now - 20 * H, '李静认领'], [now - 2 * H, 'SLA 超时，升级至主管']]) , escalated: 1 });
    addOrder({ id: oid(), scene: 'RK-07', engine: 'rk', customerId: 'C050', title: '天顺纺织 · 逾期 45 天催收核查', level: '橙', status: 'DONE', assignee: 'li', createdAt: now - 9 * D, slaDue: now - 9 * D + 8 * H, aiSummary: '还款来源恶化，建议启动押品查封预登记', result: '已完成现场核查，落实还款计划', timeline: mkTimeline(null, [[now - 9 * D, 'AI 推送生成工单'], [now - 9 * D + 1 * H, '李静认领'], [now - 8 * D, '办结']]) });

    // 收件箱历史
    st.inbox.push(
      { id: ZC.uid('msg'), to: 'zhang', channel: 'todo', title: '【商机】绿谷生态农业开户拓展', body: 'AI 摘要：现代农业新注册企业，建议结算+代发切入', orderId: st.orders[2].id, time: now - 8 * H, receipt: 'read' },
      { id: ZC.uid('msg'), to: 'li', channel: 'todo', title: '【风险】海川置地押品价值异动', body: '抵押率 74% 逼近红线', orderId: st.orders[4].id, time: now - 26 * H, receipt: 'clicked' },
      { id: ZC.uid('msg'), to: 'zhang', channel: 'imsg', title: '【周报】本周新增商机 6 条，转化 2 条', body: '详情见驾驶舱', time: now - 3 * D, receipt: 'read' },
    );

    // 历史运行台账（近 14 天趋势用）
    const sceneCodes = ['RK-01', 'RK-07', 'RK-04', 'MK-01', 'MK-07', 'RK-09', 'RK-11'];
    for (let d = 13; d >= 1; d--) {
      const n = 2 + ((d * 7) % 4);
      for (let i = 0; i < n; i++) {
        const sc = sceneCodes[(d + i * 3) % sceneCodes.length];
        const scene = st.scenes.find(s => s.code === sc);
        st.runs.push({
          id: 'RUN-' + (st.counters.run++), scene: sc, engine: scene.engine, time: now - d * D + i * 5 * H,
          skillVersion: (st.skills.find(k => k.scene === sc) || {}).active || '-', source: 'cron',
          status: 'ok', durMs: 1400 + ((d * i * 331) % 1900),
          counts: { signals: 1 + (i % 3), orders: scene.silent ? 0 : 1 + (i % 2), delivered: 1 + (i % 3) },
          degraded: (d * 13 + i) % 11 === 0, guardrails: (d + i) % 4 === 0 ? 1 : 0, spans: null, historical: true,
        });
        if ((d + i) % 4 === 0) st.guardrailHits.push({ time: now - d * D + i * 5 * H, rule: ['mask', 'banned', 'evidence', 'confidence'][(d + i) % 4], scene: sc, detail: '（历史数据）', action: '按规则处理' });
      }
    }

    // 审计
    st.audit.push(
      { time: now - 8 * D, who: '陈蕾', action: 'Skill 发布', detail: 'rk01 v2.1.0 评测通过（总分 89.5 ≥ 86.8），由 Canary 20% 转 Active' },
      { time: now - 6 * D, who: '赵刚', action: '通道配置', detail: '启用邮件通道模板 v3' },
      { time: now - 2 * D, who: '王涛', action: '催办', detail: '对 ' + st.orders[4].id + ' 一键催办' },
    );
    return st;
  }

  /* ---------- 持久化 ---------- */
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { console.warn('save failed', e); }
  }
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) { state = JSON.parse(raw); return; }
    } catch (e) { /* fallthrough */ }
    state = buildInitialState();
    save();
  }
  load();

  /* ---------- 对外 API ---------- */
  ZC.store = {
    get state() { return state; },
    save,
    reset() {
      localStorage.removeItem(KEY);
      state = buildInitialState();
      ZC.clock.reset();
      save();
      ZC.emit('state:reset');
    },
    /* 便捷查询 */
    role() { return S.ROLES.find(r => r.id === state.role); },
    setRole(id) { state.role = id; save(); ZC.emit('role:change', id); },
    scene(code) { return state.scenes.find(s => s.code === code); },
    skillByScene(code) { return state.skills.find(k => k.scene === code); },
    skillActiveVersion(code) {
      const sk = this.skillByScene(code);
      if (!sk) return null;
      return sk.versions.find(v => v.version === sk.active) || null;
    },
    customer(id) { return state.customers.find(c => c.id === id); },
    order(id) { return state.orders.find(o => o.id === id); },
    run(id) { return state.runs.find(r => r.id === id); },
    neighbors(custId, types, depth) {
      // 返回 {nodes:Set, edges:[]}，depth 1 或 2
      const nodes = new Set([custId]); const edges = [];
      let frontier = [custId];
      for (let d = 0; d < (depth || 1); d++) {
        const next = [];
        state.edges.forEach(e => {
          if (types && types.length && !types.includes(e.type)) return;
          frontier.forEach(f => {
            if (e.a === f && !nodes.has(e.b)) { nodes.add(e.b); next.push(e.b); if (!edges.includes(e)) edges.push(e); }
            else if (e.b === f && !nodes.has(e.a)) { nodes.add(e.a); next.push(e.a); if (!edges.includes(e)) edges.push(e); }
            else if ((e.a === f || e.b === f) && !edges.includes(e)) edges.push(e);
          });
        });
        frontier = next;
      }
      return { nodes: Array.from(nodes), edges };
    },
    ordersOf(custId) { return state.orders.filter(o => o.customerId === custId); },
    myOrders(roleId, kind) {
      const all = state.orders;
      if (kind === 'todo') return all.filter(o => o.assignee === roleId && ['NEW', 'WORKING', 'ESCALATED'].includes(o.status));
      if (kind === 'done') return all.filter(o => o.assignee === roleId && o.status === 'DONE');
      return all.filter(o => o.assignee === roleId);
    },
    unreadCount(roleId) { return state.inbox.filter(m => m.to === roleId && m.receipt !== 'read' && m.receipt !== 'clicked').length; },
    audit(who, action, detail) {
      state.audit.unshift({ time: ZC.clock.now(), who, action, detail });
      save();
    },
    nextOrderId() { return 'WO-2608' + (state.counters.order++); },
    nextRunId() { return 'RUN-' + (state.counters.run++); },
    nextSigId() { return 'SIG-' + (state.counters.sig++); },
  };

  /* 工单状态展示映射 */
  ZC.ORDER_STATUS = {
    NEW: { label: '待处理', cls: 'blue' },
    WORKING: { label: '处理中', cls: 'yellow' },
    DONE: { label: '已办结', cls: 'green' },
    ESCALATED: { label: '已升级', cls: 'orange' },
    FROZEN: { label: '已冻结', cls: 'red' },
    SILENT: { label: '仅通知', cls: 'gray' },
  };
  ZC.LEVEL_BADGE = { '红': 'red', '橙': 'orange', '黄': 'yellow', '绿': 'green' };
})(window.ZC);
