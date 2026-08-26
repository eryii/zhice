/* 工小策 · HTTP 路由
 *
 * 前端仍然保持「工作集在内存、页面同步读」的设计，所以这里只提供三类接口：
 *   GET  /api/state       整份工作集，前端启动时拉一次
 *   GET  /api/events      SSE，把引擎在总线上广播的事件原样转出去
 *   POST /api/runs/:code  触发一次场景执行（与调度器同一个入口）
 *
 * 数据面（读表、批量写、领信号、清表）在 data.js 里，浏览器的仓储层打那一组。
 *
 * 没有鉴权：按需求保留顶栏角色切换，不做登录。请求头里带 x-user 只用于
 * 审计流水记名，不作任何权限判断——真要上生产，这里是第一个要补的地方。
 * 服务只监听 127.0.0.1，数据库口令与连接串都留在服务端进程里，不进前端。
 */
import { run, confirmPending, relatedScan } from '../../src/core/engine.js';
import { getState } from '../../src/core/store.js';
import { on } from '../../src/core/bus.js';
import * as pgdb from '../db/pg.js';
import * as graph from '../db/graph.js';
import { listJobs } from '../scheduler.js';
import { neighborhood, guaranteeCircle, stats as graphStats } from '../graph-sync.js';
import { registerDataRoutes } from './data.js';

export async function registerRoutes(app) {
  registerDataRoutes(app);

  /* ---------- 健康检查 ---------- */
  app.get('/api/health', async () => {
    const [pgMs, neoMs] = await Promise.all([
      pgdb.ping().catch((e) => ({ error: e.message })),
      graph.ping().catch((e) => ({ error: e.message })),
    ]);
    return { ok: true, pg: pgMs, neo4j: neoMs, uptime: Math.round(process.uptime()) };
  });

  /* ---------- 工作集 ---------- */
  app.get('/api/state', async () => {
    const st = getState();
    return {
      customers: st.customers, edges: st.edges, scenes: st.scenes, skills: st.skills,
      orders: st.orders, runs: st.runs, inbox: st.inbox, audit: st.audit,
      guardrailHits: st.guardrailHits, evals: st.evals, counters: st.counters,
    };
  });

  /* ---------- 调度器在册任务 ---------- */
  app.get('/api/scheduler', async () => ({ jobs: listJobs() }));

  /* ---------- 触发场景 ---------- */
  app.post('/api/runs/:code', async (req, reply) => {
    const { code } = req.params;
    const { scenario, skillVersion, autoConfirm = true } = req.body || {};
    try {
      const res = await run(code, {
        source: req.headers['x-source'] || 'api',
        scenario, skillVersion, autoConfirm, fast: true,
      });
      // 引擎返回的是 { run, order, extraOrders }——没有 orders 这个字段。
      // 之前取 res.orders 恒为 undefined，于是这个接口不管建没建工单都回空数组。
      const made = [res.order, ...(res.extraOrders || [])].filter(Boolean);
      return { run: res.run, orders: made.map((o) => o.id) };
    } catch (e) {
      return reply.code(400).send({ error: e.message });
    }
  });

  /* ---------- 人工确认点放行 ---------- */
  app.post('/api/runs/:runId/confirm', async (req, reply) => {
    try {
      return { ok: !!confirmPending(req.params.runId) };
    } catch (e) {
      return reply.code(400).send({ error: e.message });
    }
  });

  /* ---------- 图谱查询：浏览器的 graphQuery 端口打这里 ---------- */
  app.post('/api/graph', async (req, reply) => {
    const { customerId, types, depth } = req.body || {};
    if (!customerId) return reply.code(400).send({ error: '缺少 customerId' });
    try {
      return await neighborhood(customerId, types, depth);
    } catch (e) {
      return reply.code(502).send({ error: `图库查询失败：${e.message}` });
    }
  });

  /* ---------- 担保圈：带跳数，跳数即风险传导距离 ---------- */
  app.get('/api/graph/circle/:id', async (req, reply) => {
    try {
      const types = req.query.types ? String(req.query.types).split(',') : ['guarantee'];
      return { members: await guaranteeCircle(req.params.id, types) };
    } catch (e) {
      return reply.code(502).send({ error: e.message });
    }
  });

  app.get('/api/graph/stats', async (req, reply) => {
    try { return await graphStats(); } catch (e) { return reply.code(502).send({ error: e.message }); }
  });

  /* ---------- 顺着担保关系查一圈 ---------- */
  app.post('/api/related-scan', async (req, reply) => {
    const { customerId, edgeTypes } = req.body || {};
    if (!customerId) return reply.code(400).send({ error: '缺少 customerId' });
    try {
      return await relatedScan(customerId, edgeTypes);
    } catch (e) {
      return reply.code(400).send({ error: e.message });
    }
  });

  /* ---------- SSE：把总线事件转给前端 ---------- */
  app.get('/api/events', (req, reply) => {
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      // nginx 之类的反代默认会缓冲 SSE，明确关掉
      'X-Accel-Buffering': 'no',
    });
    reply.raw.write(': connected\n\n');

    const send = (ev, data) => {
      try {
        reply.raw.write(`event: ${ev}\ndata: ${JSON.stringify(data ?? null)}\n\n`);
      } catch { /* 客户端已断开，等 close 事件清理 */ }
    };
    const off = on('*', send);

    // 反代与浏览器都会掐掉长时间无数据的连接，定期发注释行保活
    const beat = setInterval(() => {
      try { reply.raw.write(': ping\n\n'); } catch { /* 同上 */ }
    }, 25e3);

    req.raw.on('close', () => { off(); clearInterval(beat); });
  });
}
