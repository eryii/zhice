/* 工小策 · 仓储层（第四个端口：数据源）
 *
 * 设计取舍：不把页面改成异步。
 * 本地 Postgres 镜像库是**记录系统**，内存里的 store 是**工作集**：
 *   · 连上库 → 一次性把各表拉进内存（300 客户 / 数千行，一次几百 KB）
 *   · 页面照旧同步读内存，所有既有代码不用动
 *   · 写操作先落内存（界面立刻响应），再异步推库；推失败只提示不回滚，
 *     演示中服务挂了也能继续跑完
 *
 * 这一层只认 HTTP：SQL 全在服务端（server/routes/data.js），浏览器手里没有
 * 数据库口令。行 ↔ 对象的映射留在这里，服务端复用同一份 map。
 *
 */
import { apiGet, apiPost } from './client.js';
import { getState, store } from '../store.js';
import { emit } from '../bus.js';
import { orgIdByName, userIdByName, profile } from '../org.js';

/* 数据源不再可切换：工小策的记录系统就是工小数的库，没有第二个选项。
   原来有个「本地（localStorage）」模式，它的存在理由是「断网也能演示」——
   但那意味着客户与线索取自内置种子、写入不落库，演示的其实是另一个系统。
   与其维护两套语义，不如只留一条真路径：连不上就明说连不上。 */
export const isRemote = () => true;

/* ============================================================
 * 行 ↔ 领域对象 的映射
 * 库里用 snake_case 与 timestamptz，内存里用 camelCase 与毫秒数
 * ============================================================ */
const ms = (t) => (t ? new Date(t).getTime() : null);
const iso = (t) => (t ? new Date(t).toISOString() : null);

