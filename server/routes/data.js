/* 工小策 · 数据面 HTTP 接口
 *
 * 浏览器侧的仓储层（src/core/db/repo.js）原来直连 Supabase 的 PostgREST，
 * 现在打这一组接口，由服务端用属主角色连本地 Postgres 镜像库。差别不只是
 * 换了个地址：
 *   · 数据库口令与连接串只存在于服务端进程里，前端一个密钥都不需要，
 *     RLS 那套「给浏览器开放 anon 角色」的补偿设计整个不用了
 *   · 领信号可以做成一条带 for update skip locked 的原子语句，
 *     不会出现「读到同一条、两边都领走」
 *   · 清表就是 delete from，不必再迁就 PostgREST「删除必须带过滤条件」的规矩
 *
 * 表名是请求参数，一律经 tables.js 白名单，不接受任意标识符。
 */
import { TABLES, ORDER_COLS, isTable } from '../db/tables.js';
import { writeRows } from '../db/write.js';
import { query, scalar, schemaReady } from '../db/pg.js';
import { runDataTool } from '../datasvc.js';
import { runDailyLake } from '../lakejobs.js';
import { config } from '../config.js';

/** 取白名单里的表名，非法就直接回 400 */
function pickTable(req, reply) {
  const t = req.params.table;
  if (!isTable(t)) {
    reply.code(400).send({ error: `未知的表：${t}` });
    return null;
  }
  return t;
}

