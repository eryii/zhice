/* 工小策 · 服务端入口
 *
 * 这台服务跑的是跟浏览器同一份引擎源码（src/core/），不是重写的一份。
 * 分工：
 *   · 常驻调度按各场景的 cron 真的定时执行，关掉浏览器照样跑
 *   · 引擎执行、触达、回执推进都在这里，结果落 Postgres
 *   · 浏览器从 /api/state 拉工作集，通过 /api/events 收增量，仍然同步读内存
 *
 * 起法：docker compose up -d && npm run server
 */
import Fastify from 'fastify';
import cors from '@fastify/cors';
import { config, corsOrigin } from './config.js';
import * as pgdb from './db/pg.js';
import * as graph from './db/graph.js';
import { registerRoutes } from './routes/index.js';
import { startScheduler, stopScheduler } from './scheduler.js';
import { bootState, getState } from './state.js';
import { hasLeadSource } from '../src/core/lake/modelConfig.js';
import { wirePorts } from './ports.js';
import { syncGraph } from './graph-sync.js';

const app = Fastify({
  // 造数是按 500 行一批推过来的，最宽的批（逐日流水）一次几 MB，默认 1MB 不够
  bodyLimit: 32 * 1024 * 1024,
  logger: {
    level: process.env.LOG_LEVEL || 'info',
    transport: process.stdout.isTTY
      ? { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } }
      : undefined,
  },
});

await app.register(cors, { origin: corsOrigin, credentials: true });
await registerRoutes(app);

/* ---------- 启动自检：两个库都连上、表建好了才算就绪 ---------- */
async function preflight() {
  const out = { pg: null, neo4j: null, schema: false };
  try {
    out.pg = await pgdb.ping();
  } catch (e) {
    throw new Error(`连不上 Postgres（${config.pg.host}:${config.pg.port}）：${e.message}\n`
      + '先跑 docker compose up -d');
  }
  await pgdb.ensureColumns();
  out.schema = await pgdb.schemaReady();
  if (!out.schema) {
    throw new Error('Postgres 连上了但表不全。数据卷可能是在建表脚本挂载之前创建的，'
      + '跑 docker compose down -v && docker compose up -d 重建');
  }
  try {
    out.neo4j = await graph.ping();
  } catch (e) {
    throw new Error(`连不上 Neo4j（${config.neo4j.url}）：${e.message}\n`
      + '先跑 docker compose up -d');
  }
  return out;
}

const shutdown = async (signal) => {
  app.log.info(`收到 ${signal}，正在关闭`);
  stopScheduler();
  await app.close();
  await Promise.allSettled([pgdb.close(), graph.close()]);
  process.exit(0);
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

try {
  const health = await preflight();
  app.log.info(`Postgres ${health.pg}ms · Neo4j ${health.neo4j}ms · 表结构就绪`);

  const summary = await bootState();
  app.log.info(`工作集载入：${summary.customers} 客户 / ${summary.edges} 关系 / ${summary.orders} 工单`);

  const g = await syncGraph();
  app.log.info(`图库同步：${g.nodes} 节点 / ${g.edges} 关系`);
  wirePorts(app.log);

  /* 不变式：已实现 ⇒ 有线索来源。破了就是界面在说谎——场景标着「已实现」，
     队列却永远取不到它，每次触发都是 NO_SIGNAL。启动时喊一声，别等演示时才发现。 */
  const lying = getState().scenes.filter((s) => s.impl && !hasLeadSource(s));
  if (lying.length) {
    app.log.warn(`${lying.length} 个场景标着已实现但没有线索来源，队列取不到：`
      + `${lying.map((s) => s.code).join('、')}——请配事件规则或改 impl: false`);
  }

  if (config.scheduler) {
    // 场景已经不是调度单位了：一条队列作业按分数从高到低取，谁分高先看谁
    const n = startScheduler(app.log);
    if (!n) app.log.warn('队列作业未注册，常驻调度只剩 SLA 巡检');
  } else {
    app.log.warn('SCHEDULER=off，常驻调度未启动（仍可手动触发）');
  }

  await app.listen({ port: config.port, host: config.host });
} catch (e) {
  app.log.error(e.message);
  process.exit(1);
}
