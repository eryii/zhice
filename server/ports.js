/* 工小策 · 服务端端口接线
 *
 * core/ports.js 只定义了「图谱查询长什么样」，不认识 Neo4j。真实现在这里注入。
 * 服务端默认把图谱端口切到 real——图库就在隔壁容器里，没有理由走内存 BFS。
 */
import { configureGraphPort, configureFedPort, configureDataPort } from '../src/core/ports.js';
import { FED_SOURCES } from '../src/platform/privacy/federated.js';
import { runDataTool, DATA_TOOLS } from './datasvc.js';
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

  /* 行内取数：服务端直连库跑，不绕自己的 HTTP */
  configureDataPort((tool, customerId) => runDataTool(tool, customerId));
  log.info(`取数端口已接用数平台，${DATA_TOOLS.length} 个工具在册`);

  /* 隐私计算：实现归工小数的用数平台，服务端同样只做注入。
     引擎不认识 DH-PSI / Paillier / VFL 里的任何一个符号。 */
  configureFedPort(async (tool, customerId, customerName) => {
    const fn = FED_SOURCES[tool];
    if (!fn) return { unavailable: true, bin: null, trace: [], summary: `未知的隐私计算能力：${tool}` };
    return fn(customerId, customerName);
  });
  log.info('隐私计算端口已接工小数');

  const st = getState();
  st.settings.ports = { ...st.settings.ports, graph: 'real' };
  store.save();
  log.info('图谱端口已接 Neo4j');
}
