/* 工小策 / 工小数 · 本机 API 服务连接
 *
 * 浏览器不直连数据库。所有读写都打本机的 API 服务（server/），由它用属主角色
 * 连本地 Postgres 镜像库。这样前端一个数据库密钥都不需要——口令与连接串只存在于
 * 服务端进程的环境变量里，也就不必再靠 RLS 去兜「浏览器拿着公开密钥直连」的底。
 *
 * 地址来源，优先级从高到低：
 *   1. 设置页里手填的（存 kv，方便换机器演示或指到另一台机子上的服务）
 *   2. 构建期的 VITE_API_BASE
 *   3. 默认 http://127.0.0.1:8787，对齐 server/config.js 的默认端口，
 *      于是 docker compose up -d && npm run dev:all 之后不用配任何东西
 */
import { kv, envVar } from '../env.js';

const LS_KEY = 'gongxiao-api-conf';

export const DEFAULT_BASE = 'http://127.0.0.1:8787';

/** 去掉末尾斜杠，免得拼出 //api/db/ping */
const norm = (u) => String(u || '').trim().replace(/\/+$/, '');

export function readConfig() {
  let saved = '';
  try {
    saved = norm(JSON.parse(kv.get(LS_KEY) || '{}').base);
  } catch { /* 忽略坏掉的缓存 */ }
  const fromEnv = norm(envVar('VITE_API_BASE') || envVar('API_BASE'));
  return {
    base: saved || fromEnv || DEFAULT_BASE,
    fromEnv: !saved && !!fromEnv,
    isDefault: !saved && !fromEnv,
  };
}

export function writeConfig({ base }) {
  kv.set(LS_KEY, JSON.stringify({ base: norm(base) }));
}

export function clearConfig() {
  kv.remove(LS_KEY);
}

/** 地址总有默认值，所以这里恒为真；保留这个名字是因为调用方按它判断能不能发请求 */
export const isConfigured = () => !!readConfig().base;

/* ---------- 请求 ---------- */

/* 服务端出错时回的是 { error } 加上非 2xx 状态码，这里统一抛成 Error，
 * 调用方不用分两种情况处理。网络层失败（服务压根没起）单独给一句人话。 */
async function request(path, init) {
  const { base } = readConfig();
  let res;
  try {
    res = await fetch(base + path, init);
  } catch (e) {
    throw new Error(`连不上本机 API 服务（${base}）：${e.message}`);
  }
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* 非 JSON，按状态码处理 */ }
  if (!res.ok) throw new Error(body?.error || text || `HTTP ${res.status}`);
  return body;
}

export const apiGet = (path) => request(path);

export const apiPost = (path, payload) => request(path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(payload ?? {}),
});

/* ---------- 连通性 ---------- */

/** 区分三种状态：服务没起 / 服务起了但连不上库 / 连上了但没建表 */
export async function ping() {
  const t0 = Date.now();
  try {
    const r = await apiGet('/api/db/ping');
    return { ...r, ms: r.ms ?? Date.now() - t0 };
  } catch (e) {
    return {
      ok: false,
      ms: Date.now() - t0,
      needsServer: true,
      message: `${e.message}——先跑 docker compose up -d && npm run server`,
    };
  }
}

export const tableCounts = () => apiGet('/api/db/counts');
