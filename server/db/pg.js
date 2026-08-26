/* 工小策 · Postgres 连接
 *
 * 服务端用属主角色直连，不走 PostgREST：
 *   · 递归 CTE、事务、批量 upsert 这些服务端真正需要的能力，PostgREST 给不了
 *   · 属主不受 RLS 约束。RLS 那套 anon 策略是为「浏览器直连数据库」准备的，
 *     服务端是可信的一侧，不需要再被自己的策略挡一道
 *
 * 行 ↔ 领域对象的映射直接复用 core/db/repo.js 导出的 map，浏览器与服务端
 * 共用一份，不维护两套字段对照。
 */
import pg from 'pg';
import { config } from '../config.js';

// 湖表里的金额是 numeric，pg 默认按字符串返回以免精度丢失；
// 这套演示数据的量级用 Number 完全够，直接转掉，省得每个调用点都 Number()
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (v) => (v == null ? null : Number(v)));
// bigint 同理
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => (v == null ? null : Number(v)));

let pool = null;

export function getPool() {
  if (!pool) {
    pool = new pg.Pool(config.pg);
    pool.on('error', (e) => console.error('[pg] 空闲连接出错:', e.message));
  }
  return pool;
}

export async function query(text, params) {
  const res = await getPool().query(text, params);
  return res.rows;
}

/** 单值查询，取第一行第一列 */
export async function scalar(text, params) {
  const rows = await query(text, params);
  if (!rows.length) return null;
  return Object.values(rows[0])[0];
}

export async function withTx(fn) {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    const out = await fn(client);
    await client.query('commit');
    return out;
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    client.release();
  }
}

export async function ping() {
  const t0 = Date.now();
  await query('select 1');
  return Date.now() - t0;
}

/** 表是否已建好——建表脚本由 docker-entrypoint-initdb.d 在首次启动时跑 */
export async function schemaReady() {
  const n = await scalar(
    `select count(*) from information_schema.tables
      where table_schema = 'public' and table_name in
      ('app_orders','app_runs','app_inbox','app_audit','lake_customers','lake_relations')`,
  );
  return Number(n) === 6;
}

/* 后加的列：建表脚本挂在 initdb 目录，只在数据卷为空时跑一次，
   已经建过库的安装不会重放。所以后续加列走这里，幂等，启动时补一遍。 */
export async function ensureColumns() {
  await query('alter table app_orders add column if not exists signal_level text');
}

export async function close() {
  if (pool) { await pool.end(); pool = null; }
}
