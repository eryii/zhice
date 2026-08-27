/* 工小策 · 状态存储
 * 整份 state 直存 JSON（PRD 1.2：不上 IndexedDB / Service Worker）。
 * 存到哪儿由 env.js 的 kv 决定——浏览器里是 localStorage，服务端是内存，
 * 于是这份文件连同 engine.js 一起可以在 Node 里原样跑。
 *
 * React 桥接方式：state 仍是一个可变对象，引擎照旧原地改；
 * 每次 save() 递增 version 并通知订阅者，组件通过 useStore() 订阅 version 重渲染。
 * 这样 engine.js 完全不需要认识 React，PRD 1.3 第 1 条的分层约束得以保留。
 */
import { useSyncExternalStore } from 'react';
import * as SEED from './seed.js';
import { emit, uid } from './bus.js';
import { visible, profile, sceneOwner } from './org.js';
import { kv } from './env.js';


const KEY = 'zhice-state-v4';

let state = null;
let version = 0;
const listeners = new Set();

/* ---------- 默认设置（全部集中在「设置」页管理） ---------- */
/* 默认按生产形态跑：数据源走本地 Postgres 镜像库、模型走真实端点。
   只有数据本身是造的（工小数造的湖数据 + 少量种子），机制一律真跑。
   本地模式与 mock 端口保留为可手动切换的降级选项，不再是默认。

   两处例外，原因是「还没有真实现」而不是「选择用 mock」：
     delivery  浏览器端没有可调的消息网关，real 分支目前是空的
   graph 曾经也在这个列表里（内存 BFS），Neo4j 接上之后已经切成默认 real——
   担保圈多跳遍历走真实 Cypher，不再是内存里的广度优先。 */
export const DEFAULT_SETTINGS = {
  theme: 'system',
  density: 'default',
  motion: 'normal',
  ports: { model: 'real', graph: 'real', delivery: 'mock' },
};