const map = {
  customer: {
    fromRow: (r) => ({
      id: r.id, name: r.name, type: r.type, industry: r.industry, rating: r.rating,
      // 湖表只有机构名与经理姓名（文本），这里解析成组织表里的 id，
      // 数据范围过滤全靠 orgId / managerId，解析不出来就等于这条记录谁也看不见
      org: r.org, manager: r.manager || null,
      orgId: orgIdByName(r.org), managerId: userIdByName(r.manager),
      exposure: { credit: Number(r.credit) || 0, used: Number(r.used) || 0, guarantee: Number(r.guarantee) || 0 },
      aum: r.aum == null ? undefined : Number(r.aum),
      phone: r.phone, acct: r.acct, regYear: r.reg_year, tags: r.tags || [],
    }),
    toRow: (c) => ({
      id: c.id, name: c.name, type: c.type, industry: c.industry, rating: c.rating,
      org: c.org, manager: c.manager || profile(c.managerId)?.name || null,
      credit: c.exposure.credit, used: c.exposure.used, guarantee: c.exposure.guarantee,
      aum: c.aum ?? null, phone: c.phone, acct: c.acct, reg_year: c.regYear, tags: c.tags,
    }),
  },
  edge: {
    fromRow: (r) => ({ a: r.a, b: r.b, type: r.type, label: r.label, mutual: r.mutual }),
  },
  order: {
    fromRow: (r) => ({
      id: r.id, scene: r.scene, engine: r.engine, customerId: r.customer_id,
      title: r.title, level: r.level, status: r.status, assignee: r.assignee,
      createdAt: ms(r.created_at), slaDue: ms(r.sla_due),
      aiSummary: r.ai_summary, analysis: r.analysis, advice: r.advice,
      runId: r.run_id, humanReview: r.human_review, adopted: r.adopted,
      feedback: r.feedback, result: r.result, escalated: r.escalated,
      value: r.value == null ? null : Number(r.value),
      prob: r.prob == null ? null : Number(r.prob),
      timeline: (r.timeline || []).map((t) => ({ ...t, time: ms(t.time) || t.time })),
      signalId: r.signal_id, signalLevel: r.signal_level,
      mergedSignals: r.merged_signals || [],
    }),
    toRow: (o) => ({
      id: o.id, scene: o.scene, engine: o.engine, customer_id: o.customerId,
      title: o.title, level: o.level, status: o.status, assignee: o.assignee,
      created_at: iso(o.createdAt), sla_due: iso(o.slaDue),
      ai_summary: o.aiSummary, analysis: o.analysis ?? null, advice: o.advice ?? null,
      run_id: o.runId ?? null, human_review: !!o.humanReview, adopted: !!o.adopted,
      feedback: o.feedback ?? null, result: o.result ?? null, escalated: o.escalated || 0,
      value: o.value ?? null, prob: o.prob ?? null,
      timeline: (o.timeline || []).map((t) => ({ ...t, time: iso(t.time) })),
      signal_id: o.signalId ?? null, signal_level: o.signalLevel ?? null,
      merged_signals: o.mergedSignals ?? [],
      updated_at: new Date().toISOString(),
    }),
  },
  run: {
    fromRow: (r) => ({
      id: r.id, scene: r.scene, engine: r.engine, time: ms(r.ts),
      skillVersion: r.skill_version, source: r.source, status: r.status,
      durMs: r.dur_ms, counts: r.counts || { signals: 0, orders: 0, delivered: 0 },
      degraded: r.degraded, guardrails: r.guardrails, scenario: r.scenario,
      spans: r.spans, historical: r.historical,
    }),
    toRow: (r) => ({
      id: r.id, scene: r.scene, engine: r.engine, ts: iso(r.time),
      skill_version: r.skillVersion, source: r.source, status: r.status,
      dur_ms: r.durMs, counts: r.counts, degraded: !!r.degraded,
      guardrails: r.guardrails || 0, scenario: r.scenario,
      spans: r.spans ?? null, historical: !!r.historical,
    }),
  },
  msg: {
    fromRow: (r) => ({
      id: r.id, to: r.to, channel: r.channel, title: r.title, body: r.body,
      orderId: r.order_id, time: ms(r.ts), receipt: r.receipt,
    }),
    toRow: (m) => ({
      id: m.id, to: m.to, channel: m.channel, title: m.title, body: m.body,
      order_id: m.orderId ?? null, ts: iso(m.time), receipt: m.receipt,
    }),
  },
  audit: {
    fromRow: (r) => ({ time: ms(r.ts), who: r.who, action: r.action, detail: r.detail }),
    toRow: (a) => ({ ts: iso(a.time), who: a.who, action: a.action, detail: a.detail }),
  },
  hit: {
    fromRow: (r) => ({ time: ms(r.ts), rule: r.rule, scene: r.scene, detail: r.detail, action: r.action }),
    toRow: (h) => ({ ts: iso(h.time), rule: h.rule, scene: h.scene, detail: h.detail, action: h.action, run_id: h.runId ?? null }),
  },
  scene: {
    fromRow: (r) => ({
      code: r.code, name: r.name, engine: r.engine, stage: r.stage,
      signal: r.signal, action: r.action, impl: r.impl, squad: r.squad,
      sla: r.sla, cron: r.cron, channel: r.channel || undefined,
      silent: r.silent, brake: r.brake, intervention: r.intervention || undefined,
      leadRule: r.lead_rule || undefined,
      // flow / owner 等后加的字段走 extra，避免每次 hydrate 把节点配置抹掉
      ...(r.extra || {}),
    }),
    toRow: (s) => ({
      code: s.code, name: s.name, engine: s.engine, stage: s.stage,
      signal: s.signal, action: s.action, impl: !!s.impl, squad: s.squad || [],
      sla: s.sla ?? null, cron: s.cron ?? null, channel: s.channel ?? null,
      silent: !!s.silent, brake: !!s.brake, intervention: s.intervention ?? null,
      lead_rule: s.leadRule ?? null,
      /* extra 装后加的字段，避免每次 hydrate 把它们抹掉。
         去掉了两个死字段：wizardScript 是早先「断网也能演示」留下的假信号，
         引擎领不到信号现在直接抛 NO_SIGNAL，没人读它；flow 在流水线改成
         固定形态之后也没人读了，节点配置搬到了 nodeConfig（按节点类型索引）。 */
      extra: {
        nodeConfig: s.nodeConfig, precheck: s.precheck, wizard: s.wizard,
        owner: s.owner, createdBy: s.createdBy, createdAt: s.createdAt,
      },
    }),
  },
  skill: {
    fromRow: (r) => ({ id: r.id, scene: r.scene, active: r.active, versions: r.versions, evals: [] }),
    toRow: (k) => ({ id: k.id, scene: k.scene, active: k.active, versions: k.versions }),
  },
  evalCase: {
    fromRow: (r) => ({ id: r.id, skill: r.skill, name: r.name, input: r.input, expect: r.expect, from: r.from }),
    toRow: (e) => ({ id: e.id, skill: e.skill, name: e.name, input: e.input, expect: e.expect, from: e.from }),
  },
};

/* ============================================================
 * 拉取：把库里的数据装进内存工作集
 * ============================================================ */
/* 排序列走服务端的白名单（order=），一条 select 全量返回，不用翻页 */
const fetchAll = (table, order) =>
  apiGet(`/api/db/rows/${table}${order ? `?order=${order}` : ''}`);

