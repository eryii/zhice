/* 工小策 · 浏览器侧的服务端接线
 *
 * 把「打服务端」的具体做法收在这里，core/ 依旧只认端口签名。
 * 服务端没起也不影响使用：端口默认是 mock，走内存关系；用户在
 * 设置 → 数据源 里把图谱端口切到「真实」，才会打到这里来。
 *
 * 地址与请求封装复用 core/db/client.js——设置页改过的地址在那儿存着，
 * 这边要是自己再读一遍环境变量，图谱端口就会打到另一台机子上去。
 */
import { configureGraphPort, configureDataPort } from '../core/ports.js';
import { apiGet, apiPost } from '../core/db/client.js';

export const api = { get: apiGet, post: apiPost };

/** 服务端在不在。设置页用它决定要不要提示"图谱端口切了真实但服务端没起"。 */
export async function serverHealth() {
  try {
    return await apiGet('/api/health');
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

export function wireBrowserPorts() {
  configureGraphPort((customerId, types, depth) =>
    apiPost('/api/graph', { customerId, types, depth }));

  /* 取数：浏览器不读 raw 表，打用数平台的接口 */
  configureDataPort((tool, customerId, ctx) => apiPost('/api/data/tool', { tool, customerId, ctx }));
}
