/* 工小策 · 服务端配置
 *
 * 一律从环境变量读，带上能直接跑起来的默认值——默认值对齐 docker-compose.yml，
 * 于是 `docker compose up -d && npm run server` 不用配任何东西就能起。
 */

const num = (v, d) => (v == null || v === '' ? d : Number(v));

/* 私有网段 + 本机。放行到内网意味着同网段任何人都能调 /api/db/*——
   这套接口没有鉴权，读写清库都不挡。仅用于演示时从手机/另一台机器访问，
   别在不可信网络里开。 */
const LAN_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/;

export const config = {
  port: num(process.env.PORT, 8787),
  host: process.env.HOST || '127.0.0.1',

  pg: {
    host: process.env.PGHOST || '127.0.0.1',
    port: num(process.env.PGPORT, 5432),
    user: process.env.PGUSER || 'gongxiao',
    password: process.env.PGPASSWORD || 'gongxiao',
    database: process.env.PGDATABASE || 'gongxiao',
    max: num(process.env.PGPOOL_MAX, 10),
  },

  neo4j: {
    url: process.env.NEO4J_URL || 'bolt://127.0.0.1:7687',
    user: process.env.NEO4J_USER || 'neo4j',
    password: process.env.NEO4J_PASSWORD || 'gongxiaoce',
  },

  /* 工小数的日更作业：每天给存量客户追加一天 raw，重算特征与打分。
     造数按钮是全量重建，这个是增量——湖不再是一次性灌完就不动。
     off 关掉；cron 默认每天 06:30，早于队列作业。 */
  lakeCron: process.env.LAKE_CRON || '30 6 * * *',
  lakeJob: process.env.LAKE_JOB !== 'off',

  /* 队列作业：取代原来 22 条场景 cron。按模型分值从高到低连着跑，
     谁分高先看谁——处理顺序由风险高低定，不由 cron 时刻表定。
     07:00 起，排在日更之后，当天的线索先落地。

     queueBatch 是每轮上限，不是队列长度。池子里有一百多条时一次跑完
     既拖垮模型端点，也让一线同一个早上收到几十条待办——分批消化，
     剩下的下一轮再说。 */
  queueCron: process.env.QUEUE_CRON || '0 7 * * *',
  queueBatch: Number(process.env.QUEUE_BATCH || 20),

  /* 常驻调度总开关。关掉后服务端只提供 API，场景仍可手动触发，
     方便在本机开两个实例调试而不会两边都在按 cron 跑。 */
  scheduler: process.env.SCHEDULER !== 'off',

  /* 前端地址，用于 CORS 放行。5173 是 vite dev，4173 是 npm run preview——
     前端与 API 不同源，漏一个就是浏览器控制台里一片被拦下的请求。
     WEB_ORIGIN 显式指定时以它为准；否则按 host 决定：
     只听本机就只放行 localhost，绑 0.0.0.0 时同时放行内网网段
     （从别的设备访问时，浏览器带的 Origin 是 http://192.168.x.x:5173）。 */
  webOrigin: process.env.WEB_ORIGIN
    ? process.env.WEB_ORIGIN.split(',')
    : null,

};

/** 传给 @fastify/cors 的 origin：显式配了就用白名单，否则按 host 推断 */
export const corsOrigin = config.webOrigin
  ? config.webOrigin
  : (config.host === '127.0.0.1' || config.host === 'localhost'
    ? ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:4173', 'http://127.0.0.1:4173']
    : (origin, cb) => cb(null, !origin || LAN_ORIGIN.test(origin)));