/** 从镜像库全量水合内存 store。返回各表行数。 */
export async function hydrate(onProgress) {
  const step = (name) => onProgress && onProgress(name);
  const st = getState();

  step('客户主数据');
  const [customers, relations] = await Promise.all([
    fetchAll('lake_customers'),
    fetchAll('lake_relations'),
  ]);

  step('平台配置');
  const [scenes, skills, evals] = await Promise.all([
    fetchAll('app_scenes'),
    fetchAll('app_skills'),
    fetchAll('app_evals'),
  ]);

  step('业务数据');
  const [orders, runs, inbox, audit, hits] = await Promise.all([
    fetchAll('app_orders', 'created_at'),
    fetchAll('app_runs', 'ts'),
    fetchAll('app_inbox', 'ts'),
    fetchAll('app_audit', 'ts'),
    fetchAll('app_guardrail_hits', 'ts'),
  ]);

  // 库里没有的配置就保留本地的，避免把界面拉空
  if (customers.length) st.customers = customers.map(map.customer.fromRow);
  if (relations.length) st.edges = relations.map(map.edge.fromRow);
  if (scenes.length) st.scenes = scenes.map(map.scene.fromRow);
  if (skills.length) st.skills = skills.map(map.skill.fromRow);

  st.orders = orders.map(map.order.fromRow).sort((a, b) => b.createdAt - a.createdAt);
  st.runs = runs.map(map.run.fromRow).sort((a, b) => b.time - a.time);
  st.inbox = inbox.map(map.msg.fromRow).sort((a, b) => b.time - a.time);
  st.audit = audit.map(map.audit.fromRow).sort((a, b) => b.time - a.time);
  st.guardrailHits = hits.map(map.hit.fromRow).sort((a, b) => b.time - a.time);
  if (evals.length) st.evals = evals.map(map.evalCase.fromRow);

  // 计数器要跳过库里已有的最大号，否则新工单会撞 ID
  const maxNum = (arr, re) => arr.reduce((m, x) => {
    const g = re.exec(x.id || '');
    return g ? Math.max(m, Number(g[1])) : m;
  }, 0);
  st.counters.order = Math.max(st.counters.order, maxNum(st.orders, /WO-2608(\d+)/) + 1);
  st.counters.run = Math.max(st.counters.run, maxNum(st.runs, /RUN-(\d+)/) + 1);

  store.save();
  step('完成');
  emit('repo:hydrated', {
    customers: st.customers.length,
    orders: st.orders.length,
    runs: st.runs.length,
  });

  return {
    lake_customers: customers.length,
    lake_relations: relations.length,
    app_orders: orders.length,
    app_runs: runs.length,
    app_inbox: inbox.length,
    app_audit: audit.length,
  };
}

/* ============================================================
 * 写回：内存已经改好了，这里只负责推库（失败不阻断界面）
 * ============================================================ */
/* 后台推送，不 await：界面已经更新完了，推库慢一点没关系。
 * onFail 把这批行退回"待同步"，下次变更时重试。 */
/* 即发即忘，但把 promise 还回去：调用方（sync 的 flushNow）需要能等到本批写完。
   catch 链本身也返回，所以等待方拿到的永远是 resolved——单条失败不该让整批的
   等待挂掉，失败的行已经从 shipped 里摘掉，下一轮会重推。 */
function bg(promise, what, onFail) {
  return promise.catch((e) => {
    console.warn(`[repo] ${what} 推送失败：${e.message}`);
    if (onFail) onFail();
    emit('repo:error', { what, message: e.message });
  });
}

/* mode 默认 upsert；自增主键表（审计、合规命中）没有可冲突的业务键，只能 insert */
const writeRows = (table, rows, mode) =>
  apiPost(`/api/db/rows/${table}`, { rows, mode: mode || 'upsert' });

function push(table, rows, what, onFail) {
  if (!rows.length) return null;
  return bg(writeRows(table, rows), what, onFail);
}

function append(table, rows, what, onFail) {
  if (!rows.length) return null;
  return bg(writeRows(table, rows, 'insert'), what, onFail);
}

