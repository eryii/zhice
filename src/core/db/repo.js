/* 工小策 · 仓储层（第四个端口：数据源）
 *
 * 设计取舍：不把页面改成异步。
 * Supabase 是**记录系统**，内存里的 store 是**工作集**：
 *   · 连上库 → 一次性把各表拉进内存（300 客户 / 数千行，一次几百 KB）
 *   · 页面照旧同步读内存，所有既有代码不用动
 *   · 写操作先落内存（界面立刻响应），再异步推库；推失败只提示不回滚，
 *     演示中断网也能继续跑完
 *
 * 这一层同时是"本地 / Supabase"的切换点：local 模式完全不碰网络。
 */
import { getClient, isConfigured } from './client.js';
import { getState, store } from '../store.js';
import { emit } from '../bus.js';
import { orgIdByName, userIdByName, profile } from '../org.js';

export const DATASOURCE = { LOCAL: 'local', SUPABASE: 'supabase' };

export const currentSource = () => getState().settings.datasource || DATASOURCE.LOCAL;
export const isRemote = () => currentSource() === DATASOURCE.SUPABASE && isConfigured();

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
      signalId: r.signal_id,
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
      signal_id: o.signalId ?? null,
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
      // flow / owner 等后加的字段走 extra，避免每次 hydrate 把节点配置抹掉
      ...(r.extra || {}),
    }),
    toRow: (s) => ({
      code: s.code, name: s.name, engine: s.engine, stage: s.stage,
      signal: s.signal, action: s.action, impl: !!s.impl, squad: s.squad || [],
      sla: s.sla ?? null, cron: s.cron ?? null, channel: s.channel ?? null,
      silent: !!s.silent, brake: !!s.brake, intervention: s.intervention ?? null,
      extra: {
        wizardScript: s.wizardScript, precheck: s.precheck, wizard: s.wizard,
        flow: s.flow, owner: s.owner, createdBy: s.createdBy, createdAt: s.createdAt,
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
const PAGE = 1000;

async function fetchAll(table, order) {
  const sb = getClient();
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    // eslint-disable-next-line no-await-in-loop
    let q = sb.from(table).select('*').range(from, from + PAGE - 1);
    if (order) q = q.order(order.col, { ascending: !!order.asc });
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await q;
    if (error) throw error;
    rows.push(...data);
    if (data.length < PAGE) break;
  }
  return rows;
}

/** 从 Supabase 全量水合内存 store。返回各表行数。 */
export async function hydrate(onProgress) {
  const step = (name) => onProgress && onProgress(name);
  const st = getState();

  step('客户主数据');
  const customers = await fetchAll('lake_customers');
  const relations = await fetchAll('lake_relations');

  step('平台配置');
  const scenes = await fetchAll('app_scenes');
  const skills = await fetchAll('app_skills');
  const evals = await fetchAll('app_evals');

  step('业务数据');
  const orders = await fetchAll('app_orders', { col: 'created_at' });
  const runs = await fetchAll('app_runs', { col: 'ts' });
  const inbox = await fetchAll('app_inbox', { col: 'ts' });
  const audit = await fetchAll('app_audit', { col: 'ts' });
  const hits = await fetchAll('app_guardrail_hits', { col: 'ts' });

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
/* supabase-js 的查询构造器是 thenable 而不是真 Promise（没有 .catch），
 * 而且**数据库报错时不会 reject**，错误是 resolve 出来的 { data, error }。
 * 所以这里必须先 Promise.resolve 包一层，再显式检查 error——
 * 少任何一步都会把写失败静默吞掉。
 * onFail 用来让调用方把这批行退回"待同步"，下次变更时重试。 */
function bg(query, what, onFail) {
  const fail = (msg) => {
    console.warn(`[repo] ${what} 推送失败：${msg}`);
    if (onFail) onFail();
    emit('repo:error', { what, message: msg });
  };
  Promise.resolve(query).then(
    (res) => { if (res && res.error) fail(res.error.message || JSON.stringify(res.error)); },
    (e) => fail(e?.message || String(e)),
  );
}

export function pushOrder(order, onFail) {
  if (!isRemote()) return;
  bg(getClient().from('app_orders').upsert(map.order.toRow(order)), '工单', onFail);
}

export function pushOrders(orders, onFail) {
  if (!isRemote() || !orders.length) return;
  bg(getClient().from('app_orders').upsert(orders.map(map.order.toRow)), '工单批量', onFail);
}

export function pushRun(run, onFail) {
  if (!isRemote()) return;
  bg(getClient().from('app_runs').upsert(map.run.toRow(run)), '推送台账', onFail);
}

export function pushMessage(msg, onFail) {
  if (!isRemote()) return;
  bg(getClient().from('app_inbox').upsert(map.msg.toRow(msg)), '收件箱', onFail);
}

export function pushAudit(entry, onFail) {
  if (!isRemote()) return;
  bg(getClient().from('app_audit').insert(map.audit.toRow(entry)), '审计', onFail);
}

export function pushGuardrailHits(hits, onFail) {
  if (!isRemote() || !hits.length) return;
  bg(getClient().from('app_guardrail_hits').insert(hits.map(map.hit.toRow)), '合规命中', onFail);
}

export function pushSkill(skill, onFail) {
  if (!isRemote()) return;
  bg(getClient().from('app_skills').upsert(map.skill.toRow(skill)), 'Skill', onFail);
}

export function pushScene(scene, onFail) {
  if (!isRemote()) return;
  bg(getClient().from('app_scenes').upsert(map.scene.toRow(scene)), '场景', onFail);
}

export function pushEval(e, onFail) {
  if (!isRemote()) return;
  bg(getClient().from('app_evals').upsert(map.evalCase.toRow(e)), '评测用例', onFail);
}

/* ============================================================
 * 感知：从信号事实表里捡一条未消费的信号
 * 这是「从工小数（行内数据湖与用数平台）拿数据」的落点——不再读写死的剧本
 * ============================================================ */
export async function claimSignal(sceneCode, customerId) {
  if (!isRemote()) return null;
  const sb = getClient();
  // 按模型分值降序优先，同分或无分再按发生时间倒序：
  // 队列的排序依据是模型输出，而非到达顺序
  let q = sb.from('lake_signals')
    .select('*')
    .eq('scene_code', sceneCode)
    .eq('consumed', false)
    .order('score', { ascending: false, nullsFirst: false })
    .order('occurred_at', { ascending: false })
    .limit(1);
  if (customerId) q = q.eq('customer_id', customerId);

  const { data, error } = await q;
  if (error) throw error;
  if (!data || !data.length) return null;

  const sig = data[0];
  bg(
    sb.from('lake_signals')
      .update({ consumed: true, consumed_at: new Date().toISOString() })
      .eq('id', sig.id),
    '信号消费标记',
  );

  return {
    id: sig.id,
    customer: sig.customer_id,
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

/** 工小数里各场景还剩多少条未消费信号 */
export async function signalBacklog() {
  if (!isConfigured()) return {};
  const sb = getClient();
  const { data, error } = await sb
    .from('lake_signals')
    .select('scene_code')
    .eq('consumed', false)
    .limit(5000);
  if (error) throw error;
  const out = {};
  data.forEach((r) => { out[r.scene_code] = (out[r.scene_code] || 0) + 1; });
  return out;
}

/* ============================================================
 * 造数：把工小数生成好的湖数据批量写进库
 * ============================================================ */
const CHUNK = 500;

/* upsert 的一个坑：同一批里出现两条相同主键，Postgres 会整批报
 * "ON CONFLICT DO UPDATE command cannot affect row a second time"。
 * 上游本该保证唯一，但这里再兜一道，免得一个 ID 模板写重就整批数据丢掉。 */
function dedupeByPk(rows, table) {
  const pk = PK_OF[table];
  if (!pk) return rows;
  const seen = new Set();
  const out = [];
  let dropped = 0;
  rows.forEach((r) => {
    const k = pk.map((c) => r[c]).join('|');
    if (seen.has(k)) { dropped++; return; }
    seen.add(k);
    out.push(r);
  });
  if (dropped) console.warn(`[repo] ${table} 批内主键重复，已去重 ${dropped} 行`);
  return out;
}

const PK_OF = {
  lake_customers: ['id'], lake_signals: ['id'], lake_models: ['id'],
  lake_txn_daily: ['customer_id', 'dt'], lake_features: ['customer_id', 'as_of'],
  app_orders: ['id'], app_runs: ['id'], app_inbox: ['id'],
  app_scenes: ['code'], app_skills: ['id'], app_evals: ['id'],
};

async function insertChunked(table, allRows, onProgress, label, mode = 'upsert') {
  const sb = getClient();
  const rows = mode === 'upsert' ? dedupeByPk(allRows, table) : allRows;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const slice = rows.slice(i, i + CHUNK);
    // eslint-disable-next-line no-await-in-loop
    const { error } = mode === 'insert'
      ? await sb.from(table).insert(slice)
      : await sb.from(table).upsert(slice);
    if (error) throw new Error(`${label} 写入失败：${error.message}${error.hint ? `（${error.hint}）` : ''}`);
    onProgress && onProgress(label, Math.min(i + CHUNK, rows.length), rows.length);
  }
}

/* PostgREST 不允许无条件 DELETE，必须带一个过滤条件。
 * 条件的写法要跟主键类型对上：文本主键用 neq 一个不可能的值，
 * bigserial 主键得用数值比较——拿字符串去比会直接抛
 * invalid input syntax for type bigint。 */
const BIGINT_PK = new Set([
  'lake_relations', 'lake_repayment', 'lake_collateral', 'lake_filings', 'lake_news',
  'app_audit', 'app_guardrail_hits',
]);
// 这两张表没有 id 列，删除条件得换成它们自己的主键列
const NO_ID_PK = { lake_txn_daily: 'customer_id', lake_features: 'customer_id' };

async function deleteAll(table) {
  const sb = getClient();
  const q = sb.from(table).delete();
  const alt = NO_ID_PK[table];
  const { error } = alt
    ? await q.neq(alt, '___never___')
    : BIGINT_PK.has(table)
      ? await q.gt('id', 0)
      : await q.neq('id', '___never___');
  if (error && !/no rows/i.test(error.message)) {
    throw new Error(`清空 ${table} 失败：${error.message}`);
  }
}

/** 清空湖侧三张主表（不动 app_* 的平台数据） */
export async function truncateLake() {
  // 先删子表再删主表：虽然外键是 on delete cascade，显式删更可预期
  for (const t of ['lake_signals', 'lake_relations', 'lake_customers']) {
    // eslint-disable-next-line no-await-in-loop
    await deleteAll(t);
  }
}

/** 清空平台侧产生的业务数据（保留场景与 Skill 配置） */
export async function truncateApp() {
  for (const t of ['app_orders', 'app_runs', 'app_inbox', 'app_guardrail_hits', 'app_audit']) {
    // eslint-disable-next-line no-await-in-loop
    await deleteAll(t);
  }
}

/* ---------- 原始事实 / 特征 / 线索 / 模型登记 ---------- */

export async function writeFacts(facts, onProgress) {
  await insertChunked('lake_txn_daily', facts.txn, onProgress, '逐日流水');
  await insertChunked('lake_repayment',
    facts.repayment.map(({ customer_id, due_date, due_amt, paid_amt, paid_date, overdue_days, source }) =>
      ({ customer_id, due_date, due_amt, paid_amt, paid_date, overdue_days, source })),
    onProgress, '还款记录', 'insert');
  await insertChunked('lake_collateral',
    facts.collateral.map(({ customer_id, collateral_id, name, valuation_date, value, ltv, status }) =>
      ({ customer_id, collateral_id, name, valuation_date, value, ltv, status })),
    onProgress, '押品估值', 'insert');
  await insertChunked('lake_filings',
    facts.filings.map(({ customer_id, filing_date, type, title, amount, severity }) =>
      ({ customer_id, filing_date, type, title, amount, severity })),
    onProgress, '工商司法', 'insert');
  await insertChunked('lake_news',
    facts.news.map(({ customer_id, published_at, source, title, sentiment, relevance }) =>
      ({ customer_id, published_at, source, title, sentiment, relevance })),
    onProgress, '舆情原文', 'insert');
}

export async function writeFeatures(rows, onProgress) {
  await insertChunked('lake_features', rows, onProgress, '特征宽表');
}

export async function writeLeads(leads, onProgress) {
  await insertChunked('lake_signals', leads, onProgress, '模型线索');
}

export async function writeModels(models, onProgress) {
  await insertChunked('lake_models', models, onProgress, '模型登记');
}

export async function truncateFacts() {
  for (const t of ['lake_txn_daily', 'lake_repayment', 'lake_collateral',
    'lake_filings', 'lake_news', 'lake_features']) {
    // eslint-disable-next-line no-await-in-loop
    await deleteAll(t);
  }
}

/** 读回原始事实（模型页要用，量大所以按需拉） */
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

export async function fetchLeads(limit = 200) {
  const sb = getClient();
  const { data, error } = await sb.from('lake_signals')
    .select('*')
    .not('model', 'is', null)
    .order('score', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data;
}

export async function writeLake(lake, onProgress) {
  await insertChunked('lake_customers', lake.customers, onProgress, '客户主数据');
  // 关系表主键是自增的，没有业务唯一键可 upsert，前面已经清空了，直接 insert
  await insertChunked('lake_relations',
    lake.relations.map(({ a, b, type, label, mutual, amount }) => ({ a, b, type, label, mutual, amount })),
    onProgress, '关系图谱', 'insert');
  await insertChunked('lake_signals', lake.signals, onProgress, '信号事实表');
}

/** 湖里的客户名录（工小数 的模型页要把客户号显示成名字，它不走内存 store） */
export const fetchLakeCustomers = () => fetchAll('lake_customers');

/** 取当前湖里的客户号集合——LLM 造信号时用来约束外键 */
export async function fetchCustomerIds() {
  const sb = getClient();
  if (!sb) return [];
  const { data, error } = await sb.from('lake_customers').select('id').limit(2000);
  if (error) throw new Error(error.message);
  return (data || []).map((r) => r.id);
}

/** LLM 造数专用：往指定湖表增量写入若干行（upsert，主键冲突覆盖） */
export async function appendLakeRows(table, rows, onProgress) {
  if (!rows.length) return;
  await insertChunked(table, rows, onProgress, table);
}

/** 首次连接时把本地的场景 / Skill / 评测用例配置推上去 */
export async function seedAppConfig(onProgress) {
  const st = getState();
  await insertChunked('app_scenes', st.scenes.map(map.scene.toRow), onProgress, '场景注册表');
  await insertChunked('app_skills', st.skills.map(map.skill.toRow), onProgress, 'Skill');
  await insertChunked('app_evals', st.evals.map(map.evalCase.toRow), onProgress, '评测用例');
}

export { map };
