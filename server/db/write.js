/* 工小策 · 批量写入的 SQL 拼装
 *
 * 两个调用方共用这一份：引擎自己的脏行写回（server/state.js）和浏览器打过来的
 * 批量写入（server/routes/data.js）。冲突列取自 tables.js 的主键登记，
 * 调用方只管给行。
 */
import { TABLES } from './tables.js';
import { query } from './pg.js';

/* 一条语句的参数上限是 65535。按最宽的表（app_orders 二十来列）算，
   500 行也只有一万出头，留足余量。 */
const CHUNK = 500;

/* node-pg 把 JS 数组一律序列化成 Postgres 的数组字面量 `{a,b}`。
 * 这对 text[] 列（squad / tags / reason_codes / scene_codes）正是要的，
 * 但 jsonb 列拿到 `{...}` 会直接报 invalid input syntax for type json——
 * app_orders.timeline、app_runs.spans、app_skills.versions 都是数组型 jsonb，
 * 走这条路径的写入会整批失败。
 *
 * 所以下沉一次 information_schema 查询，把 json / jsonb 列记下来，
 * 绑参前对这些列显式 JSON.stringify。用查库而不是手写一张列名表，是因为
 * 手写的那张表会和 schema.sql 各改各的，漂了也没人发现。 */
let jsonCols = null;

export async function ensureColumnTypes() {
  if (jsonCols) return jsonCols;
  const rows = await query(
    `select table_name, column_name from information_schema.columns
      where table_schema = 'public' and data_type in ('json', 'jsonb')`,
  );
  jsonCols = new Set(rows.map((r) => `${r.table_name}.${r.column_name}`));
  return jsonCols;
}

/** 测试与重建用：丢掉缓存，下次写入重新查 */
export function resetColumnTypes() {
  jsonCols = null;
}

function bind(table, col, value) {
  if (value === undefined) return null;
  if (value === null) return null;
  // 已经是字符串就原样交给 Postgres，它自己会解析成 json
  if (jsonCols?.has(`${table}.${col}`) && typeof value !== 'string') {
    return JSON.stringify(value);
  }
  return value;
}

/* upsert 的一个坑：同一批里出现两条相同主键，Postgres 会整批报
 * "ON CONFLICT DO UPDATE command cannot affect row a second time"。
 * 上游本该保证唯一，这里再兜一道，免得一个 ID 模板写重就整批数据丢掉。 */
function dedupeByPk(rows, pk, table) {
  const seen = new Set();
  const out = [];
  let dropped = 0;
  rows.forEach((r) => {
    const k = pk.map((c) => r[c]).join('|');
    if (seen.has(k)) { dropped += 1; return; }
    seen.add(k);
    out.push(r);
  });
  if (dropped) console.warn(`[pg] ${table} 批内主键重复，已去重 ${dropped} 行`);
  return out;
}

/** 把一批行拼成一条多值 insert。列顺序以第一行为准，所有行按同一顺序取值。 */
export function buildInsert(table, rows, { upsert = true } = {}) {
  const cols = Object.keys(rows[0]);
  const params = [];
  const tuples = rows.map((row) => {
    const slots = cols.map((c) => {
      params.push(bind(table, c, row[c]));
      return `$${params.length}`;
    });
    return `(${slots.join(',')})`;
  });
  const quoted = cols.map((c) => `"${c}"`).join(',');
  let tail = '';
  const pk = TABLES[table]?.pk;
  if (upsert && pk) {
    const setters = cols.filter((c) => !pk.includes(c))
      .map((c) => `"${c}" = excluded."${c}"`).join(', ');
    tail = ` on conflict (${pk.map((c) => `"${c}"`).join(',')}) do `
      + (setters ? `update set ${setters}` : 'nothing');
  }
  return {
    sql: `insert into ${table} (${quoted}) values ${tuples.join(',')}${tail}`,
    params,
  };
}

/** 分批写入并等待完成。所有写路径都走这里，列类型缓存也在这里保证已就绪。 */
export async function writeRows(table, rows, mode = 'upsert') {
  await ensureColumnTypes();
  const pk = TABLES[table]?.pk;
  const upsert = mode === 'upsert' && !!pk;
  const list = upsert ? dedupeByPk(rows, pk, table) : rows;
  for (let i = 0; i < list.length; i += CHUNK) {
    const { sql, params } = buildInsert(table, list.slice(i, i + CHUNK), { upsert });
    // eslint-disable-next-line no-await-in-loop
    await query(sql, params);
  }
  return list.length;
}