/* ---------- 初始业务数据（预置历史，让系统一打开就是"运行中"的） ---------- */
function buildInitialState() {
  const now = Date.now();
  const H = 3600e3;
  const D = 86400e3;
  const st = {
    role: 'wang',
    settings: JSON.parse(JSON.stringify(DEFAULT_SETTINGS)),
    scenes: JSON.parse(JSON.stringify(SEED.SCENES)),
    skills: JSON.parse(JSON.stringify(SEED.SKILLS)),
    customers: JSON.parse(JSON.stringify(SEED.CUSTOMERS)),
    edges: JSON.parse(JSON.stringify(SEED.EDGES)),
    signals: [],
    orders: [],
    runs: [],
    inbox: [],
    audit: [],
    evals: [],
    guardrailHits: [],
    counters: { order: 100, run: 500, sig: 300 },
    feedbackStats: { useful: 14, useless: 3 },
  };
  SEED.SKILLS.forEach((sk) => (sk.evals || []).forEach((e) => st.evals.push({ ...e, skill: sk.scene })));

  const oid = () => `WO-2608${st.counters.order++}`;
  const tl = (steps) => steps.map((s) => ({ time: s[0], text: s[1] }));

  st.orders.push(
    {
      id: oid(), scene: 'MK-02', engine: 'mk', customerId: 'C023',
      title: '迅达精密机械 · 新增供应链对手方开户拓展', level: '绿', status: 'DONE', assignee: 'liu', orgId: 'SB-GX',
      createdAt: now - 6 * D, slaDue: now - 3 * D, value: 500, prob: 0.62,
      aiSummary: '核心企业中核装备新增应付对手，建议携供应链保理方案上门',
      adopted: true, result: '已开户并叙作保理 300 万',
      timeline: tl([[now - 6 * D, 'AI 推送生成工单'], [now - 6 * D + 2 * H, '张明认领'], [now - 4 * D, '完成上门拜访'], [now - 3 * D, '办结：开户成功']]),
    },
    {
      id: oid(), scene: 'MK-07', engine: 'mk', customerId: 'C012',
      title: '星辰置业 · 项目贷款利率重定价商机', level: '绿', status: 'WORKING', assignee: 'zhang', orgId: 'SB-CD',
      createdAt: now - 2 * D, slaDue: now + 1 * D, value: 8000, prob: 0.45,
      aiSummary: '在途项目贷 2.4 亿临近重定价窗口，他行报价活跃，建议主动提交方案',
      adopted: false,
      timeline: tl([[now - 2 * D, 'AI 推送生成工单'], [now - 2 * D + 3 * H, '张明认领']]),
    },
    {
      id: oid(), scene: 'MK-01', engine: 'mk', customerId: 'C031',
      title: '绿谷生态农业 · 新注册企业开户拓展', level: '绿', status: 'NEW', assignee: 'chen', orgId: null,
      createdAt: now - 8 * H, slaDue: now + 64 * H, value: 200, prob: 0.51,
      aiSummary: '现代农业新注册企业，有涉农补贴代收需求，建议结算+代发切入',
      timeline: tl([[now - 8 * H, 'AI 推送生成工单']]),
    },
    {
      id: oid(), scene: 'MK-07', engine: 'mk', customerId: 'C001',
      title: '宏远建设 · 基建项目银团融资商机', level: '绿', status: 'NEW', assignee: 'zhang', orgId: 'SB-CD',
      createdAt: now - 20 * H, slaDue: now + 28 * H, value: 12000, prob: 0.38,
      aiSummary: '中标市政管廊项目，存在 3.5 亿银团融资需求（注：待风险预检）',
      timeline: tl([[now - 20 * H, 'AI 推送生成工单']]),
    },
    {
      id: oid(), scene: 'RK-04', engine: 'rk', customerId: 'C060',
      title: '海川置地 · 押品评估价下调核查', level: '橙', status: 'WORKING', assignee: 'zhang', orgId: 'SB-CD',
      createdAt: now - 26 * H, slaDue: now - 2 * H, value: 18500, escalated: 1,
      aiSummary: '抵押率 74% 逼近红线，建议 5 个工作日内重估并追加担保',
      timeline: tl([[now - 26 * H, 'AI 推送生成工单'], [now - 20 * H, '张明认领'], [now - 2 * H, 'SLA 超时，升级至支行行长 · 城东支行']]),
    },
    {
      id: oid(), scene: 'RK-07', engine: 'rk', customerId: 'C050',
      title: '天顺纺织 · 逾期 45 天催收核查', level: '橙', status: 'DONE', assignee: 'zhang', orgId: 'SB-CD',
      createdAt: now - 9 * D, slaDue: now - 9 * D + 8 * H,
      aiSummary: '还款来源恶化，建议启动押品查封预登记', result: '已完成现场核查，落实还款计划',
      timeline: tl([[now - 9 * D, 'AI 推送生成工单'], [now - 9 * D + 1 * H, '张明认领'], [now - 8 * D, '办结']]),
    },
    {
      id: oid(), scene: 'MK-09', engine: 'mk', customerId: 'C022',
      title: '东部电力工程 · 9,000 万项目贷到期续作商机', level: '绿', status: 'NEW', assignee: 'zhang', orgId: 'SB-CD',
      createdAt: now - 14 * H, slaDue: now + 58 * H, value: 12000, prob: 0.72,
      aiSummary: '距到期 58 天、36 期零逾期，建议按平续 + 增额 3,000 万提前介入',
      timeline: tl([[now - 14 * H, 'AI 推送生成工单']]),
    },
    {
      id: oid(), scene: 'RK-10', engine: 'rk', customerId: 'C003',
      title: '恒信商贸 · 账户可疑交易线索核查', level: '橙', status: 'WORKING', assignee: 'zhang', orgId: 'SB-CD',
      createdAt: now - 30 * H, slaDue: now - 6 * H, escalated: 1,
      aiSummary: '30 日内 41 笔快进快出、单笔贴近大额上报线，疑似拆分规避，已移交反洗钱岗',
      timeline: tl([[now - 30 * H, 'AI 推送生成工单'], [now - 28 * H, '张明认领'], [now - 6 * H, 'SLA 超时，升级至支行行长 · 城东支行']]),
    },
  );

  st.inbox.push(
    { id: uid('msg'), to: 'zhang', channel: 'todo', title: '【商机】绿谷生态农业开户拓展', body: 'AI 摘要：现代农业新注册企业，建议结算+代发切入', orderId: st.orders[2].id, time: now - 8 * H, receipt: 'read' },
    { id: uid('msg'), to: 'zhang', channel: 'todo', title: '【风险】海川置地押品价值异动', body: '抵押率 74% 逼近红线', orderId: st.orders[4].id, time: now - 26 * H, receipt: 'clicked' },
    { id: uid('msg'), to: 'zhang', channel: 'imsg', title: '【周报】本周新增商机 6 条，转化 2 条', body: '详情见驾驶舱', time: now - 3 * D, receipt: 'read' },
    { id: uid('msg'), to: 'wang', channel: 'workorder', title: '【工单流转】RK-04 海川置地已升级至支行行长', body: '请确认后续处置口径', orderId: st.orders[4].id, time: now - 2 * H, receipt: 'delivered' },
  );

  // 历史运行台账（驱动近 14 天趋势）。生成后统一按时间倒序，
  // 与引擎 unshift 新记录的方向保持一致，台账页拿到的就是有序数组。
  const sceneCodes = [
    'RK-01', 'RK-07', 'RK-04', 'MK-01', 'MK-07', 'RK-09', 'RK-11',
    'RK-03', 'RK-05', 'RK-10', 'MK-02', 'MK-04', 'MK-09', 'MK-10',
  ];
  for (let d = 13; d >= 1; d--) {
    const n = 2 + ((d * 7) % 4);
    for (let i = 0; i < n; i++) {
      const sc = sceneCodes[(d + i * 3) % sceneCodes.length];
      const scene = st.scenes.find((s) => s.code === sc);
      st.runs.push({
        id: `RUN-${st.counters.run++}`, scene: sc, engine: scene.engine,
        time: now - d * D + i * 5 * H,
        skillVersion: (st.skills.find((k) => k.scene === sc) || {}).active || '-',
        source: 'cron', status: 'ok', durMs: 1400 + ((d * i * 331) % 1900),
        counts: { signals: 1 + (i % 3), orders: scene.silent ? 0 : 1 + (i % 2), delivered: 1 + (i % 3) },
        degraded: (d * 13 + i) % 11 === 0, guardrails: (d + i) % 4 === 0 ? 1 : 0,
        spans: null, historical: true,
      });
      if ((d + i) % 4 === 0) {
        st.guardrailHits.push({
          time: now - d * D + i * 5 * H,
          rule: ['mask', 'banned', 'evidence', 'confidence'][(d + i) % 4],
          scene: sc, detail: '（历史数据）', action: '按规则处理',
        });
      }
    }
  }

  st.runs.sort((a, b) => b.time - a.time);

  st.audit.push(
    { time: now - 8 * D, who: '陈蕾', action: 'Skill 发布', detail: 'rk01 v2.1.0 评测通过（总分 89.5 ≥ 86.8），由 Canary 20% 转 Active' },
    { time: now - 6 * D, who: '赵刚', action: '通道配置', detail: '启用邮件通道模板 v3' },
    { time: now - 2 * D, who: '王涛', action: '催办', detail: `对 ${st.orders[4].id} 一键催办` },
  );
  return st;
}

