/* 工小策 · 服务端工作集
 *
 * 沿用浏览器那套「Postgres 是记录系统，内存是工作集」的分工：
 *   启动时把各表拉进 core/store.js 的那个 state 单例，引擎照旧同步读内存；
 *   写操作先落内存（引擎立刻能继续），再由 db/sync.js 的脏行 diff 批量推库。
 *
 * 与浏览器唯一的差别是最后一步——浏览器走 supabase-js，这里走 pg 直连。
 * 行↔对象的映射复用 repo.js 导出的 map，不维护第二套字段对照。
 */
import { getState, store } from '../src/core/store.js';
import { emit } from '../src/core/bus.js';
import { map } from '../src/core/db/repo.js';
import { configureSync, markAllShipped, startSync } from '../src/core/db/sync.js';
import { query } from './db/pg.js';

/* ---------- 载入 ---------- */

const fetchAll = (table, orderCol) =>
  query(`select * from ${table}${orderCol ? ` order by ${orderCol} desc` : ''}`);

export async function bootState() {
  const st = getState();

  const [customers, relations, scenes, skills, evals,
    orders, runs, inbox, audit, hits] = await Promise.all([
    fetchAll('lake_customers'),
    fetchAll('lake_relations'),
    fetchAll('app_scenes'),
    fetchAll('app_skills'),
    fetchAll('app_evals'),
    fetchAll('app_orders', 'created_at'),
    fetchAll('app_runs', 'ts'),
    fetchAll('app_inbox', 'ts'),
    fetchAll('app_audit', 'ts'),
    fetchAll('app_guardrail_hits', 'ts'),
  ]);

  // 库里没有的就保留 seed 里的，避免空库把界面拉成一片白
  if (customers.length) st.customers = customers.map(map.customer.fromRow);
  if (relations.length) st.edges = relations.map(map.edge.fromRow);
  if (scenes.length) st.scenes = scenes.map(map.scene.fromRow);
  if (skills.length) st.skills = skills.map(map.skill.fromRow);
  if (evals.length) st.evals = evals.map(map.evalCase.fromRow);

  st.orders = orders.map(map.order.fromRow).sort((a, b) => b.createdAt - a.createdAt);
  st.runs = runs.map(map.run.fromRow).sort((a, b) => b.time - a.time);
  st.inbox = inbox.map(map.msg.fromRow).sort((a, b) => b.time - a.time);
  st.audit = audit.map(map.audit.fromRow).sort((a, b) => b.time - a.time);
  st.guardrailHits = hits.map(map.hit.fromRow).sort((a, b) => b.time - a.time);

  // 计数器跳过库里已有的最大号，否则新工单会撞 ID
  const maxNum = (arr, re) => arr.reduce((m, x) => {
    const g = re.exec(x.id || '');
    return g ? Math.max(m, Number(g[1])) : m;
  }, 0);
  st.counters.order = Math.max(st.counters.order, maxNum(st.orders, /WO-2608(\d+)/) + 1);
  st.counters.run = Math.max(st.counters.run, maxNum(st.runs, /RUN-(\d+)/) + 1);

  // 先把刚拉下来的整体记为「已推送」，再挂同步，否则会原样推回去一遍
  configureSync({ writer: pgWriter, gate: () => true });
  markAllShipped();
  startSync();

  emit('repo:hydrated', { customers: st.customers.length, orders: st.orders.length });

  return {
    customers: st.customers.length,
    edges: st.edges.length,
    orders: st.orders.length,
    runs: st.runs.length,
    inbox: st.inbox.length,
  };
}

/* ---------- 写回 ---------- */

/** 把一批行拼成一条多值 upsert。列顺序以第一行为准，所有行按同一顺序取值。 */
function buildUpsert(table, rows, conflict) {
  const cols = Object.keys(rows[0]);
  const params = [];
  const tuples = rows.map((row) => {
    const slots = cols.map((c) => {
      params.push(row[c] === undefined ? null : row[c]);
      return `$${params.length}`;
    });
    return `(${slots.join(',')})`;
  });
  const setters = cols.filter((c) => c !== conflict)
    .map((c) => `"${c}" = excluded."${c}"`).join(', ');
  const sql = `insert into ${table} (${cols.map((c) => `"${c}"`).join(',')})
    values ${tuples.join(',')}
    on conflict (${conflict}) do ${setters ? `update set ${setters}` : 'nothing'}`;
  return { sql, params };
}

/** 后台推库：失败只记日志并回退脏标记，不阻断引擎——跟浏览器侧同一套取舍 */
function bg(promise, what, onFail) {
  promise.catch((e) => {
    console.warn(`[pg] ${what} 写回失败：${e.message}`);
    if (onFail) onFail();
    emit('repo:error', { what, message: e.message });
  });
}

function upsert(table, rows, conflict, what, onFail) {
  if (!rows.length) return;
  const { sql, params } = buildUpsert(table, rows, conflict);
  bg(query(sql, params), what, onFail);
}

/** 审计与合规命中没有主键，只增不改，重复行靠内容去重（sync.js 已经做过一层） */
function insertOnly(table, rows, what, onFail) {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]);
  const params = [];
  const tuples = rows.map((row) => {
    const slots = cols.map((c) => { params.push(row[c] ?? null); return `$${params.length}`; });
    return `(${slots.join(',')})`;
  });
  const sql = `insert into ${table} (${cols.map((c) => `"${c}"`).join(',')}) values ${tuples.join(',')}`;
  bg(query(sql, params), what, onFail);
}

export const pgWriter = {
  pushOrder: (o, f) => upsert('app_orders', [map.order.toRow(o)], 'id', '工单', f),
  pushOrders: (list, f) => upsert('app_orders', list.map(map.order.toRow), 'id', '工单', f),
  pushRun: (r, f) => upsert('app_runs', [map.run.toRow(r)], 'id', '推送台账', f),
  pushMessage: (m, f) => upsert('app_inbox', [map.msg.toRow(m)], 'id', '收件箱', f),
  pushAudit: (a, f) => insertOnly('app_audit', [map.audit.toRow(a)], '审计', f),
  pushGuardrailHits: (h, f) => insertOnly('app_guardrail_hits', h.map(map.hit.toRow), '合规命中', f),
  pushSkill: (k, f) => upsert('app_skills', [map.skill.toRow(k)], 'id', 'Skill', f),
  pushScene: (s, f) => upsert('app_scenes', [map.scene.toRow(s)], 'code', '场景', f),
  pushEval: (e, f) => upsert('app_evals', [map.evalCase.toRow(e)], 'id', '评测用例', f),
};

export { getState, store };
