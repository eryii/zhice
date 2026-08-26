/* 工小策 · 常驻调度
 *
 * 22 个场景各自带一条 cron，原来只在前端做预告展示、执行靠标签页里的
 * 虚拟时钟推——关掉浏览器就什么都不会发生。这里用 node-cron 让它真的定时跑。
 *
 * 两类定时任务：
 *   场景执行    按各场景 cron 调 engine.run()，与手动触发走的是同一个入口
 *   SLA 巡检    每分钟一次 checkEscalation()，超时工单三级升级
 *
 * 同一场景上一轮没跑完就不开下一轮：引擎会写内存工作集，并发跑同一场景
 * 会让计数器和工单号打架。
 */
import cron from 'node-cron';
import { run, checkEscalation } from '../src/core/engine.js';
import { getState } from '../src/core/store.js';
import { config } from './config.js';
import { runDailyLake } from './lakejobs.js';

const tasks = [];
const running = new Set();

function scheduleScene(scene, log) {
  if (!cron.validate(scene.cron)) {
    log.warn(`${scene.code} 的 cron 表达式无效，跳过：${scene.cron}`);
    return false;
  }
  const task = cron.schedule(scene.cron, async () => {
    if (running.has(scene.code)) {
      log.warn(`${scene.code} 上一轮还没跑完，本次跳过`);
      return;
    }
    running.add(scene.code);
    const t0 = Date.now();
    try {
      const res = await run(scene.code, { source: 'scheduler', fast: true, autoConfirm: true });
      const c = res.run.counts;
      log.info(`${scene.code} ${res.run.status} · 信号 ${c.signals} / 工单 ${c.orders} / 触达 ${c.delivered} · ${Date.now() - t0}ms`);
    } catch (e) {
      log.error(`${scene.code} 执行失败：${e.message}`);
    } finally {
      running.delete(scene.code);
    }
  });
  tasks.push(task);
  return true;
}

export function startScheduler(log) {
  /* 工小数的日更先于场景调度：当天的 raw 与线索得先落地，
     工小策的场景才有东西可领。 */
  if (config.lakeJob) {
    if (cron.validate(config.lakeCron)) {
      tasks.push(cron.schedule(config.lakeCron, async () => {
        if (running.has('__lake__')) return;
        running.add('__lake__');
        try { await runDailyLake({ log }); } catch (e) { log.error(`[lake] 日更失败：${e.message}`); } finally { running.delete('__lake__'); }
      }));
      log.info(`工小数日更已在册：${config.lakeCron}`);
    } else {
      log.warn(`LAKE_CRON 表达式无效，日更未启动：${config.lakeCron}`);
    }
  }

  stopScheduler();
  const scenes = getState().scenes.filter((s) => s.impl && s.cron);
  let n = 0;
  scenes.forEach((s) => { if (scheduleScene(s, log)) n += 1; });

  // SLA 超时三级升级：原来挂在浏览器 setInterval 上，页面关了就停
  tasks.push(cron.schedule('* * * * *', () => {
    try {
      const escalated = checkEscalation();
      if (escalated) log.info(`SLA 巡检：${escalated} 条工单超时升级`);
    } catch (e) {
      log.error(`SLA 巡检失败：${e.message}`);
    }
  }));

  return n;
}

export function stopScheduler() {
  tasks.forEach((t) => t.stop());
  tasks.length = 0;
  running.clear();
}

/** 供 /api/scheduler 查看在册任务 */
export function listJobs() {
  return getState().scenes
    .filter((s) => s.impl && s.cron)
    .map((s) => ({
      code: s.code, name: s.name, cron: s.cron, sla: s.sla || null,
      running: running.has(s.code),
    }));
}