/* ---------- 持久化 ---------- */
/* 落盘裁剪。
   曾经试过在远程模式下把 customers/edges 排除掉（它们在库里有一份），
   但那样会让「load 读到空 → hydrate 填上 → 模块重新求值再 load 一次」这条路径
   把数据读没，界面变成空客户。而且实测 2000 客户全量落盘也只有 808KB，
   离配额还远——省这点空间不值得让状态依赖模块求值次数。所以湖数据照存。

   真正会无界增长的是 runs 里的 span 树，这个必须裁。 */
const KEEP_SPANS = 40;

function persistable() {
  return {
    ...state,
    runs: (state.runs || []).map((r, i) => (i < KEEP_SPANS ? r : { ...r, spans: null })),
  };
}

export function save() {
  try {
    kv.set(KEY, JSON.stringify(persistable()));
  } catch (e) {
    // 配额溢出必须看得见，否则整个会话的改动都会悄悄丢掉
    console.warn('[store] save failed', e);
    emit('store:save-failed', { message: e?.message || String(e) });
  }
  touch();
}

/** 只通知界面重渲染，不落盘（用于高频的动画中间态） */
export function touch() {
  version += 1;
  listeners.forEach((l) => l());
}

function load() {
  try {
    const raw = kv.get(KEY);
    if (raw) {
      state = JSON.parse(raw);
      // 版本兼容：补齐后加的字段，避免老缓存把新功能打瞎
      state.settings = { ...DEFAULT_SETTINGS, ...(state.settings || {}) };
      state.settings.ports = { ...DEFAULT_SETTINGS.ports, ...(state.settings.ports || {}) };
      // 迁移：早期默认是本地 + 全 mock，现已改为生产形态。
      // 只对「从未被显式改过」的旧缓存生效——用 _prodDefaults 标记做一次性迁移，
      // 避免每次启动都把用户手动切回本地的选择覆盖掉。
      if (!state._prodDefaults) {
        state._prodDefaults = true;
        if (state.settings.ports.model === 'mock') state.settings.ports.model = 'real';
        delete state.settings.demoMode;
      }
      // 迁移：数据源不再可切换，历史设置里的 datasource 一律丢弃
      delete state.settings.datasource;
      /* 迁移：图谱端口默认从 mock 改成 real（Neo4j 已接入）。
         只对没被手动改过的旧缓存生效——_graphReal 做一次性标记，
         避免每次启动都把用户手动切回 mock 的选择覆盖掉。 */
      if (!state._graphReal) {
        state._graphReal = true;
        if (state.settings.ports.graph === 'mock') state.settings.ports.graph = 'real';
      }
      /* 收尾僵尸「运行中」：一次推送把 status 置为 running，跑完才改成 ok。
         进程中途退出（关页面、服务重启、常驻调度被 kill）就永久停在 running，
         台账会一直攒这种 0ms 的行，而且「运行中」是个会误导人的状态——
         看的人以为它还在跑。载入时把超过 10 分钟仍 running 的判定为中断。
         阈值取 10 分钟：真实执行最长的一次是模型调用，几十秒量级。 */
      const STALE = 10 * 60e3;
      let swept = 0;
      (state.runs || []).forEach((r) => {
        if (r.status === 'running' && Date.now() - (r.time || 0) > STALE) {
          r.status = 'interrupted';
          swept += 1;
        }
      });
      if (swept) console.info(`[store] ${swept} 条推送在进程退出时未收尾，已标记为中断`);

      /* 迁移：流水线不再可编排，节点配置从 scene.flow[i].config（按位置）
         搬到 scene.nodeConfig（按节点类型）。老缓存里的 flow 搬完就丢——
         留着只会让人以为还能改顺序。取数员/分析员/建议员三个旧类型的配置
         并到 assess 上，它们本来就是同一个节点被拆开的。 */
      const LEGACY_ASSESS = ['collect', 'analyze', 'advise'];
      (state.scenes || []).forEach((sc) => {
        if (Array.isArray(sc.flow) && sc.flow.length) {
          const nodeConfig = { ...(sc.nodeConfig || {}) };
          sc.flow.forEach((n) => {
            if (!n || !n.config || !Object.keys(n.config).length) return;
            const type = LEGACY_ASSESS.includes(n.type) ? 'assess' : n.type;
            nodeConfig[type] = { ...(nodeConfig[type] || {}), ...n.config };
          });
          // 早期版本的等级词表误用「蓝」，与实际的「绿」对不上，
          // 会让所有绿色信号在筛选处被静默丢弃。就地纠正。
          if (nodeConfig.filter && nodeConfig.filter.minLevel === '蓝') nodeConfig.filter.minLevel = '绿';
          sc.nodeConfig = Object.keys(nodeConfig).length ? nodeConfig : undefined;
        }
        delete sc.flow;
        if (sc.intervention && sc.intervention.advise) {
          sc.intervention = { ...sc.intervention, assess: sc.intervention.advise };
          delete sc.intervention.advise;
        }
      });
      ['customers', 'edges', 'signals'].forEach((k) => {
        if (!Array.isArray(state[k])) state[k] = [];
      });
      return;
    }
  } catch (e) {
    console.warn('[store] load failed, rebuilding', e);
  }
  state = buildInitialState();
  save();
}
/** 回落本地模式时重建湖数据——远程模式下它们不落盘，回落后必须补上 */
load();

