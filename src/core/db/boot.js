/* 工小策 · 启动时恢复数据源
 * 上次选了镜像库就自动重连、水合、起同步；失败则静默回落到本地，
 * 演示现场服务没起来时界面照样能开起来。
 */
import { getState, store, restoreLocalLake } from '../store.js';
import { emit } from '../bus.js';
import { DATASOURCE, hydrate } from './repo.js';
import { startSync, markAllShipped } from './sync.js';

export async function bootDataSource() {
  const st = getState();
  if (st.settings.datasource !== DATASOURCE.SERVER) return;

  try {
    await hydrate();
    markAllShipped();
    startSync();
    emit('repo:ready', {});
  } catch (e) {
    console.warn('[boot] 镜像库水合失败，回落本地模式', e);
    store.setSetting('datasource', DATASOURCE.LOCAL);
    restoreLocalLake();
    emit('repo:error', { what: '启动水合', message: e.message || String(e) });
  }
}