export const pushOrder = (o, f) => push('app_orders', [map.order.toRow(o)], '工单', f);
export const pushOrders = (list, f) => push('app_orders', list.map(map.order.toRow), '工单批量', f);
export const pushRun = (r, f) => push('app_runs', [map.run.toRow(r)], '推送台账', f);
export const pushMessage = (m, f) => push('app_inbox', [map.msg.toRow(m)], '收件箱', f);
export const pushAudit = (a, f) => append('app_audit', [map.audit.toRow(a)], '审计', f);
export const pushGuardrailHits = (h, f) => append('app_guardrail_hits', h.map(map.hit.toRow), '合规命中', f);
export const pushSkill = (k, f) => push('app_skills', [map.skill.toRow(k)], 'Skill', f);
export const pushScene = (sc, f) => push('app_scenes', [map.scene.toRow(sc)], '场景', f);
export const pushEval = (e, f) => push('app_evals', [map.evalCase.toRow(e)], '评测用例', f);

/* ============================================================
 * 感知：从信号事实表里领一条未消费的信号
 * 这是「从工小数（行内数据湖与用数平台）拿数据」的落点——不再读写死的剧本
 * ============================================================ */
/* 行 → 信号对象。claim 与 peek 共用，两条路径拿到的形状必须一致，
   否则试运行看到的字段和正式跑的不是一回事。 */
function toSignal(sig) {
  if (!sig) return null;
  return {
    id: sig.id,
    customer: sig.customer_id,
    // 并单要按场景说清「这条是哪件事」，claimSignal 单条时调用方本来就知道场景，
    // 所以以前没映射；claimRelatedSignals 领的是跨场景的，必须带上
    scene: sig.scene_code,
    level: sig.level,
    title: sig.title,
    detail: sig.detail,
    source: sig.source,
    occurredAt: ms(sig.occurred_at),
    score: sig.score,
    reasonCodes: sig.reason_codes || [],
    model: sig.model,
    modelVersion: sig.model_version,
    modelFeatures: sig.features || {},
    ...(sig.payload || {}),
  };
}

export async function claimSignal(sceneCode, customerId) {
  // 挑选与标记已消费在服务端是一条语句，两个并发的场景执行不会领到同一条
  return toSignal(await apiPost('/api/db/signals/claim', { scene: sceneCode, customerId }));
}

/** 队列头：全场景里分数最高的一条未消费信号。只看不领 */
export async function peekTopSignal(scenes) {
  return toSignal(await apiPost('/api/db/signals/top', { scenes }));
}

/** 领走同一客户名下其余未消费的信号，交给同一次研判。consume=false 时只看不领 */
export async function claimRelatedSignals(customerId, excludeId, consume = true) {
  if (!customerId) return [];
  const rows = await apiPost('/api/db/signals/related', { customerId, excludeId, consume });
  return (Array.isArray(rows) ? rows : []).map(toSignal).filter(Boolean);
}

/** 看一条但不领走——试运行用 */
export async function peekSignal(sceneCode, customerId) {
  return toSignal(await apiPost('/api/db/signals/peek', { scene: sceneCode, customerId }));
}

/* ---------- 日更作业 ---------- */
export const lakeStatus = () => apiGet('/api/lake/status');
export const runLakeDaily = () => apiPost('/api/lake/daily');

/** 工小数里各场景还剩多少条未消费信号 */
export const signalBacklog = () => apiGet('/api/db/signals/backlog');

/* ============================================================
 * 造数：把工小数生成好的湖数据批量写进库
 * ============================================================ */
/* 服务端一条 insert 的参数有上限，也不该一次收几十 MB 的 body，
   所以按批发；批内的主键去重与 on conflict 由服务端负责。 */
const CHUNK = 500;

async function writeChunked(table, rows, onProgress, label, mode = 'upsert') {
  for (let i = 0; i < rows.length; i += CHUNK) {
    // eslint-disable-next-line no-await-in-loop
    await writeRows(table, rows.slice(i, i + CHUNK), mode);
    onProgress && onProgress(label, Math.min(i + CHUNK, rows.length), rows.length);
  }
}

/** 按给定顺序清表——外键都是 on delete cascade，先子表后主表更可预期 */
const truncate = (tables) => apiPost('/api/db/truncate', { tables });

/** 清空湖侧三张主表（不动 app_* 的平台数据） */
export const truncateLake = () => truncate(['lake_signals', 'lake_relations', 'lake_customers']);

/** 清空平台侧产生的业务数据（保留场景与 Skill 配置） */
export const truncateApp = () =>
  truncate(['app_orders', 'app_runs', 'app_inbox', 'app_guardrail_hits', 'app_audit']);

export const truncateFacts = () => truncate([
  'lake_txn_daily', 'lake_repayment', 'lake_collateral',
  'lake_filings', 'lake_news', 'lake_features',
]);