/* ---------- React 桥接 ---------- */
const subscribe = (l) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** 非 React 的订阅入口（数据库同步用） */
export const subscribeStore = subscribe;
const getVersion = () => version;

/** 订阅整个 store：任何一次 save()/touch() 都会让调用组件重渲染。 */
export function useStore() {
  useSyncExternalStore(subscribe, getVersion, getVersion);
  return state;
}

/** 只读取设置（高频、轻量） */
export function useSettings() {
  useSyncExternalStore(subscribe, getVersion, getVersion);
  return state.settings;
}

export const getState = () => state;

/* ---------- 查询辅助 ---------- */
export const store = {
  get state() { return state; },
  save,
  touch,

  reset() {
    const keepSettings = JSON.parse(JSON.stringify(state.settings));
    kv.remove(KEY);
    state = buildInitialState();
    state.settings = keepSettings; // 重置演示数据不该把用户的主题/动效偏好也抹掉
    save();
    emit('state:reset');
  },

  role() { return profile(state.role) || SEED.ROLES[0]; },
  setRole(id) { state.role = id; save(); emit('role:change', id); },

  setSetting(path, value) {
    const parts = path.split('.');
    let node = state.settings;
    for (let i = 0; i < parts.length - 1; i++) node = node[parts[i]];
    node[parts[parts.length - 1]] = value;
    save();
    emit('settings:change', { path, value });
  },

  scene(code) { return state.scenes.find((s) => s.code === code); },
  skillByScene(code) { return state.skills.find((k) => k.scene === code); },
  skillActiveVersion(code) {
    const sk = this.skillByScene(code);
    return sk ? sk.versions.find((v) => v.version === sk.active) || null : null;
  },
  customer(id) { return state.customers.find((c) => c.id === id); },
  order(id) { return state.orders.find((o) => o.id === id); },
  run(id) { return state.runs.find((r) => r.id === id); },

  ordersOf(custId) { return state.orders.filter((o) => o.customerId === custId); },
  myOrders(roleId, kind) {
    const all = state.orders;
    if (kind === 'todo') return all.filter((o) => o.assignee === roleId && ['NEW', 'WORKING', 'ESCALATED'].includes(o.status));
    if (kind === 'done') return all.filter((o) => o.assignee === roleId && o.status === 'DONE');
    return all.filter((o) => o.assignee === roleId);
  },

  /* 数据范围：工作台看到的是「机构子树 ∩ 条线」交出来的集合，不是全量。
     支行行长与省行部门管理员都能进风控工作台，但看到的行不同。 */
  scopedOrders(roleId, engine) {
    const list = state.orders.filter((o) => !engine || o.engine === engine);
    // 补两个判定所需字段：工单机构（继承客户）与来源场景的归口部门
    return visible(roleId, list.map((o) => ({
      ...o,
      orgId: o.orgId ?? (o.customerId ? (this.customer(o.customerId) || {}).orgId : null),
      ownerPosition: sceneOwner(this.scene(o.scene) || { engine: o.engine }),
    })));
  },
  scopedCustomers(roleId) {
    return visible(roleId, state.customers.map((c) => ({ ...c, managerId: c.managerId })));
  },
  unreadCount(roleId) {
    return state.inbox.filter((m) => m.to === roleId && m.receipt !== 'read' && m.receipt !== 'clicked').length;
  },

  audit(who, action, detail) {
    const entry = { time: Date.now(), who, action, detail };
    state.audit.unshift(entry);
    save();
    emit('audit:new', entry);
  },

  nextOrderId() { return `WO-2608${state.counters.order++}`; },
  nextRunId() { return `RUN-${state.counters.run++}`; },
  nextSigId() { return `SIG-${state.counters.sig++}`; },
};

