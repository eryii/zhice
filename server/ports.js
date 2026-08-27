/* 工小策 · 服务端端口接线
 *
 * core/ports.js 只定义了「图谱查询长什么样」，不认识 Neo4j。真实现在这里注入。
 * 服务端默认把图谱端口切到 real——图库就在隔壁容器里，没有理由走内存 BFS。
 */
import { configureGraphPort, configureDataPort } from '../src/core/ports.js';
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

  /* 行内取数：服务端直连库跑，不绕自己的 HTTP。
     ctx 必须透传——policy_lookup 靠它拿到 Skill 声明的条款 id 做排序，
     丢了这个参数，服务端跑的调度就永远看不到「本场景声明适用哪几条」。 */
  configureDataPort((tool, customerId, ctx) => runDataTool(tool, customerId, ctx));
  log.info(`取数端口已接用数平台，${DATA_TOOLS.length} 个工具在册`);

  const st = getState();
  st.settings.ports = { ...st.settings.ports, graph: 'real' };
  store.save();
  log.info('图谱端口已接 Neo4j');
}
