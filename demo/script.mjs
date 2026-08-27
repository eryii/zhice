/* Demo recording script · Gong Xiao Ce end-to-end SaaS walkthrough
 *
 * Narrative principle:
 *   - The voiceover explains the business chain, not the pixels on screen.
 *   - The screen keeps moving: cockpit, scenes, agent pipeline, human review,
 *     work order, feedback loop, compliance traceability, frontline closeout.
 *   - Keep the final film under 1:40 by overlapping narration with navigation.
 *
 * 口径：
 *   · 五步流水线里只有「研判」一个智能体（ReAct），其余是确定性步骤
 *   · 研判轨迹是真实调用捕获后重放的（core/demo/trajectory.js），
 *     录制的画面与真实模型行为一致，但离线可复现
 */

export const meta = {
  title: '工小策',
  subtitle: '营销风控智能体平台',
};

const N = 8;

async function press(d, keys, hold = 600) {
  await d.safe(`press ${keys}`, () => d.page.keyboard.press(keys));
  if (hold) await d.beat(hold);
}

async function typeText(d, text, hold = 500) {
  await d.safe(`type ${text}`, () => d.page.keyboard.type(text, { delay: 18 }));
  if (hold) await d.beat(hold);
}

async function showDiagram(d, hold = 2600) {
  await d.js(() => window.__demo.diagram());
  await d.beat(hold);
  await d.js(() => window.__demo.diagramOff());
}