/* ---------- 展示映射 ---------- */
export const ORDER_STATUS = {
  /* 模型不可用时落这个状态：信号不能凭空消失，但也不该推一张「AI 已研判」
     的空壳单给一线——它有客户、有等级、有 SLA，唯独没有分析，而收件人
     无从分辨。所以留住工单、改派归口运营、不进一线待办。 */
  PENDING_AI: { label: '待研判', color: 'purple' },
  NEW: { label: '待处理', color: 'blue' },
  WORKING: { label: '处理中', color: 'gold' },
  DONE: { label: '已办结', color: 'green' },
  ESCALATED: { label: '已升级', color: 'orange' },
  FROZEN: { label: '已冻结', color: 'red' },
  SILENT: { label: '仅通知', color: 'default' },
};

export const LEVEL_COLOR = { 红: 'red', 橙: 'orange', 黄: 'gold', 绿: 'green' };

/** Skill 生命周期状态机：草稿 → 评测 → 灰度 → 生效 → 下线 */
export const SKILL_LIFECYCLE = {
  draft: { label: '草稿', color: 'default', next: ['eval'] },
  eval: { label: '评测中', color: 'gold', next: ['canary', 'draft'] },
  canary: { label: '灰度', color: 'orange', next: ['active', 'draft'] },
  active: { label: '生效', color: 'green', next: ['deprecated'] },
  deprecated: { label: '已下线', color: 'default', next: ['eval'] },
};
