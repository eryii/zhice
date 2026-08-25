/* 工小策 · 启动时恢复数据源
 * 上次选了 Supabase 就自动重连、水合、起同步；失败则静默回落到本地，
 * 演示现场网络不通时界面照样能开起来。
 */
import { getState, store, restoreLocalLake } from '../store.js';
import { emit } from '../bus.js';
import { isConfigured } from './client.js';
import { DATASOURCE, hydrate } from './repo.js';
import { startSync, markAllShipped } from './sync.js';

export async function bootDataSource() {
  const st = getState();
  if (st.settings.datasource !== DATASOURCE.SUPABASE) return;

  if (!isConfigured()) {
    store.setSetting('datasource', DATASOURCE.LOCAL);
    restoreLocalLake();
    return;
  }

  try {
    await hydrate();
    markAllShipped();
    startSync();
    emit('repo:ready', {});
  } catch (e) {
    console.warn('[boot] Supabase 水合失败，回落本地模式', e);
    store.setSetting('datasource', DATASOURCE.LOCAL);
    restoreLocalLake();
    emit('repo:error', { what: '启动水合', message: e.message || String(e) });
  }
}
