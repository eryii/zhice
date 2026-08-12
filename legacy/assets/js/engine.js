/* 智策 · 智能体小组引擎
 * 模拟一次推送的六步编排：筛选→取数→分析→建议→审查→分发。
 * 约定：本文件不碰 DOM；对外只暴露 run()/confirmPending()/relatedScan()，
 * 过程通过事件总线广播（run:start / agent:start / agent:done / agent:waiting / run:done），
 * 模型调用收敛在 invokeModel()——将来接真实模型只改这一个函数。
 */
(function (ZC) {
  'use strict';
  const st = () => ZC.store.state;
  const BANNED = ['必然违约', '肯定坏账', '保证收益', '稳赚', '必涨'];
  const AGENT_NAMES = {}; ZC.SEED.AGENTS.forEach(a => AGENT_NAMES[a.id] = a.name);

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const managerRole = c => {
    if (!c) return 'li';
    if (c.manager === '张明') return 'zhang';
    if (c.manager === '李静') return 'li';
    return null; // 孙丽/刘伟等非可切换角色
  };

  /* ---------- 模型调用（mock 收敛点；换真实现只改这里） ---------- */
  function invokeModel(req) {
    // req: {agent, scene, skillVer, customer, script, simulate}
    if (req.simulate === 'timeout') {
      return { data: null, degraded: true, degradeReason: '模型调用超时（8s），责任链降级为规则模板', usage: { input: 0, output: 0 } };
    }
    return {
      data: buildAnalysis(req),
      degraded: false,
      usage: { input: 1800 + Math.floor(Math.random() * 900), output: 420 + Math.floor(Math.random() * 260), cached: 1200 },
    };
  }

  /* ---------- 结构化分析合成（按场景 × Skill 版本出内容） ---------- */
  function buildAnalysis(req) {
    const { scene, customer, script, skillVer } = req;
    const withEvidence = !(scene.code === 'RK-01' && skillVer === '2.0.0'); // 旧版无依据引用，用于回滚对比
    const ev = (field, val) => withEvidence ? { field, value: val } : null;
    const cName = customer ? customer.name : '（无特定客户）';
    const exp = customer ? customer.exposure : { credit: 0, used: 0, guarantee: 0 };
    let a = { conclusion: '', riskLevel: script.level, confidence: 0.86, points: [], skillVersion: skillVer };

    switch (scene.code) {
      case 'RK-01': {
        const high = script.level === '红' || script.level === '橙';
        a.conclusion = high
          ? `${cName}发生重大负面舆情，与我行 ${ZC.fmtMoney(exp.used)} 用信敞口叠加，建议立即启动风险排查并提交授信复审。`
          : `${cName}负面舆情等级较低，暂不影响授信，建议纳入观察名单。`;
        a.confidence = high ? 0.88 : 0.79;
        a.points = [
          { text: `舆情核心事实：${script.title}`, evidence: ev('news_search.result[0]', script.title) },
          { text: `我行敞口：授信 ${ZC.fmtMoney(exp.credit)}，用信 ${ZC.fmtMoney(exp.used)}，对外担保 ${ZC.fmtMoney(exp.guarantee)}`, evidence: ev('credit_exposure.total', exp.used + '万') },
          { text: high ? '按《风险预警管理办法》第十二条，执行标的超敞口 10%，须 4 小时内启动排查' : '处罚金额未达重大风险阈值', evidence: ev('policy_lookup.K-001', '《授信客户风险预警管理办法》第十二条') },
        ];
        if (customer && customer.tags.includes('担保圈A')) {
          a.points.push({ text: '客户处于担保圈A（5 家主体，圈内担保 1.15 亿），存在传导风险，建议联动 RK-02 排查', evidence: ev('graph_query.circle', '担保圈A · 5 主体') });
        }
        if (!withEvidence) a.confidence = 0.71; // 旧版：无依据 → 审查员将标低置信
        break;
      }
      case 'RK-02': {
        a.conclusion = `担保圈A 风险源为宏远建设（被执行 2,300 万），沿担保链可能传导至 4 家主体，建议 24 小时内逐户排查。`;
        a.points = [
          { text: '传导路径①：宏远建设 ↔ 蓝天物流（互保 5,000 万），蓝天物流为最大风险承接方', evidence: ev('graph_query.path', '宏远↔蓝天 互保') },
          { text: '传导路径②：宏远建设 → 恒信商贸 → 金桥实业（连环保证）', evidence: ev('graph_query.path', '连环保证链') },
          { text: '圈内合计用信 3.02 亿，其中弱评级主体（BB+ 及以下）敞口 1,800 万', evidence: ev('credit_exposure.circle', '3.02亿') },
          { text: '按《担保圈风险管理指引》第七条，应 24 小时内完成圈内全部主体排查', evidence: ev('policy_lookup.K-005', '《担保圈风险管理指引》第七条') },
        ];
        a.confidence = 0.84;
        break;
      }
      case 'RK-04': {
        a.conclusion = `${cName}核心押品评估价下调 18%，抵押率升至 74%，逼近 75% 红线，建议 5 个工作日内重估并追加担保。`;
        a.points = [
          { text: '押品「滨湖商业广场 B 座」最新评估价 3.28 亿，较上次 -18%', evidence: ev('collateral.eval', '3.28亿 / -18%') },
          { text: '当前抵押率 74%，红线 75%，缓冲仅 1 个百分点', evidence: ev('collateral.ltv', '74%') },
          { text: '按《押品管理办法》第八条，越红线须 5 个工作日内重估', evidence: ev('policy_lookup.K-002', '《押品管理办法》第八条') },
        ];
        a.confidence = 0.87;
        break;
      }
      case 'RK-07': {
        a.conclusion = `${cName}逾期 62 天越档，还款来源由经营回款转为股东借款，劣变趋势明确，建议下迁次级并启动资产保全预案。`;
        a.points = [
          { text: '本金逾期 62 天，越 60 天分类档', evidence: ev('loan.overdue_days', '62') },
          { text: '近三月经营回款占比由 78% 降至 22%，还款依赖股东借款', evidence: ev('txn.repay_source', '22%') },
          { text: '按《贷款风险分类指引》，应划分为次级类及以下', evidence: ev('policy_lookup.K-003', '《贷款风险分类指引》') },
          { text: '名下押品（厂房）尚未查封，建议尽快办理预登记', evidence: ev('collateral.status', '未查封') },
        ];
        a.confidence = 0.9;
        break;
      }
      case 'RK-11': {
        a.conclusion = '【行业要报】纺织出口订单指数环比 -6.2%，连续三月下滑；辖内涉及授信客户 1 户（天顺纺织，敞口 3,900 万），请贷后条线关注。';
        a.points = [
          { text: '海关出口订单指数连续三月下滑', evidence: ev('news_search.industry', '-6.2%') },
          { text: '辖内涉纺织行业授信 1 户 / 3,900 万', evidence: ev('credit_exposure.industry', '3900万') },
        ];
        a.confidence = 0.82;
        break;
      }
      case 'MK-01': {
        a.conclusion = `${cName}为高潜力新注册企业（注册资本 2,000 万、股东含上市公司参股），建议 3 日内上门拜访，以结算+代发切入。`;
        a.points = [
          { text: '注册资本 2,000 万，软件信息业，处于高新区政策扶持目录', evidence: ev('customer_profile.reg', '2000万/高新区') },
          { text: '股东背景含上市公司参股，后续存在发薪与研发投入结算需求', evidence: ev('customer_profile.holder', '上市公司参股') },
          { text: '同园区我行已服务 12 户同业态客户，可用园区案例切入', evidence: ev('crm.park_peers', '12户') },
        ];
        a.confidence = 0.77;
        break;
      }
      case 'MK-07': {
        a.conclusion = `星辰控股 15 亿中票 90 天后到期，合并负债率 68.4% 越阈值，存在确定性再融资需求；风险预检（RK-03）：集团统一授信占用 77%，剩余额度可承接承销，不涉超限。`;
        a.points = [
          { text: '15 亿中期票据 2026-11-03 到期，再融资窗口约 60 天', evidence: ev('bond.maturity', '2026-11-03') },
          { text: '合并资产负债率 68.4%，越 65% 监控阈值，直接增贷空间有限，债券承销更适配', evidence: ev('finance.leverage', '68.4%') },
          { text: '【风险预检 RK-03】集团统一授信 8 亿占用 6.2 亿（77%），承销业务不占用信贷额度，无超限风险', evidence: ev('group_credit.usage', '77%') },
          { text: '他行动向：两家股份行近期对集团做过路演，窗口竞争激烈', evidence: ev('crm.competitor', '2家股份行') },
        ];
        a.confidence = 0.81;
        break;
      }
      default: {
        // 向导新增场景（如 MK-06）走通用模板
        a.conclusion = `${cName}命中「${scene.name}」信号：${script.title}。建议按场景动作「${scene.action}」跟进。`;
        a.points = [
          { text: script.detail || script.title, evidence: ev('signal.raw', script.title) },
          { text: `客户当前敞口：用信 ${ZC.fmtMoney(exp.used)} / 授信 ${ZC.fmtMoney(exp.credit)}`, evidence: ev('credit_exposure.total', exp.used + '万') },
        ];
        a.confidence = 0.75;
      }
    }
    // 演示"禁用话术"剧本：把原文的绝对化表述带进初稿
    if (req.script.title.includes('必然违约') || (req.script.detail || '').includes('必然违约')) {
      a.conclusion = `${cName}涉重大诉讼，后续必然违约，建议立即压退。`;
      a.confidence = 0.83;
    }
    return a;
  }

  /* ---------- 建议卡合成 ---------- */
  function buildAdvice(scene, customer, analysis, script) {
    const high = ['红', '橙'].includes(script.level);
    if (scene.engine === 'mk') {
      const prodMap = { 'MK-01': ['对公结算套餐（含网银）', '薪管家代发方案'], 'MK-07': ['中期票据承销', '银团贷款安排'] };
      const prods = prodMap[scene.code] || ['现金管理·天添利'];
      return {
        actions: [
          { title: '3 日内上门拜访', owner: '客户经理', priority: '高' },
          { title: `推介产品：${prods.join('、')}`, owner: '客户经理', priority: '高' },
          { title: '拜访后 24h 内回填走访结论', owner: '客户经理', priority: '中' },
        ],
        script: scene.code === 'MK-07'
          ? '「贵集团中票 11 月初到期，我们注意到当前利率窗口较发行时下行约 40BP。我行承销团队可以在两周内出具续发方案，且承销不占用贵集团在我行的信贷额度——想约您本周做一次 30 分钟的方案预沟通。」'
          : '「恭喜公司落户高新区！园区里已有 12 家科技企业在用我行的结算+代发组合，开户当天网银即可用。我们把材料清单提前发您，上门一次办结，不耽误公司开业节奏。」',
        products: prods, successProb: scene.code === 'MK-07' ? 0.44 : 0.58, estValue: scene.code === 'MK-07' ? 15000 : 300,
      };
    }
    return {
      actions: high ? [
        { title: '4 小时内完成首轮风险排查并反馈', owner: '风控专员', priority: '紧急' },
        { title: '冻结新增用信，提交授信复审', owner: '信贷审查', priority: '高' },
        { title: '视排查结论决定是否启动资产保全', owner: '风控专员', priority: '高' },
      ] : [
        { title: '纳入观察名单，双周复查', owner: '风控专员', priority: '中' },
      ],
      script: null, successProb: null, estValue: null,
    };
  }

  /* ---------- 审查员：合规检查 ---------- */
  function runGuardrails(scene, analysis, advice, script, spanEvents) {
    const hits = [];
    const now = ZC.clock.now();
    const record = (rule, detail, action) => {
      const hit = { time: now, rule, scene: scene.code, detail, action };
      hits.push(hit); st().guardrailHits.unshift(hit);
      spanEvents.push({ time: Date.now(), name: 'guardrail.' + rule, payload: detail });
    };
    // 1) 脱敏
    let raw = (script.detail || '') + ' ' + analysis.conclusion;
    const phone = raw.match(/1[3-9]\d{9}/); const idno = raw.match(/\d{17}[\dX]/);
    if (phone || idno) {
      if (phone) script.detail = script.detail.replace(phone[0], ZC.maskPhone(phone[0]));
      if (idno) script.detail = script.detail.replace(idno[0], ZC.maskId(idno[0]));
      record('mask', `命中敏感信息（${phone ? '手机号' : ''}${phone && idno ? '、' : ''}${idno ? '证件号' : ''}），已自动改写：${phone ? ZC.maskPhone(phone[0]) : ''} ${idno ? ZC.maskId(idno[0]) : ''}`, '自动改写');
    }
    // 2) 禁用话术 → 打回重生成
    let regenerated = false;
    BANNED.forEach(p => {
      if (analysis.conclusion.includes(p) || analysis.points.some(x => x.text.includes(p))) {
        const before = analysis.conclusion;
        analysis.conclusion = analysis.conclusion
          .replace(/后续必然违约，建议立即压退/g, '存在较高违约风险，建议审慎评估后有序压退')
          .replace(new RegExp(p, 'g'), '存在较高风险');
        analysis.points.forEach(x => x.text = x.text.replace(new RegExp(p, 'g'), '存在较高风险'));
        record('banned', `命中禁用话术「${p}」，已打回重生成（第 1 次）。改写前：${before.slice(0, 40)}…`, '打回重生成');
        regenerated = true;
      }
    });
    // 3) 依据可溯
    const missing = analysis.points.filter(p => !p.evidence).length;
    if (missing > 0) {
      analysis.confidence = Math.min(analysis.confidence, 0.58);
      record('evidence', `${missing} 个要点缺少 evidence 引用（Skill v${analysis.skillVersion}），标记低置信`, '标低置信 + 人工复核');
    }
    // 4) 置信度门禁
    let humanReview = false;
    if (analysis.confidence < 0.6) { humanReview = true; record('confidence', `置信度 ${analysis.confidence.toFixed(2)} < 0.6，转人工复核队列`, '转人工复核'); }
    // 5) 高风险人工确认
    if (['红', '橙'].includes(script.level) && scene.engine === 'rk') {
      humanReview = true;
      record('humanreview', `风险等级 ${script.level}，按门禁要求主管确认后触达（演示环境自动视为已确认）`, '主管确认');
    }
    return { hits, humanReview, regenerated, verdict: humanReview ? '放行（附人工复核标记）' : '放行' };
  }

  /* ---------- 主流程 ---------- */
  const pendingConfirms = {}; // runId -> resolve

  async function run(sceneCode, opts) {
    opts = opts || {};
    const scenarioKey = opts.scenario || 'normal';
    const scene = ZC.store.scene(sceneCode);
    if (!scene || !scene.impl) throw new Error('场景未实现：' + sceneCode);
    const scripts = ZC.SEED.SCENARIO_SCRIPTS[sceneCode] || {};
    const script = JSON.parse(JSON.stringify(scripts[scenarioKey] || scripts.normal || scene.wizardScript || {
      customer: null, level: '绿', title: scene.name + ' 信号命中', detail: scene.signal
    }));
    const skill = ZC.store.skillByScene(sceneCode);
    const skillVer = opts.skillVersion || (skill ? skill.active : '-');
    const customer = script.customer ? ZC.store.customer(script.customer) : null;
    const squad = scene.squad || ['filter', 'dispatch'];
    const delay = opts.fast ? 30 : (opts.stepMs || 520);

    const runId = ZC.store.nextRunId();
    const t0 = Date.now();
    const runRec = {
      id: runId, scene: sceneCode, engine: scene.engine, time: ZC.clock.now(),
      skillVersion: skillVer, source: opts.source || 'manual', status: 'running',
      durMs: 0, counts: { signals: 0, orders: 0, delivered: 0 }, degraded: false,
      guardrails: 0, spans: [], scenario: scenarioKey,
    };
    st().runs.unshift(runRec);
    ZC.emit('run:start', { runId, scene: sceneCode, squad });

    const span = (name, kind, parent, fn) => {
      const s = { spanId: ZC.uid('sp'), parentSpanId: parent, name, kind, start: Date.now() - t0, end: null, status: 'ok', attrs: {}, events: [] };
      runRec.spans.push(s);
      return s;
    };
    const root = span('squad.run · ' + sceneCode, 'squad', null);
    root.attrs = { 'skill.version': skillVer, scenario: scenarioKey, source: runRec.source };

    let analysis = null, advice = null, guard = null, order = null, extraOrders = [], deliveries = [];

    for (const agentId of squad) {
      ZC.emit('agent:start', { runId, agent: agentId });
      const s = span('agent.' + agentId + ' · ' + AGENT_NAMES[agentId], 'agent', root.spanId);
      await sleep(delay * (0.6 + Math.random() * 0.7));

      if (agentId === 'filter') {
        const sigId = ZC.store.nextSigId();
        st().signals.unshift({ id: sigId, scene: sceneCode, customerId: script.customer, level: script.level, title: script.title, time: ZC.clock.now(), status: 'picked' });
        runRec.counts.signals = (script.batch ? script.batch.length : 1);
        s.attrs = { 命中信号: runRec.counts.signals, 去重合并: '同源 24h 窗口', 紧急度: script.level + '级' };
        s.events.push({ time: Date.now() - t0, name: 'signal.picked', payload: script.title });
      }

      if (agentId === 'collect') {
        const tools = sceneCode === 'RK-01' ? ['customer_profile', 'credit_exposure', 'graph_query', 'news_search']
          : sceneCode.startsWith('MK') ? ['customer_profile', 'credit_exposure', 'product_match']
          : ['customer_profile', 'credit_exposure', 'graph_query', 'policy_lookup'];
        for (const tname of tools) {
          const ts = span('tool.' + tname, 'tool', s.spanId);
          await sleep(opts.fast ? 10 : 90 + Math.random() * 120);
          ts.end = Date.now() - t0;
          ts.attrs = { 入参: script.customer || '-', 返回: tname === 'graph_query' ? (customer ? ZC.store.neighbors(customer.id, null, 1).nodes.length + ' 个关联主体' : '0') : 'mock 数据包' };
        }
        s.attrs = { 工具调用: tools.length, 上下文包: '客户画像 + 敞口 + 关系 + 知识片段' };
      }

      if (agentId === 'analyze') {
        const ms = span('model.invoke · claude-fable-5(mock)', 'model', s.spanId);
        await sleep(opts.fast ? 20 : 300 + Math.random() * 300);
        const res = invokeModel({ agent: 'analyze', scene, skillVer, customer, script, simulate: script.simulate });
        ms.end = Date.now() - t0;
        if (res.degraded) {
          runRec.degraded = true;
          ms.status = 'degraded';
          ms.attrs = { degraded: true, 原因: res.degradeReason };
          s.status = 'degraded';
          analysis = { conclusion: `【规则模板降级】${script.title}。请人工补充分析后处置。`, riskLevel: script.level, confidence: 0.5, points: [{ text: script.detail || script.title, evidence: { field: 'signal.raw', value: script.title } }], skillVersion: skillVer, degraded: true };
        } else {
          analysis = res.data;
          ms.attrs = { 'tokens.in': res.usage.input, 'tokens.out': res.usage.output, 'tokens.cached': res.usage.cached, 结构化输出: '符合 outputSchema' };
        }
        s.attrs = { 结论: analysis.conclusion.slice(0, 50) + '…', 置信度: analysis.confidence, 要点数: analysis.points.length };
      }

      if (agentId === 'advise') {
        advice = buildAdvice(scene, customer, analysis, script);
        s.attrs = { 行动项: advice.actions.length, 匹配产品: (advice.products || []).join('、') || '—' };
        // 人工确认点
        const mode = (scene.intervention || {})[agentId];
        if (mode === 'confirm' && !opts.autoConfirm) {
          s.status = 'awaiting_human';
          ZC.emit('agent:waiting', { runId, agent: agentId, advice, analysis });
          await new Promise(resolve => { pendingConfirms[runId] = resolve; });
          s.status = 'ok';
          s.events.push({ time: Date.now() - t0, name: 'human.confirmed', payload: '人工确认通过' });
        } else if (mode === 'confirm') {
          s.events.push({ time: Date.now() - t0, name: 'human.confirmed', payload: '（快速模式自动确认）' });
        }
      }

      if (agentId === 'review') {
        if (!analysis) analysis = { conclusion: script.title, riskLevel: script.level, confidence: 0.9, points: [], skillVersion: skillVer };
        guard = runGuardrails(scene, analysis, advice, script, s.events);
        runRec.guardrails = guard.hits.length;
        s.attrs = { 命中: guard.hits.length + ' 条', 结论: guard.verdict, 人工复核: guard.humanReview ? '是' : '否' };
        if (guard.regenerated) s.attrs['重生成'] = '1 次';
      }

      if (agentId === 'dispatch') {
        const targets = script.batch || (script.customer ? [script.customer] : [null]);
        for (const cid of targets) {
          const c = cid ? ZC.store.customer(cid) : null;
          const assignee = scene.engine === 'mk' ? (managerRole(c) || 'zhang') : (managerRole(c) === 'zhang' ? 'li' : (managerRole(c) || 'li'));
          if (!scene.silent) {
            const o = {
              id: ZC.store.nextOrderId(), scene: sceneCode, engine: scene.engine, customerId: cid,
              title: (c ? c.name : '') + ' · ' + scene.name, level: script.level, status: 'NEW',
              assignee, createdAt: ZC.clock.now(), slaDue: ZC.clock.now() + (scene.sla || 24) * 3600e3,
              aiSummary: analysis ? analysis.conclusion : script.title,
              analysis, advice, runId, humanReview: guard ? guard.humanReview : false,
              value: advice ? advice.estValue : null, prob: advice ? advice.successProb : null,
              timeline: [{ time: ZC.clock.now(), text: `AI 推送生成工单（${runId} · Skill v${skillVer}）` }],
            };
            if (cid !== targets[0]) { o.analysis = null; o.aiSummary = script.title; } // 批量副单简化
            st().orders.unshift(o);
            if (!order) order = o; else extraOrders.push(o);
            runRec.counts.orders++;
            const msg = { id: ZC.uid('msg'), to: assignee, channel: 'todo', title: `【${scene.engine === 'mk' ? '商机' : '风险'}·${script.level}级】` + o.title, body: o.aiSummary.slice(0, 60), orderId: o.id, time: ZC.clock.now(), receipt: 'sent' };
            st().inbox.unshift(msg); deliveries.push(msg);
          } else {
            const ch = scene.channel || 'mail';
            const to = scene.engine === 'mk' ? 'zhang' : 'li';
            const msg = { id: ZC.uid('msg'), to, channel: ch, title: (ch === 'mail' ? '【邮件】' : '【信息号】') + script.title, body: analysis ? analysis.conclusion : (script.detail || script.title), time: ZC.clock.now(), receipt: 'sent' };
            st().inbox.unshift(msg); deliveries.push(msg);
          }
          runRec.counts.delivered++;
          const ds = span('delivery.' + (scene.silent ? (scene.channel || 'mail') : 'todo'), 'delivery', s.spanId);
          ds.end = Date.now() - t0;
          ds.attrs = { 收件人: c ? (c.manager + '（' + (assignee || 'li') + '）') : '条线群发', 渠道: scene.silent ? (scene.channel || 'mail') : '待办+工单' };
        }
        // ---- 双擎联动：风险 → 营销刹车 ----
        if (scene.brake && script.level === '红' && script.customer) {
          const frozen = st().orders.filter(o => o.customerId === script.customer && o.engine === 'mk' && ['NEW', 'WORKING'].includes(o.status));
          frozen.forEach(o => {
            o.status = 'FROZEN';
            o.timeline.push({ time: ZC.clock.now(), text: `双擎联动：${sceneCode} 红色风险命中，营销工单自动冻结（${runId}）` });
          });
          if (frozen.length) {
            s.events.push({ time: Date.now() - t0, name: 'linkage.brake', payload: `冻结在途营销工单 ${frozen.length} 条` });
            ZC.store.audit('系统', '双擎联动·营销刹车', `${customer.name} 红色风险，冻结营销工单 ${frozen.map(o => o.id).join('、')}`);
            ZC.emit('linkage:brake', { customer: script.customer, count: frozen.length });
          }
        }
        s.attrs = { 触达: runRec.counts.delivered + ' 人次', 生成工单: runRec.counts.orders };
      }

      s.end = Date.now() - t0;
      ZC.emit('agent:done', { runId, agent: agentId, status: s.status });
    }

    root.end = Date.now() - t0;
    runRec.durMs = root.end;
    runRec.status = runRec.degraded ? 'degraded' : 'ok';
    ZC.store.save();
    // 回执推进：发送 → 送达 → 已读
    deliveries.forEach((m, i) => {
      setTimeout(() => { m.receipt = 'delivered'; ZC.store.save(); ZC.emit('inbox:update'); }, 900 + i * 300);
      setTimeout(() => { if (m.receipt === 'delivered') { m.receipt = Math.random() > 0.4 ? 'read' : 'delivered'; ZC.store.save(); ZC.emit('inbox:update'); } }, 2600 + i * 500);
    });
    ZC.emit('run:done', { runId, order, run: runRec });
    return { run: runRec, order, extraOrders };
  }

  function confirmPending(runId) {
    const r = pendingConfirms[runId];
    if (r) { delete pendingConfirms[runId]; r(); return true; }
    return false;
  }

  /* ---------- 关联排查：顺着担保/股权关系查一圈 ---------- */
  async function relatedScan(seedCustomerId, edgeTypes) {
    const { nodes } = ZC.store.neighbors(seedCustomerId, edgeTypes || ['guarantee'], 2);
    const members = nodes.filter(id => id !== seedCustomerId);
    const runId = ZC.store.nextRunId();
    const t0 = Date.now();
    const runRec = {
      id: runId, scene: 'RK-02', engine: 'rk', time: ZC.clock.now(), skillVersion: (ZC.store.skillByScene('RK-02') || {}).active || '-',
      source: 'related-scan', status: 'ok', durMs: 0, counts: { signals: members.length, orders: 0, delivered: 0 },
      degraded: false, guardrails: 0, spans: [], scenario: 'related-scan',
    };
    st().runs.unshift(runRec);
    const root = { spanId: ZC.uid('sp'), parentSpanId: null, name: 'graph.relatedScan · 担保圈排查', kind: 'graph', start: 0, end: null, status: 'ok', attrs: { 种子客户: ZC.store.customer(seedCustomerId).name, 关系类型: (edgeTypes || ['guarantee']).join(','), 圈内主体: nodes.length }, events: [] };
    runRec.spans.push(root);
    const seed = ZC.store.customer(seedCustomerId);
    const created = [];
    for (const cid of members) {
      const c = ZC.store.customer(cid);
      const o = {
        id: ZC.store.nextOrderId(), scene: 'RK-02', engine: 'rk', customerId: cid,
        title: c.name + ' · 担保圈传导排查（风险源：' + seed.name + '）', level: '橙', status: 'NEW',
        assignee: 'li', createdAt: ZC.clock.now(), slaDue: ZC.clock.now() + 24 * 3600e3,
        aiSummary: `风险源 ${seed.name} 劣变，${c.name} 处于同一担保圈，须核查代偿能力与自身经营状况`,
        analysis: null, advice: null, runId, timeline: [{ time: ZC.clock.now(), text: `关联排查批量生成（${runId}）` }],
      };
      st().orders.unshift(o); created.push(o);
      runRec.counts.orders++; runRec.counts.delivered++;
      runRec.spans.push({ spanId: ZC.uid('sp'), parentSpanId: root.spanId, name: 'order.create · ' + c.name, kind: 'delivery', start: Date.now() - t0, end: Date.now() - t0 + 40, status: 'ok', attrs: { 工单: o.id }, events: [] });
      st().inbox.unshift({ id: ZC.uid('msg'), to: 'li', channel: 'todo', title: '【排查】' + o.title, body: o.aiSummary.slice(0, 60), orderId: o.id, time: ZC.clock.now(), receipt: 'sent' });
      await sleep(120);
    }
    root.end = Date.now() - t0; runRec.durMs = root.end;
    ZC.store.audit('系统', '关联排查', `以 ${seed.name} 为源，沿担保关系批量生成排查工单 ${created.length} 条`);
    ZC.store.save();
    ZC.emit('run:done', { runId, run: runRec });
    ZC.emit('scan:done', { created });
    return created;
  }

  /* ---------- 试运行：只产出分析预览，不落工单、不写台账 ---------- */
  function preview(sceneCode, skillVersion, scenarioKey, promptOverride) {
    const scene = ZC.store.scene(sceneCode);
    const scripts = ZC.SEED.SCENARIO_SCRIPTS[sceneCode] || {};
    const script = JSON.parse(JSON.stringify(scripts[scenarioKey || 'normal'] || scripts.normal || { customer: null, level: '绿', title: scene.name + ' 信号命中', detail: scene.signal }));
    const customer = script.customer ? ZC.store.customer(script.customer) : null;
    const a = buildAnalysis({ scene, customer, script, skillVer: skillVersion });
    // 提示词修改的即时反馈：让"试运行"看得出编辑生效
    if (promptOverride) {
      if (/一句话|简短|精炼/.test(promptOverride)) a.points = a.points.slice(0, 2);
      if (/敞口|金额/.test(promptOverride) && customer) a.conclusion += `（当前用信敞口 ${ZC.fmtMoney(customer.exposure.used)}）`;
      if (/英文|English/i.test(promptOverride)) a.conclusion = '[EN] ' + a.conclusion;
    }
    return a;
  }

  ZC.engine = { run, confirmPending, relatedScan, preview, BANNED };
})(window.ZC);