export function registerDataRoutes(app) {
  /* ---------- 连通性：区分「连不上」和「连上了但没建表」 ---------- */
  app.get('/api/db/ping', async () => {
    const t0 = Date.now();
    try {
      await query('select 1');
    } catch (e) {
      return { ok: false, ms: Date.now() - t0, message: `数据库连接失败：${e.message}` };
    }
    const ms = Date.now() - t0;
    if (await schemaReady()) return { ok: true, ms };
    return {
      ok: false,
      ms,
      needsSchema: true,
      message: '数据库连上了，但表不全——数据卷可能建在挂载建表脚本之前，'
        + '跑 docker compose down -v && docker compose up -d 重建',
    };
  });

  /* ---------- 各表行数 ---------- */
  app.get('/api/db/counts', async () => {
    const rows = await query('select table_name, rows from v_table_counts');
    const out = {};
    rows.forEach((r) => { out[r.table_name] = Number(r.rows); });
    return out;
  });

  /* ---------- 读整张表（水合工作集用，量在几百 KB 级） ---------- */
  app.get('/api/db/rows/:table', async (req, reply) => {
    const table = pickTable(req, reply);
    if (!table) return undefined;
    const col = req.query.order;
    if (col && !ORDER_COLS.has(col)) {
      return reply.code(400).send({ error: `不支持按 ${col} 排序` });
    }
    const dir = req.query.dir === 'asc' ? 'asc' : 'desc';
    return query(`select * from ${table}${col ? ` order by "${col}" ${dir}` : ''}`);
  });

  /* ---------- 批量写入 ---------- */
  app.post('/api/db/rows/:table', async (req, reply) => {
    const table = pickTable(req, reply);
    if (!table) return undefined;
    const { rows, mode } = req.body || {};
    if (!Array.isArray(rows)) return reply.code(400).send({ error: 'rows 必须是数组' });
    if (!rows.length) return { written: 0 };
    if (mode === 'upsert' && !TABLES[table].pk) {
      return reply.code(400).send({ error: `${table} 是自增主键表，没有可冲突的业务键，只能 insert` });
    }
    try {
      return { written: await writeRows(table, rows, mode || 'upsert') };
    } catch (e) {
      req.log.warn(`[api] 写 ${table} 失败：${e.message}`);
      return reply.code(400).send({ error: `${table} 写入失败：${e.message}` });
    }
  });

  /* ---------- 清表：按给定顺序删，外键 on delete cascade 会连带 ---------- */
  app.post('/api/db/truncate', async (req, reply) => {
    const tables = (req.body || {}).tables || [];
    const bad = tables.find((t) => !isTable(t));
    if (bad) return reply.code(400).send({ error: `未知的表：${bad}` });
    try {
      for (const t of tables) {
        // eslint-disable-next-line no-await-in-loop
        await query(`delete from ${t}`);
      }
      return { ok: true, tables };
    } catch (e) {
      return reply.code(400).send({ error: `清空失败：${e.message}` });
    }
  });

  /* ---------- 领一条未消费的信号 ----------
   * 挑选与标记合成一条语句：先前分两步做，两个并发的场景执行会读到同一行、
   * 各自建一张工单。for update skip locked 让第二个请求直接跳过被锁住的行。
   * 排序依据是模型分值，同分再看发生时间——队列顺序由模型定，不是到达顺序。 */
  app.post('/api/db/signals/claim', async (req, reply) => {
    const { scene, customerId } = req.body || {};
    if (!scene) return reply.code(400).send({ error: '缺少 scene' });
    try {
      const rows = await query(
        `update lake_signals set consumed = true, consumed_at = now()
          where id = (
            select id from lake_signals
             where scene_code = $1 and consumed = false
               and ($2::text is null or customer_id = $2)
             order by score desc nulls last, occurred_at desc
             limit 1 for update skip locked
          )
          returning *`,
        [scene, customerId || null],
      );
      return rows[0] || null;
    } catch (e) {
      return reply.code(400).send({ error: `领取信号失败：${e.message}` });
    }
  });

  /* ---------- 看队列头：全场景里分数最高的一条未消费信号 ----------
   * 入口从「每个场景各自去领属于自己的信号」改成「谁分高先看谁」。
   * 只 peek 不领——领取仍由 claim 走，那条语句带 for update skip locked，
   * 并发安全在那里保证；这里只回答「下一个该看谁」。
   * scenes 限定在已实现且有模型产线索的场景，避免挑出一条没人能跑的。 */
  app.post('/api/db/signals/top', async (req, reply) => {
    const { scenes } = req.body || {};
    if (!Array.isArray(scenes) || !scenes.length) {
      return reply.code(400).send({ error: '缺少 scenes' });
    }
    const rows = await query(
      `select * from lake_signals
        where consumed = false and scene_code = any($1::text[])
        order by score desc nulls last, occurred_at desc limit 1`,
      [scenes],
    );
    return rows[0] || null;
  });

  /* ---------- 领走同一客户名下其余未消费的信号 ----------
   * 一个客户可能同时挂着好几条：跨场景（海川置地既劣变又大额流出），
   * 也可能同场景堆积（日更每批都给还在阈值上的客户追加一条）。
   * 按场景一条条领，同一件事会被切成好几张工单派给同一个客户经理。
   * 这里把剩下的一并领走，交给同一次研判——一户一张单。
   *
   * consume=false 时只看不领，给评测重放用。 */
  app.post('/api/db/signals/related', async (req, reply) => {
    const { customerId, excludeId, consume = true, limit = 8 } = req.body || {};
    if (!customerId) return reply.code(400).send({ error: '缺少 customerId' });
    const n = Math.min(Math.max(Number(limit) || 8, 1), 20);
    try {
      if (!consume) {
        return await query(
          `select * from lake_signals
            where customer_id = $1 and consumed = false and id <> coalesce($2, '')
            order by score desc nulls last, occurred_at desc limit $3`,
          [customerId, excludeId || null, n],
        );
      }
      return await query(
        `update lake_signals set consumed = true, consumed_at = now()
          where id in (
            select id from lake_signals
             where customer_id = $1 and consumed = false and id <> coalesce($2, '')
             order by score desc nulls last, occurred_at desc
             limit $3 for update skip locked
          )
          returning *`,
        [customerId, excludeId || null, n],
      );
    } catch (e) {
      return reply.code(400).send({ error: `领取关联信号失败：${e.message}` });
    }
  });

  /* ---------- 看一条未消费信号但**不**领走 ----------
   * 试运行用。与 claim 的区别只有一个：不写 consumed。
   * 这样预览看到的和正式跑的是同一条，评测结果才有可比性。 */
  app.post('/api/db/signals/peek', async (req, reply) => {
    const { scene, customerId } = req.body || {};
    if (!scene) return reply.code(400).send({ error: '缺少 scene' });
    const rows = await query(
      `select * from lake_signals
        where scene_code = $1 and consumed = false
          and ($2::text is null or customer_id = $2)
        order by score desc nulls last, occurred_at desc limit 1`,
      [scene, customerId || null],
    );
    return rows[0] || null;
  });

  /* ---------- 日更状态：cron 在不在册、上次落到哪个批次 ---------- */
  app.get('/api/lake/status', async () => {
    const [row] = await query(
      `select max(dt)::text as last_batch,
              (select count(*) from lake_txn_daily where dt = (select max(dt) from lake_txn_daily)) as last_rows
         from lake_txn_daily`,
    );
    return {
      enabled: config.lakeJob,
      cron: config.lakeCron,
      lastBatch: row?.last_batch || null,
      lastRows: Number(row?.last_rows) || 0,
    };
  });

  /* ---------- 手动跑一次日更（等不到 cron 的时候） ---------- */
  app.post('/api/lake/daily', async (req, reply) => {
    try {
      return await runDailyLake({ log: req.log });
    } catch (e) {
      return reply.code(400).send({ error: `日更失败：${e.message}` });
    }
  });

  /* ---------- 各场景还剩多少条未消费信号 ---------- */
  app.get('/api/db/signals/backlog', async () => {
    const rows = await query(
      `select scene_code, count(*)::int as n from lake_signals
        where consumed = false group by scene_code`,
    );
    const out = {};
    rows.forEach((r) => { out[r.scene_code] = Number(r.n); });
    return out;
  });

  /* ---------- 模型产出的线索（工小数的模型页按分值倒序展示） ---------- */
  app.get('/api/db/leads', async (req) => {
    const limit = Math.min(Number(req.query.limit) || 200, 2000);
    return query(
      `select * from lake_signals where model is not null
        order by score desc nulls last limit $1`,
      [limit],
    );
  });

  /* ---------- 湖里现有的客户号（LLM 造数时用来约束外键） ---------- */
  app.get('/api/db/customer-ids', async () => {
    const rows = await query('select id from lake_customers limit 5000');
    return rows.map((r) => r.id);
  });

  /* ---------- 取数工具：浏览器侧的研判节点打这里 ---------- */
  app.post('/api/data/tool', async (req, reply) => {
    const { tool, customerId, ctx } = req.body || {};
    if (!tool) return reply.code(400).send({ error: '缺少 tool' });
    try {
      return await runDataTool(tool, customerId, ctx);
    } catch (e) {
      return reply.code(400).send({ error: `取数失败：${e.message}` });
    }
  });

  /* ---------- 单表行数，调试用 ---------- */
  app.get('/api/db/count/:table', async (req, reply) => {
    const table = pickTable(req, reply);
    if (!table) return undefined;
    return { rows: Number(await scalar(`select count(*) from ${table}`)) };
  });
}