/* ---------- 原始事实 / 特征 / 线索 / 模型登记 ---------- */

export async function writeFacts(facts, onProgress) {
  await writeChunked('lake_txn_daily', facts.txn, onProgress, '逐日流水');
  await writeChunked('lake_repayment',
    facts.repayment.map(({ customer_id, due_date, due_amt, paid_amt, paid_date, overdue_days, source }) =>
      ({ customer_id, due_date, due_amt, paid_amt, paid_date, overdue_days, source })),
    onProgress, '还款记录', 'insert');
  await writeChunked('lake_collateral',
    facts.collateral.map(({ customer_id, collateral_id, name, valuation_date, value, ltv, status }) =>
      ({ customer_id, collateral_id, name, valuation_date, value, ltv, status })),
    onProgress, '押品估值', 'insert');
  await writeChunked('lake_filings',
    facts.filings.map(({ customer_id, filing_date, type, title, amount, severity }) =>
      ({ customer_id, filing_date, type, title, amount, severity })),
    onProgress, '工商司法', 'insert');
  await writeChunked('lake_news',
    facts.news.map(({ customer_id, published_at, source, title, sentiment, relevance }) =>
      ({ customer_id, published_at, source, title, sentiment, relevance })),
    onProgress, '舆情原文', 'insert');
}

export const writeFeatures = (rows, onProgress) =>
  writeChunked('lake_features', rows, onProgress, '特征宽表');

export const writeLeads = (leads, onProgress) =>
  writeChunked('lake_signals', leads, onProgress, '模型线索');

export const writeModels = (models, onProgress) =>
  writeChunked('lake_models', models, onProgress, '模型登记');

export async function writeLake(lake, onProgress) {
  /* 只写表里真有的列。生成器产出的对象还带 orgId / managerId——那是内存里
     由机构名与经理姓名反查出来的派生字段（见 map.customer.fromRow），
     不是 lake_customers 的列，直接塞进去会整批报
     column "orgId" of relation "lake_customers" does not exist。 */
  await writeChunked('lake_customers', lake.customers.map((c) => ({
    id: c.id, name: c.name, type: c.type, industry: c.industry, rating: c.rating,
    org: c.org, manager: c.manager, credit: c.credit, used: c.used,
    guarantee: c.guarantee, aum: c.aum ?? null, phone: c.phone, acct: c.acct,
    reg_year: c.reg_year, tags: c.tags,
  })), onProgress, '客户主数据');
  // 关系表主键是自增的，没有业务唯一键可 upsert，前面已经清空了，直接 insert
  await writeChunked('lake_relations',
    lake.relations.map(({ a, b, type, label, mutual, amount }) => ({ a, b, type, label, mutual, amount })),
    onProgress, '关系图谱', 'insert');
  await writeChunked('lake_signals', lake.signals, onProgress, '信号事实表');
}

/* ---------- 读回（模型页要用，量大所以按需拉） ---------- */

export async function fetchFacts() {
  const [txn, repayment, collateral, filings, news] = await Promise.all([
    fetchAll('lake_txn_daily'),
    fetchAll('lake_repayment'),
    fetchAll('lake_collateral'),
    fetchAll('lake_filings'),
    fetchAll('lake_news'),
  ]);
  return { txn, repayment, collateral, filings, news };
}

export const fetchFeatures = () => fetchAll('lake_features');
export const fetchModels = () => fetchAll('lake_models');
export const fetchLeads = (limit = 200) => apiGet(`/api/db/leads?limit=${limit}`);

/** 湖里的客户名录（工小数的模型页要把客户号显示成名字，它不走内存 store） */
export const fetchLakeCustomers = () => fetchAll('lake_customers');

/** 取当前湖里的客户号集合——LLM 造信号时用来约束外键 */
export const fetchCustomerIds = () => apiGet('/api/db/customer-ids');

/** LLM 造数专用：往指定湖表增量写入若干行（upsert，主键冲突覆盖） */
export async function appendLakeRows(table, rows, onProgress) {
  if (!rows.length) return;
  await writeChunked(table, rows, onProgress, table);
}

/** 首次连接时把本地的场景 / Skill / 评测用例配置推上去 */
export async function seedAppConfig(onProgress) {
  const st = getState();
  await writeChunked('app_scenes', st.scenes.map(map.scene.toRow), onProgress, '场景注册表');
  await writeChunked('app_skills', st.skills.map(map.skill.toRow), onProgress, 'Skill');
  await writeChunked('app_evals', st.evals.map(map.evalCase.toRow), onProgress, '评测用例');
}

export { map };
