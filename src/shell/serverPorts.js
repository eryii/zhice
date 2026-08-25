/* 工小策 · 浏览器侧的服务端接线
 *
 * 把「打服务端」的具体做法收在这里，core/ 依旧只认端口签名。
 * 服务端没起也不影响使用：端口默认是 mock，走内存关系；用户在
 * 设置 → 数据源 里把图谱端口切到「真实」，才会打到这里来。
 */
import { configureGraphPort } from '../core/ports.js';
import { envVar } from '../core/env.js';

export const API_BASE = envVar('VITE_API_BASE') || 'http://127.0.0.1:8787';

async function post(path, body) {
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);
  return data;
}

async function get(path) {
  const res = await fetch(`${API_BASE}${path}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);
  return data;
}

export const api = { get, post };

/** 服务端在不在。设置页用它决定要不要提示"图谱端口切了真实但服务端没起"。 */
export async function serverHealth() {
  try {
    return await get('/api/health');
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

export function wireBrowserPorts() {
  configureGraphPort((customerId, types, depth) =>
    post('/api/graph', { customerId, types, depth }));
}
