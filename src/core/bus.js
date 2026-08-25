/* 工小策 · 事件总线
 * 引擎不碰 DOM、不认识 React——它只向总线广播；界面层订阅。
 * 这条约束是 PRD 1.3 第 1 项（分模块）的落地方式，迁移到 React 后原样保留。
 */

const listeners = {};

export function on(ev, fn) {
  (listeners[ev] = listeners[ev] || []).push(fn);
  return () => { listeners[ev] = (listeners[ev] || []).filter((f) => f !== fn); };
}

export function emit(ev, data) {
  (listeners[ev] || []).forEach((fn) => {
    try { fn(data); } catch (e) { console.error('[bus]', ev, e); }
  });
  (listeners['*'] || []).forEach((fn) => {
    try { fn(ev, data); } catch (e) { console.error('[bus:*]', e); }
  });
}

let seq = 1000;
export const uid = (prefix) =>
  `${prefix || 'id'}-${Date.now().toString(36)}-${(seq++).toString(36)}`;
