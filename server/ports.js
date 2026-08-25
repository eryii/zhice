/* 工小策 · 服务端端口接线
 *
 * core/ports.js 只定义了「图谱查询长什么样」，不认识 Neo4j。真实现在这里注入。
 * 服务端默认把图谱端口切到 real——图库就在隔壁容器里，没有理由走内存 BFS。
 */
import { configureGraphPort } from '../src/core/ports.js';
import { getState, store } from '../src/core/store.js';
import { neighborhood } from './graph-sync.js';

export function wirePorts(log) {
  configureGraphPort(async (customerId, types, depth) => {
    try {
      return await neighborhood(customerId, types, depth);
    } catch (e) {
      // 图库抖动不该让整条推送链路断掉，降级回内存关系并留痕
      log.warn(`图谱查询失败，本次降级为内存关系：${e.message}`);
      throw e;
    }
  });

  const st = getState();
  st.settings.ports = { ...st.settings.ports, graph: 'real' };
  store.save();
  log.info('图谱端口已接 Neo4j');
}
