/* 工小策 · 运行时适配层
 *
 * core/ 下的业务代码要在两个环境里原样跑：浏览器（Vite）和 Node（服务端引擎）。
 * 两边只有两处不一样——键值存储和环境变量——都收在这里，别的文件不再直接碰
 * localStorage 或 import.meta.env。
 *
 *   kv       小块配置：数据库连接、模型端点、PSI 素数。浏览器落 localStorage，
 *            Node 落进程内存（服务端这些配置来自环境变量，不需要落盘）。
 *   envVar   Vite 的 import.meta.env 与 Node 的 process.env 统一入口。
 *
 * import.meta.env 在 Node 里是 undefined，直接取属性会抛；Vite 构建时会把整个
 * import.meta.env 替换成对象字面量，所以下面这种取法两边都成立。
 */

const VITE_ENV = (typeof import.meta !== 'undefined' && import.meta.env) || {};

/** 先看构建期注入的 VITE_*，再看进程环境变量 */
export function envVar(name) {
  const fromVite = VITE_ENV[name];
  if (fromVite) return fromVite;
  if (typeof process !== 'undefined' && process.env) return process.env[name] || '';
  return '';
}

const browserKv = {
  get: (k) => localStorage.getItem(k),
  set: (k, v) => localStorage.setItem(k, v),
  remove: (k) => localStorage.removeItem(k),
};

function createMemoryKv() {
  const m = new Map();
  return {
    get: (k) => (m.has(k) ? m.get(k) : null),
    set: (k, v) => { m.set(k, String(v)); },
    remove: (k) => { m.delete(k); },
  };
}

let backend = typeof localStorage === 'undefined' ? createMemoryKv() : browserKv;

/** 服务端启动时可以换成落文件 / 落 Redis 的实现 */
export function setKvBackend(b) {
  backend = b;
}

export const kv = {
  get: (k) => backend.get(k),
  set: (k, v) => backend.set(k, v),
  remove: (k) => backend.remove(k),
};

export const isBrowser = typeof localStorage !== 'undefined';
