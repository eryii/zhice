/* 工小策 · 启动时载入工作集
 * 数据源只有一个——工小数的库。连不上就明说连不上，不再静默回落到
 * 内置种子假装一切正常：那样看到的是另一个系统，比报错更误导人。
 */
import { emit } from '../bus.js';
import { hydrate } from './repo.js';
import { startSync, markAllShipped } from './sync.js';

export async function bootDataSource() {
  try {
    await hydrate();
    markAllShipped();
    startSync();
    emit('repo:ready', {});
  } catch (e) {
    console.warn('[boot] 工作集载入失败', e);
    emit('repo:error', { what: '启动载入', message: e.message || String(e) });
  }
}
