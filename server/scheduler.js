/* 工小策 · 常驻调度
 *
 * 三类定时任务：
 *   队列作业    一条 cron，按分数从高到低连着跑，谁分高先看谁
 *   工小数日更  raw 增量 → 特征重算 → 打分，排在队列作业之前
 *   SLA 巡检    每分钟一次，超时工单三级升级
 *
 * 场景 cron 撤掉了。原来 22 个场景各挂一条，各自去领「属于自己」的信号，
 * 于是哪条先处理由 cron 时刻表定而不由风险高低定：RK-07 七点跑、MK-10 八点跑，
 * 一条 90 分的劣变要等到七点，而八点那条 86 分的商机跟它没有可比性也没有先后
 * 依据。更实际的问题是 12 个场景根本没有模型给它产线索，每天准时空转。
 *
 * 现在是一条队列。场景退到它该在的位置——一张配置表，决定「这类问题用哪套
 * 参数跑」，而不是「这条信号归谁」。
 *
 * 队列作业串行跑，不并发：引擎会写内存工作集，并发会让计数器和工单号打架。
 */
import cron from 'node-cron';
import { runNext, checkEscalation } from '../src/core/engine.js';
import { flushNow } from '../src/core/db/sync.js';
import { getState } from '../src/core/store.js';
import { config } from './config.js';
import { runDailyLake } from './lakejobs.js';
import { LEAD_SCENES } from '../src/core/lake/modelConfig.js';

const tasks = [];
const running = new Set();

/* 一轮队列作业：从队列头连着取，直到取空或达到本轮上限。
   上限是必须的——池子里有一百多条时，一次跑完既拖垮模型端点，也让一线
   同一个早上收到几十条待办。分批消化，剩下的下一轮再说。 */
async function drainQueue(log, limit) {
  let done = 0;
  let orders = 0;
  for (let i = 0; i < limit; i += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const res = await runNext({ source: 'scheduler', fast: true, autoConfirm: true });
      const c = res.run.counts;
      done += 1;
      orders += c.orders;
      log.info(`队列 ${res.run.scene} ${res.run.status} · 信号 ${c.signals} / 工单 ${c.orders} / 触达 ${c.delivered}`);
    } catch (e) {
      if (e.code === 'NO_SIGNAL') break;   // 队列空了，正常收工
      log.error(`队列执行失败：${e.message}`);
      break;                                // 连续失败没有意义，等下一轮
    }
  }
  /* 显式落盘，不等那 900ms 防抖。
     信号的消费是直接写库的，工单却要经过防抖批量 upsert——进程在这中间被杀
     （重启、部署），就会出现「信号已消费但工单没落库」：那一户的线索没了，
     单子也没有，谁也不知道它被处理过。一轮结束落一次，把窗口关掉。 */
  if (done) {
    try {
      await flushNow();
    } catch (e) {
      log.error(`队列结果落盘失败：${e.message}`);
    }
  }
  return { done, orders };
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
  /* 一条队列作业取代 22 条场景 cron。排在工小数日更之后：
     当天的 raw 与线索先落地，队列才有东西可取。 */
  let n = 0;
  if (cron.validate(config.queueCron)) {
    tasks.push(cron.schedule(config.queueCron, async () => {
      if (running.has('__queue__')) {
        log.warn('队列作业上一轮还没跑完，本次跳过');
        return;
      }
      running.add('__queue__');
      const t0 = Date.now();
      try {
        const { done, orders } = await drainQueue(log, config.queueBatch);
        log.info(`队列作业完成：处理 ${done} 户 / 生成工单 ${orders} · ${Date.now() - t0}ms`);
      } finally {
        running.delete('__queue__');
      }
    }));
    n = 1;
    log.info(`队列作业已在册：${config.queueCron}，每轮最多 ${config.queueBatch} 户`);
  } else {
    log.warn(`QUEUE_CRON 表达式无效，队列作业未启动：${config.queueCron}`);
  }

  const impl = getState().scenes.filter((s) => s.impl);
  const orphan = impl.filter((s) => !LEAD_SCENES.includes(s.code));
  if (orphan.length) {
    log.warn(`${orphan.length} 个场景没有任何模型产线索，队列永远取不到它们：`
      + orphan.map((s) => s.code).join('、'));
  }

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
/** 供 /api/scheduler 查看在册任务。场景已经不是调度单位了，这里报的是作业 */
export function listJobs() {
  return [
    {
      key: 'queue', name: '队列作业', cron: config.queueCron,
      detail: `按模型分值从高到低，每轮最多 ${config.queueBatch} 户`,
      running: running.has('__queue__'),
    },
    ...(config.lakeJob ? [{
      key: 'lake', name: '工小数日更', cron: config.lakeCron,
      detail: 'raw 增量 → 特征重算 → 模型打分',
      running: running.has('__lake__'),
    }] : []),
    {
      key: 'sla', name: 'SLA 巡检', cron: '* * * * *',
      detail: '超时工单三级升级', running: false,
    },
  ];
}
