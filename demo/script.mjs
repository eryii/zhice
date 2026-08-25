/* 演示录制 · 剧本（产品介绍片）
 *
 * 面向没见过这套系统的人：先说清楚它解决什么问题，再说链路怎么跑，最后落到交付了什么。
 *   平台定位 → 处理流程（流程图）→ 场景执行 → 研判交付 → 风险联动 → 过程管控 → 业务价值
 *
 * 几条口径：
 *   · 解说先立论、画面当证据，不描述屏幕上有什么——「看图说话」撑不起一支产品片
 *   · 按产品讲，不出现技术栈，不出现「演示 / 模拟 / 本地数据」这类字眼
 *   · 段落标题用书面词，不用「管得住」这种口语
 *   · 放大只用在真正需要看清字的地方（工单研判那一屏），不做装饰性推拉
 *   · 段落标记走字幕带里的角标，画面不停——全屏停顿会把片子切成一段一段
 *
 * 为什么没有工小数（数据湖与用数平台）的实拍：演示站点不带库连接，它那两页只会显示
 * 空状态。上游关系改由流程图里的「行内数据 / 线索识别」两个节点交代。
 *
 * 节奏由配音时长决定（先 narrate.mjs 合成，record.mjs 按每段实际长度停留）。
 * say() 的 during 让动作和解说同时走，片长才压得住。
 */

export const meta = {
  title: '工小策',
  subtitle: '营销风控智能体平台',
};

const N = 7;   // 段落数，决定字幕带上沿那条进度走到哪一格

export async function perform(d) {
  /* ══════════ 片头 ══════════ */
  await d.titleCard('工小策', '营销风控智能体平台',
    '让每一条数据信号，都落到一个人身上');
  await d.titleOff(600);
  await d.cursorOn();

  /* ══════════ 01 · 平台定位 ══════════ */
  await d.chapter(1, N, '平台定位', '它解决什么问题');

  await d.goto('/dashboard', { settle: 600 });
  await d.say('银行不缺数据，缺的是把数据变成行动的那一步');
  await d.say('风险与商机每天都在冒出来，人工看不过来，规则告警又没人认领');
  await d.say('所以这套平台不做看板，只做一件事：把信号办成有人负责的事', null, {
    during: () => d.scroll(430, { hold: 0 }),
  });

  /* ══════════ 02 · 处理流程 ══════════ */
  await d.chapter(2, N, '处理流程', '一条信号怎么变成一次客户行动');

  await d.js(() => window.__demo.diagram());
  await d.say('识别之后六个智能体接手：取数、研判、给建议、过合规、派到人');
  await d.say('全程无人干预，每一步都留下可复核的痕迹');
  await d.js(() => window.__demo.diagramOff());
  await d.beat(500);

  /* ══════════ 03 · 场景执行 ══════════ */
  await d.chapter(3, N, '场景执行', '调度、策略与作业流');

  await d.goto('/scene/RK-01?tab=flow', { settle: 700 });
  await d.say('业务要调整的不是代码，是这条作业流', null, {
    during: async () => {
      await d.click({ css: '.ant-select-selector' }, { dur: 500, settle: 380 });
      await d.click({ css: '.ant-select-item-option:has-text("高风险")' },
        { dur: 420, settle: 300 });
    },
  });
  await d.say('一次完整处理四秒，产出的不是提醒，是一张带责任人和时限的工单', null, {
    during: async () => {
      await d.click({ role: 'button', name: '触发一次推送' }, { dur: 480, settle: 200 });
      await d.safe('wait run', () => d.page.getByRole('button', { name: /查看 Trace/ })
        .waitFor({ state: 'visible', timeout: 30000 }));
    },
  });
  await d.beat(1400);

  const ids = await d.js(() => {
    const s = JSON.parse(localStorage.getItem('zhice-state-v4') || '{}');
    return { order: (s.orders || [])[0]?.id || null, run: (s.runs || [])[0]?.id || null };
  }) || {};

  /* ══════════ 04 · 研判交付 ══════════ */
  await d.chapter(4, N, '研判交付', '结论、依据与处置');

  await d.goto(`/order/${ids.order || ''}`, { settle: 700 });
  await d.say('结论后面挂得住依据，是模型敢不敢用在授信场景上的分界线', null, {
    // 这一屏的字最小，而它恰恰是全片最该看清的地方——只有这里推近
    during: async () => {
      await d.scroll(400, { hold: 150 });
      await d.zoomTo(null, { at: [820, 430], scale: 1.32, dur: 700 });
    },
  });
  await d.say('拿不出出处的判断，会在合规环节被直接拦下');

  /* ══════════ 05 · 风险联动 ══════════ */
  await d.chapter(5, N, '风险联动', '同一客户底座上的两条线');

  await d.goto('/customer/C001', { settle: 700 });
  await d.say('营销和风控最怕各算各的：一边在授信复审，一边还在推产品', null, {
    during: () => d.scroll(400, { hold: 0 }),
  });
  await d.say('同一客户底座，风险一红，在途营销当场冻结，担保圈同步建单', null, {
    during: () => d.click({ role: 'button', name: /顺着担保关系查一圈/ },
      { dur: 520, settle: 900 }),
  });
  await d.beat(900);

  /* ══════════ 06 · 过程管控 ══════════ */
  await d.chapter(6, N, '过程管控', '合规校验与全链路留痕');

  await d.goto('/guardrails', { settle: 700 });
  await d.say('脱敏、禁用话术、依据溯源是门禁，不是提示，不过就退回重写');
  await d.say('每次处理都能摊开成调用树，谁改了什么全程留痕', null, {
    during: async () => {
      await d.goto(`/trace/${ids.run || ''}`, { settle: 800 });
      await d.beat(1200);
      await d.goto('/audit', { settle: 600 });
    },
  });

  /* ══════════ 07 · 业务价值 ══════════ */
  await d.chapter(7, N, '业务价值', '交付到一线');

  await d.click('.role-chip', { dur: 500, settle: 420 });
  await d.click({ css: '.ant-dropdown-menu-item:has-text("张明")' }, { dur: 500, settle: 900 });
  await d.say('客户经理不必学新系统，工单直接落到手机，回执再写回台账', null, {
    during: () => d.click({ css: '.ant-segmented-item:nth-child(2)' },
      { dur: 480, settle: 700 }),
  });
  await d.say('一条沉睡的信号，就此变成一次有人负责、可追溯、能评价的客户行动');

  /* ══════════ 片尾 ══════════ */
  await d.zoomOut();
  await d.sayOff(200);
  await d.cursorOff();
  await d.titleCard('工小策', '把数据信号，转化为一线业务动作',
    '责任到人　·　全程可溯　·　结果可评');
}