export async function perform(d, ctxUrls = {}) {
  await d.titleCard('工小策', '营销风控智能体平台',
    '信号入池 · 智能研判 · 派单到人 · 闭环进化');
  await d.titleOff(420);
  await d.cursorOn();

  /* 片头项目介绍：一句话定位 + 全链路流程图 */
  await d.say('在银行，海量信号沉睡在数据底座中。工小策将风险预警与营销商机，转化为有人承接、全程可溯的业务行动', null, {
    during: async () => { await showDiagram(d, 2400); },
  });

  await d.chapter(1, N, '驾驶舱态势', '营销与风控双线并进，实时掌控资产态势', 620);
  await d.say('统一驾驶舱纳管营销与风控两条业务线，实时掌控全行商机转化与资产风险敞口', null, {
    during: async () => {
      await d.scroll(430, { hold: 180 });
      await d.click({ text: '在途商机' }, { dur: 360, settle: 900 });
    },
  });

  await d.chapter(2, N, '场景与调度', '统一治理二十二类场景，按优先级队列与时刻表调度', 620);
  await d.say('平台统一治理二十二类核心业务场景，按优先级队列与调度时刻，实现信号的自动感知与分发', null, {
    during: async () => {
      await d.goto('/scenes', { settle: 700 });
      await d.pan({ step: 390, pause: 260, max: 2 });
      await d.goto('/scheduler', { settle: 800 });
    },
  });

  await d.chapter(3, N, '智能体研判', '八类跨域工具多轮 ReAct 探索，决策过程全程透明', 620);
  await d.say('研判环节由核心智能体承接。面对进线信号，模型通过 ReAct 循环，自主调取信贷流水、押品状态与外部舆情进行多轮交叉验证', null, {
    during: async () => {
      await d.goto('/scene/RK-01?tab=flow', { settle: 800 });
      await d.scroll(220, { hold: 240 });
    },
  });
  await d.say('每一步取数理由、回溯窗口与返回明细完全透明，让 AI 的决策过程清晰可查、杜绝黑盒', null, {
    during: async () => {
      await d.click({ role: 'button', name: '触发一次推送' }, { dur: 360, settle: 200 });
      await d.zoomTo(null, { at: [1350, 460], scale: 1.22, dur: 600, hold: 400 });
      await d.safe('wait trace button', () => d.page.getByRole('button', { name: /查看 Trace/ })
        .waitFor({ state: 'visible', timeout: 30000 }));
      await d.zoomOut();
      await d.beat(400);
    },
  });

  await d.chapter(4, N, '人工复核', '研判后设置主管确认门槛，动作话术审慎把关', 620);
  await d.say('针对重大风险场景，支持在研判后设置人工确认门禁，处置建议与话术经主管把关后方可下发', null, {
    during: async () => {
      await d.click({ css: '.flow-palette .ant-switch' }, { dur: 320, settle: 700 });
      await d.click({ role: 'button', name: '触发一次推送' }, { dur: 360, settle: 200 });
      await d.safe('wait confirm button', () => d.page.getByRole('button', { name: /确认，继续流转/ })
        .waitFor({ state: 'visible', timeout: 30000 }));
      await d.click({ role: 'button', name: /确认，继续流转/ }, { dur: 340, settle: 900 });
    },
  });

  await d.chapter(5, N, '客户联动', '共享客户图谱底座，风险穿透并联动营销刹车', 620);
  await d.say('共享客户图谱底座：客户风险一旦劣变，担保圈主体一键穿透排查，同时系统自动冻结该客户名下的在途营销，防止盲目授信', null, {
    during: async () => {
      await d.goto('/customer/C001', { settle: 700 });
      await d.click({ css: '.ant-segmented-item:has-text("2 度")' }, { dur: 320, settle: 380 });
      await d.click({ role: 'button', name: /顺着担保关系查一圈/ }, { dur: 360, settle: 900 });
      await d.click({ role: 'button', name: /去风控工作台查看/ }, { dur: 320, settle: 650 });
      await d.goto('/marketing', { settle: 520 });
      await d.click({ css: '.ant-segmented-item:has-text("看板")' }, { dur: 320, settle: 420 });
    },
  });

  await d.chapter(6, N, '收件箱与工单交付', '待办直达员工收件箱，证据链与产品准入同屏交付', 620);
  await d.say('工单直达员工收件箱：不仅给出定级结论，更将数据证据链、行动时限与准入校验后的产品方案完整交付', null, {
    during: async () => {
      await d.goto('/inbox', { settle: 600 });
      await d.beat(600);
      const orderId = await d.js(() => {
        const s = JSON.parse(localStorage.getItem('zhice-state-v4') || '{}');
        const rk1 = (s.orders || []).find((o) => o.scene === 'RK-01' && o.analysis);
        return rk1?.id || (s.orders || [])[0]?.id || 'O-1001';
      });
      await d.goto(`/order/${orderId}`, { settle: 700 });
      await d.zoomTo(null, { at: [820, 485], scale: 1.28, dur: 620, hold: 360 });
    },
  });
  await d.say('一线的采纳与评价实时沉淀为评测用例，反哺驱动研判 Skill 的回归测试与版本迭代', null, {
    during: async () => {
      await d.click({ role: 'button', name: /一键采纳建议/ }, { dur: 340, settle: 360 });
      await d.click({ role: 'button', name: /有用/ }, { dur: 320, settle: 300 });
      await d.zoomOut();
    },
  });

  await d.chapter(7, N, '合规追溯', '全链路 Trace 可观测，门禁拦截与审计流水留痕', 620);
  await d.say('全链路 Trace 完整记录每一次模型推理、工具耗时与 Token 消耗，实现 OpenTelemetry 标准化观测', null, {
    during: async () => {
      await d.goto('/runs', { settle: 600 });
      const runId = await d.js(() => {
        const s = JSON.parse(localStorage.getItem('zhice-state-v4') || '{}');
        const rk1Run = (s.runs || []).find((r) => r.scene === 'RK-01' && r.engine === 'agent');
        return rk1Run?.id || (s.runs || [])[0]?.id;
      });
      if (runId) {
        await d.goto(`/trace/${runId}`, { settle: 700 });
      } else {
        await d.click({ css: '.ant-table-row' }, { dur: 320, settle: 600 });
      }
      await d.click({ css: '.ant-tabs-tab:has-text("全部节点")' }, { dur: 320, settle: 380 });
      await d.zoomTo(null, { at: [860, 420], scale: 1.20, dur: 500, hold: 200 });
    },
  });
  await d.say('脱敏过滤、禁用话术拦截与置信度门禁强制生效，每一次操作均落入合规审计台账', null, {
    during: async () => {
      await d.zoomOut();
      await d.click({ css: '.ant-tabs-tab:has-text("工具调用")' }, { dur: 320, settle: 360 });
      await d.click({ css: '.ant-tabs-tab:has-text("产出与回执")' }, { dur: 320, settle: 380 });
      await d.goto('/guardrails', { settle: 620 });
      await d.scroll(430, { hold: 220 });
      await d.goto('/audit', { settle: 620 });
    },
  });

  await d.chapter(8, N, '一线闭环', '严格岗位权限隔离，移动端承接与回执回填', 620);
  await d.say('严格的岗位权限隔离，让客户经理在移动端只需专注名下工单的处置与回执回填', null, {
    during: async () => {
      await d.click('.role-chip', { dur: 320, settle: 240 });
      await d.click({ css: '.ant-dropdown-menu-item:has-text("张明")' }, { dur: 320, settle: 600 });
      await d.click({ css: '.ant-segmented-item:nth-child(2)' }, { dur: 320, settle: 460 });
    },
  });
  await d.say('工单直达手机待办，回执实时写回台账，命令面板实现全局资源敏捷直达', null, {
    during: async () => {
      await press(d, 'Control+K', 180);
      await typeText(d, 'RK-01', 260);
      await d.click({ css: '.cmdk-item:has-text("RK-01")' }, { dur: 300, settle: 500 });
    },
  });
  await d.say('从信号感知、智能研判、分发执行到评价进化，工小策完成了银行作业的真正闭环');

  await d.zoomOut();
  await d.sayOff(180);
  await d.cursorOff();
  await d.titleCard('工小策', '把数据信号转化为业务行动',
    '责任到人 · 全程可溯 · 持续进化', 2600);
}
