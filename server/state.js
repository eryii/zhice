/* 工小策 · 服务端工作集
 *
 * 沿用浏览器那套「Postgres 是记录系统，内存是工作集」的分工：
 *   启动时把各表拉进 core/store.js 的那个 state 单例，引擎照旧同步读内存；
 *   写操作先落内存（引擎立刻能继续），再由 db/sync.js 的脏行 diff 批量推库。
 *
 * 浏览器那侧现在也落到同一个库，只是隔了一层 HTTP（routes/data.js）——
 * 它没有数据库口令，也不该有。这里是服务端自己的写回路径，直连 pg。
 * 行↔对象的映射复用 repo.js 导出的 map，不维护第二套字段对照。
 */
import { getState, store } from '../src/core/store.js';
import { emit } from '../src/core/bus.js';
import { map } from '../src/core/db/repo.js';
import { configureSync, markAllShipped, startSync } from '../src/core/db/sync.js';
import { query } from './db/pg.js';
import { writeRows, ensureColumnTypes } from './db/write.js';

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
  /* 库里 status 仍是 running 的，一定是上次进程没跑完就退出了——本次启动
     不可能有正在执行的推送。留着会让台账攒一堆「运行中」的 0ms 记录，
     而「运行中」会让看的人以为它还在跑。 */
  let stale = 0;
  st.runs.forEach((r) => { if (r.status === 'running') { r.status = 'interrupted'; stale += 1; } });
  if (stale) console.warn(`[state] ${stale} 条推送在上次进程退出时未收尾，已标记为中断`);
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

  // 写回是即发即忘的，拼 SQL 时要用到列类型，先在这儿把它查出来缓存好
  await ensureColumnTypes();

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

/** 后台推库：失败只记日志并回退脏标记，不阻断引擎——跟浏览器侧同一套取舍 */
/* 即发即忘，但把 promise 还回去：调用方（sync 的 flushNow）需要能等到本批写完。
   catch 链本身也返回，所以等待方拿到的永远是 resolved——单条失败不该让整批的
   等待挂掉，失败的行已经从 shipped 里摘掉，下一轮会重推。 */
function bg(promise, what, onFail) {
  return promise.catch((e) => {
    console.warn(`[pg] ${what} 写回失败：${e.message}`);
    if (onFail) onFail();
    emit('repo:error', { what, message: e.message });
  });
}

/* 与浏览器打过来的批量写入共用 writeRows：冲突列取自 db/tables.js 的主键登记
   （有业务主键的 upsert，app_audit / app_guardrail_hits 这种自增主键表只增不改），
   jsonb 列的序列化也在那一层统一处理。 */
function push(table, rows, what, onFail) {
  if (!rows.length) return null;
  return bg(writeRows(table, rows), what, onFail);
}

export const pgWriter = {
  pushOrder: (o, f) => push('app_orders', [map.order.toRow(o)], '工单', f),
  pushOrders: (list, f) => push('app_orders', list.map(map.order.toRow), '工单', f),
  pushRun: (r, f) => push('app_runs', [map.run.toRow(r)], '推送台账', f),
  pushMessage: (m, f) => push('app_inbox', [map.msg.toRow(m)], '收件箱', f),
  pushAudit: (a, f) => push('app_audit', [map.audit.toRow(a)], '审计', f),
  pushGuardrailHits: (h, f) => push('app_guardrail_hits', h.map(map.hit.toRow), '合规命中', f),
  pushSkill: (k, f) => push('app_skills', [map.skill.toRow(k)], 'Skill', f),
  pushScene: (s, f) => push('app_scenes', [map.scene.toRow(s)], '场景', f),
  pushEval: (e, f) => push('app_evals', [map.evalCase.toRow(e)], '评测用例', f),
};

export { getState, store };
