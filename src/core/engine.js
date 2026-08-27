/* 工小策 · 流水线引擎
 * 一次推送的五步：筛选 → 研判 → 合规 → 工单 → 触达。
 *
 * 只有「研判」是智能体——它内部跑 ReAct 循环，由模型决定取哪些数、取几轮，
 * 受授权白名单与 maxSteps 约束。其余四步是确定性代码，刻意如此：
 * 等级门槛、去重、合规判定、路由、SLA 必须可复现可审计，交给模型是倒退。
 *
 * 分界线（决定谁能调什么）：
 *   只读、无副作用     → agent 可自主调用（取数、隐私计算、图谱）
 *   有副作用/需强制保证 → 只能由这里无条件调用（合规、触达、建工单、写审计）
 * 所以 agent 绕不过合规不是约定，是架构上做不到。
 *
 * 硬约束（PRD 1.3）：
 *   · 本文件不碰 DOM，也不 import 任何 React——过程只通过事件总线广播
 *   · 所有外部依赖走 ports.js 的端口
 *   · 每次推送产出一棵 span 树，每次人工动作写审计流水
 */
import * as SEED from './seed.js';
import { getState, store } from './store.js';
import { emit } from './bus.js';
import { checkCompliance } from './compliance.js';
import {
  invokeModel, graphQuery, deliver, dataQuery, buildAnalysis,
  agentLoopAvailable, toolSchemas, buildAgentMessages, agentStep, parseAnalysis,
} from './ports.js';
import { claimSignal, peekSignal, claimRelatedSignals, peekTopSignal } from './db/repo.js';
import { normalizeFlow, NODE_TYPES, cfg, defaultTools, TOOLS, LEVEL_ORDER } from './flow.js';
import { hasLeadSource } from './lake/modelConfig.js';
import { sellableTo, productById } from './lake/products.js';
import { runSubAgent, runSubAgents, verifyConclusion } from './subagent.js';
import { getLLMConfig } from './llm.js';
import { routeAssignee, escalationChain, profile, sceneOwnerUser } from './org.js';
import { TRAJECTORY } from './demo/trajectory.js';

const st = () => getState();
const AGENT_NAMES = {};
SEED.AGENTS.forEach((a) => { AGENT_NAMES[a.id] = a.name; });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const managerRole = (c) => (c && c.managerId ? c.managerId : null);

/* ---------- 建议卡合成 ----------
 * 产品、话术、预估值与处置动作都是配置而不是分支：新增一个场景只在这两张表里加一行，
 * buildAdvice 本身不需要改。表里没有的场景走兜底，向导现场新建的场景也照样有建议卡。
 */
const MK_PLAYBOOK = {
  'MK-01': {
    products: ['对公结算套餐（含网银）', '薪管家代发方案'],
    first: { title: '3 日内上门拜访', priority: '高' },
    script: '「恭喜公司落户高新区！园区里已有 12 家科技企业在用我行的结算+代发组合，开户当天网银即可用。我们把材料清单提前发您，上门一次办结，不耽误公司开业节奏。」',
    prob: 0.58, value: 300,
  },
  'MK-02': {
    products: ['供应链保理', '对公结算套餐（含网银）'],
    first: { title: '5 日内联合核心企业上门', priority: '高' },
    script: '「贵司与中核装备的应付账款我行已经可以确权，保理是基于中核的信用做的，不占用贵司自己的授信额度。开户和保理可以一次办完，90 天账期压住的资金当期就能周转出来——想约您和中核的财务本周做一次三方沟通。」',
    prob: 0.66, value: 2560,
  },
  'MK-04': {
    products: ['薪意卡（代发专属信用卡）', '安鑫理财 · 90 天'],
    first: { title: '本周内通过企业微信触达', priority: '中' },
    script: '「刘女士您好，您的工资卡可以直接申请一张薪意卡，代发客户免年费、当天出额度。另外这个月有一款 90 天的理财在售，1 万元起投，过往业绩不代表未来表现，您方便的话我把详情发您看看？」',
    prob: 0.34, value: 12,
  },
  'MK-07': {
    products: ['中期票据承销', '银团贷款安排'],
    first: { title: '3 日内上门拜访', priority: '高' },
    script: '「贵集团中票 11 月初到期，我们注意到当前利率窗口较发行时下行约 40BP。我行承销团队可以在两周内出具续发方案，且承销不占用贵集团在我行的信贷额度——想约您本周做一次 30 分钟的方案预沟通。」',
    prob: 0.44, value: 15000,
  },
  'MK-09': {
    products: ['项目贷续作 / 增额'],
    first: { title: '提前 30 天提交续作方案', priority: '高' },
    script: '「贵司这笔 9,000 万项目贷 10 月 15 日到期，36 期一次没逾期，我们内部已经按平续做了预审。考虑到近一年结算流水到了 2.4 亿，这次可以一并谈增额和重定价——提前一个月定下来，资金衔接上不会有空档。」',
    prob: 0.72, value: 12000,
  },
  'MK-10': {
    products: ['结算价格套餐 · 挽留档', '供应链保理'],
    first: { title: '3 日内上门挽留走访', priority: '紧急' },
    script: '「王总，我们看到最近贵司的结算量有些变化，想上门当面听听是不是我们哪里没跟上。您在我行的保理额度还有提额空间，结算价格也有可谈的档位——具体口径我先跟部门确认，见面时给您一个明确的说法。」',
    prob: 0.41, value: 1850,
  },
};

/* 风控侧处置动作。表里没有的场景按紧急度走通用动作。 */
const RK_PLAYBOOK = {
  'RK-03': [
    { title: '暂缓受理星辰置业 2.4 亿增额申请，退回补充压降方案', owner: '信贷审查', priority: '紧急' },
    { title: '5 个工作日内出具集团额度重排方案，优先压降低效占用', owner: '风控专员', priority: '高' },
    { title: '将集团统一授信执行情况纳入月度监控台账', owner: '风控专员', priority: '中' },
  ],
  'RK-05': [
    { title: '4 小时内暂停该笔贷款后续放款', owner: '信贷审查', priority: '紧急' },
    { title: '3 个工作日内完成资金用途现场核查，取得受托支付凭证与合同单证', owner: '风控专员', priority: '紧急' },
    { title: '核实为用途违规的，按合同约定启动提前收回程序', owner: '风控专员', priority: '高' },
    { title: '同步排查借款人其他在途受托支付笔次', owner: '风控专员', priority: '中' },
  ],
  'RK-10': [
    { title: '24 小时内移交反洗钱岗核查，是否报送由其决定', owner: '反洗钱岗', priority: '高' },
    { title: '补充客户身份重新识别与贸易背景尽调材料', owner: '客户经理', priority: '高' },
    { title: '尽调完成前对账户非柜面交易实施限额管控', owner: '运营主管', priority: '中' },
  ],
};

/* 规则层：模型可以从可售清单里挑，但不能突破准入。
   越界的产品剔除并留痕——这一层的存在，是「让模型选产品」在银行语境下
   站得住的前提。没有它，agent 说什么就是什么。 */
function vetProducts(names, customer, spanEvents) {
  const sellable = sellableTo(customer);
  const ok = [];
  const rejected = [];
  (names || []).forEach((n) => {
    const hit = sellable.find((p) => p.name === n || p.id === n);
    if (hit) ok.push(hit.name); else rejected.push(n);
  });
  if (rejected.length && spanEvents) {
    spanEvents.push({
      time: Date.now(),
      name: 'advice.product_rejected',
      payload: `越出可售清单，已剔除：${rejected.join('、')}`,
    });
  }
  return { ok, rejected };
}

/** agent 自己产出的建议——校验产品准入后采用。缺行动项才回落到 playbook。 */
function adviceFromAgent(scene, customer, agentAdvice, spanEvents) {
  if (!agentAdvice || !agentAdvice.actions.length) return null;
  const { ok } = vetProducts(agentAdvice.products, customer, spanEvents);
  const est = ok.reduce((m, n) => Math.max(m, productById(n)?.value || 0), 0);
  return {
    actions: agentAdvice.actions,
    script: agentAdvice.script,
    products: ok,
    successProb: null,
    estValue: scene.engine === 'mk' ? (est || null) : null,
    from: 'agent',
  };
}

function buildAdvice(scene, customer, analysis, script) {
  const high = ['红', '橙'].includes(script.level);
  if (scene.engine === 'mk') {
    const pb = MK_PLAYBOOK[scene.code] || {};
    const prods = pb.products || ['现金管理·天添利'];
    const first = pb.first || { title: '3 日内上门拜访', priority: '高' };
    return {
      actions: [
        { title: first.title, owner: '客户经理', priority: first.priority },
        { title: `推介产品：${prods.join('、')}`, owner: '客户经理', priority: '高' },
        { title: '拜访后 24h 内回填走访结论', owner: '客户经理', priority: '中' },
      ],
      script: pb.script
        || `「${customer ? customer.name : '客户'}命中「${scene.name}」信号，建议按「${scene.action}」当面沟通。」`,
      products: prods,
      successProb: pb.prob ?? 0.5,
      estValue: pb.value ?? 300,
    };
  }
  return {
    actions: RK_PLAYBOOK[scene.code] || (high
      ? [
        { title: '4 小时内完成首轮风险排查并反馈', owner: '风控专员', priority: '紧急' },
        { title: '冻结新增用信，提交授信复审', owner: '信贷审查', priority: '高' },
        { title: '视排查结论决定是否启动资产保全', owner: '风控专员', priority: '高' },
      ]
      : [{ title: '纳入观察名单，双周复查', owner: '风控专员', priority: '中' }]),
    script: null,
    successProb: null,
    estValue: null,
  };
}

/* ---------- 主流程 ---------- */
const pendingConfirms = {}; // runId -> resolve

export async function run(sceneCode, opts = {}) {
  const scene = store.scene(sceneCode);
  if (!scene || !scene.impl) throw new Error(`场景未实现：${sceneCode}`);

  /* 信号只有一个来源：工小数的信号事实表。
     原来领不到就回落到内置剧本，为的是「断网也能演示」——但那等于凭空造一条
     信号，跑出来的工单没有任何真实依据，演示的是一套自说自话的东西。
     现在领不到就明说领不到：不建工单、不写台账，让人回工小数补数据。 */
  const target = opts.fromLeads ? null : (opts.customerId || null);
  /* dryRun：评测跑的是 peek 而不是 claim——不标 consumed，同一条信号可以
     被不同配置反复跑，两次结果才有可比性。除此之外流水线一模一样：
     研判、合规都真跑，只是末端不落工单、不触达、不写台账。 */
  const dry = !!opts.dryRun;
  let script = null;
  try {
    script = dry ? await peekSignal(sceneCode, target) : await claimSignal(sceneCode, target);
  } catch (e) {
    throw new Error(`从工小数取信号失败：${e.message}`);
  }
  if (!script) {
    const err = new Error(`${sceneCode} 没有可领取的信号——请到工小数「造数与库表」生成，或换一个场景`);
    err.code = 'NO_SIGNAL';
    throw err;
  }
  const signalFromLake = script;

  /* 一户一张单：同一客户名下其余未消费的信号一并领走，交给同一次研判。
     不这么做的话，海川置地这种既劣变又大额流出的客户会被切成两条线索、
     两次研判、两张工单，派给同一个客户经理——他看到的是两件事，
     实际是一件。同场景堆积（日更每批追加一条）也一并在这里排掉。 */
  const related = script.customer
    ? await claimRelatedSignals(script.customer, script.id, !dry).catch(() => [])
    : [];

  const skill = store.skillByScene(sceneCode);
  const skillVer = opts.skillVersion || (skill ? skill.active : '-');
  const customer = script.customer ? store.customer(script.customer) : null;
  const flow = normalizeFlow(scene);
  const delay = opts.fast ? 30 : (opts.stepMs || 520);

  const runId = store.nextRunId();
  const t0 = Date.now();
  const runRec = {
    id: runId, scene: sceneCode, engine: scene.engine, time: Date.now(),
    skillVersion: skillVer, source: opts.source || 'manual', status: 'running',
    durMs: 0, counts: { signals: 0, orders: 0, delivered: 0 }, degraded: false,
    guardrails: 0, spans: [], scenario: 'lake',
    signalId: signalFromLake ? signalFromLake.id : null,
  };
  if (!dry) st().runs.unshift(runRec);
  emit('run:start', { runId, scene: sceneCode, flow, dry });

  const span = (name, kind, parent) => {
    const s = {
      spanId: `sp-${runRec.spans.length}-${Math.random().toString(36).slice(2, 7)}`,
      parentSpanId: parent, name, kind,
      start: Date.now() - t0, end: null, status: 'ok', attrs: {}, events: [],
    };
    runRec.spans.push(s);
    return s;
  };

  const root = span(`pipeline.run · ${sceneCode}`, 'pipeline', null);
  root.attrs = { 'skill.version': skillVer, 信号来源: `lake_signals · ${script.source || '—'}`, source: runRec.source };

  let analysis = null;
  let advice = null;
  let guard = null;
  let order = null;
  const extraOrders = [];

  // 同类节点可多实例，用出现次数区分职责（第二个分析做交叉复核）
  const seen = {};
  let priorLevel = null;

  for (const node of flow) {
    const agentId = node.type;
    const meta = NODE_TYPES[agentId] || { name: agentId };
    seen[agentId] = (seen[agentId] || 0) + 1;
    const nth = seen[agentId];
    const label = nth > 1 ? `${meta.name} #${nth}` : meta.name;

    emit('step:start', { runId, agent: node.nid, type: agentId });
    /* span 名前缀即节点性质：control 是编排原语，step 是确定性步骤。
       等 assess 合并出来（kind: 'agent'）时，它会是唯一带 agent. 前缀的一段。 */
    const s = span(`${meta.kind}.${agentId} · ${label}`,
      meta.kind === 'control' ? 'guardrail' : meta.kind, root.spanId);
    await sleep(delay * (0.6 + Math.random() * 0.7));

    /* ---- 人工确认：独立控制节点，可插在任意位置 ---- */
    if (agentId === 'confirm') {
      if (opts.autoConfirm) {
        s.events.push({ time: Date.now() - t0, name: 'human.confirmed', payload: '（快速模式自动确认）' });
      } else {
        s.status = 'awaiting_human';
        emit('step:waiting', { runId, agent: node.nid, advice, analysis, role: cfg(node, 'role') });
        await new Promise((resolve) => { pendingConfirms[runId] = resolve; });
        s.status = 'ok';
        s.events.push({ time: Date.now() - t0, name: 'human.confirmed', payload: '人工确认通过' });
      }
      s.attrs = { 确认角色: profile(cfg(node, 'role'))?.title || '主管' };
      s.end = Date.now() - t0;
      emit('step:done', { runId, agent: node.nid, status: s.status, attrs: s.attrs });
      continue;
    }

    if (agentId === 'filter') {
      runRec.counts.signals = (script.batch ? script.batch.length : 1) + related.length;
      const minLevel = cfg(node, 'minLevel');
      const lvIdx = LEVEL_ORDER.indexOf(script.level);
      const minIdx = LEVEL_ORDER.indexOf(minLevel);
      // 认不出的等级一律放行，绝不能因为词表对不上就把信号静默丢掉
      const dropped = lvIdx >= 0 && minIdx >= 0 && lvIdx < minIdx;

      /* 去重：原来只是把 dedupHours 拼成一句「同源 24h 窗口」的展示文本，
         一行去重逻辑都没有——界面上说得像模像样，实际全放行。
         真做法是查本场景同一客户在窗口内已经处理过的信号：同源重复触发
         （同一条舆情被多家媒体转载、同一笔逾期连续几天扫到）不该反复建单，
         一线会被同一件事骚扰好几次。 */
      const windowH = cfg(node, 'dedupHours');
      const since = Date.now() - windowH * 3600e3;
      const dupes = st().signals.filter((x) => x.scene === sceneCode
        && x.customerId === script.customer
        && x.time >= since);
      const isDupe = dupes.length > 0 && !!script.customer;

      if (!dry) {
        st().signals.unshift({
          id: signalFromLake ? signalFromLake.id : store.nextSigId(),
          scene: sceneCode, customerId: script.customer,
          level: script.level, title: script.title, time: Date.now(),
          status: isDupe ? 'merged' : 'picked',
        });
      }

      s.attrs = {
        命中信号: runRec.counts.signals,
        信号来源: `工小数 lake_signals · ${signalFromLake.source || '—'}`,
        去重合并: isDupe
          ? `${windowH}h 内同客户同场景已有 ${dupes.length} 条，本次合并`
          : `${windowH}h 内无同源信号`,
        紧急度: `${script.level}级`,
        等级门槛: minLevel,
      };
      s.events.push({
        time: Date.now() - t0,
        name: 'filter.signal',
        payload: `${script.title}（${script.level}级${script.customer ? ` · ${script.customer}` : ''}）`,
      });
      if (related.length) {
        s.attrs['同户并单'] = `另有 ${related.length} 条同客户信号一并领取`;
        related.forEach((r) => s.events.push({
          time: Date.now() - t0,
          name: 'filter.merged_signal',
          payload: `${r.scene || '—'}｜${r.title}（${r.level}级${r.score != null ? ` · ${r.score} 分` : ''}）`,
        }));
      }
      if (isDupe) {
        const last = dupes[0];
        s.events.push({
          time: Date.now() - t0,
          name: 'filter.dedup',
          payload: `与 ${new Date(last.time).toLocaleString('zh-CN', { hour12: false })} 的「${last.title}」同源，合并处理`,
        });
      }
      if (dropped) {
        // 低于门槛：整条流水线在此终止，不再往下走
        s.status = 'degraded';
        s.attrs.结果 = `${script.level}级 低于门槛「${minLevel}」，信号丢弃，流水线终止`;
        s.events.push({ time: Date.now() - t0, name: 'filter.dropped', payload: s.attrs.结果 });
        s.end = Date.now() - t0;
        emit('step:done', { runId, agent: node.nid, status: s.status, attrs: s.attrs });
        runRec.status = 'ok';
        runRec.durMs = Date.now() - t0;
        root.end = runRec.durMs;
        if (!dry) store.save();
        emit('run:done', { runId, order: null, run: runRec, dry });
        return {
          run: runRec, order: null, extraOrders: [], filtered: true,
          analysis: null, advice: null, signal: signalFromLake,
        };
      }
      if (signalFromLake) {
        s.attrs['信号 ID'] = signalFromLake.id;
        if (signalFromLake.model) {
          s.attrs['模型'] = `${signalFromLake.model} v${signalFromLake.modelVersion}`;
          s.attrs['模型分值'] = signalFromLake.score;
          s.events.push({
            time: Date.now() - t0,
            name: 'lead.reasons',
            payload: (signalFromLake.reasonCodes || []).join('；'),
          });
        }
      }
      s.events.push({ time: Date.now() - t0, name: 'signal.picked', payload: script.title });
    }

    /* ---------- 研判：全系统唯一的智能体节点 ----------
     * 取数、分析、建议原本是三个节点，现在是一段。理由见 flow.js 的 assess 注释：
     * 推理正是驱动下一次取数的东西，切开就是按工种拆的反模式。
     * 目前取数仍是「按配置遍历固定工具集」——S5 会把它换成模型自主决定调什么、
     * 调几轮的 ReAct 循环，届时下面这个 for 会变成 while + tool_calls。 */
    if (agentId === 'assess') {
      /* tools 是**授权白名单**，不是必调列表：
         ReAct 可用时由模型决定这一轮调哪几个、要不要再调一轮；
         不可用时（mock 模式或没配密钥）回落到按白名单全量遍历，
         断网演示照样跑完。 */
      const allowed = cfg(node, 'tools') || defaultTools(scene);
      const maxSteps = cfg(node, 'maxSteps');
      const useAgent = agentLoopAvailable();
      /* mock 端口重放真实调用捕获的轨迹（见 core/demo/trajectory.js）：
         轮次、工具调用、取数理由、参数与返回全部来自 capture-agent.mjs 的
         一次真实调用——断网录制也放得出真实的决策过程。 */
      const traj = !useAgent && TRAJECTORY[sceneCode] ? TRAJECTORY[sceneCode] : null;

      /* ── ① 取数 ── */
      // 本轮真正取到的数据，按工具名归档——evidence.field 只能引用这里面的东西
      const evidence = {};
      const tools = useAgent || traj ? [] : allowed;
      for (const tname of tools) {
        const meta = TOOLS[tname] || { name: tname, from: '—' };
        const ts = span(`tool.${tname}`, 'tool', s.spanId);
        await sleep(opts.fast ? 10 : 90 + Math.random() * 120);
        /* 取数打用数平台，返回真实数据——以前这里是写死的字符串 'mock 数据包'，
           Trace 上显示「已取数」，其实一行没读。 */
        let ret;
        let payload = null;
        if (tname === 'graph_query') {
          ret = customer ? `${(await graphQuery(customer.id, null, 1)).nodes.length} 个关联主体` : '0';
        } else {
          const q = await dataQuery(tname, customer ? customer.id : null, { sceneCode });
          ret = q.summary;
          payload = q.data;
          if (q.unavailable) ts.status = 'degraded';
        }
        ts.end = Date.now() - t0;
        ts.attrs = { 来源: meta.from, 入参: script.customer || '-', 返回: ret };
        if (payload) evidence[tname] = payload;
      }
      s.attrs = {
        工具调用: tools.length,
        上下文包: '客户画像 + 敞口 + 关系 + 知识片段',
      };

      /* ── ①' ReAct：模型自主决定取哪些数 ──
         每一轮 thought / action / observation 都落成 span 事件，
         Trace 上能直接看出「模型这一步为什么要查这个」。 */
      let agentAnalysis = null;
      if (useAgent) {
        const sk0 = (skill?.versions || []).find((v) => v.version === skillVer);
        const messages = buildAgentMessages({
          scene, script, customer, skillPrompt: sk0?.prompt, skillRefs: [], related,
        });
        const schemas = toolSchemas(allowed, TOOLS);
        emit('agent:log', { runId, node: node.nid, kind: 'start', allowed, maxSteps });
        let rounds = 0;
        let usedTools = 0;
        // ReAct 每轮都是一次真实计费调用，累计起来才知道一次研判花了多少
        const tok = { in: 0, out: 0 };
        for (; rounds < maxSteps; rounds += 1) {
          const roundT0 = Date.now();
          // eslint-disable-next-line no-await-in-loop
          const step = await agentStep({ messages, tools: schemas });
          if (step.error) {
            s.events.push({ time: Date.now() - t0, name: 'agent.error', payload: step.error });
            emit('agent:log', { runId, node: node.nid, kind: 'error', round: rounds + 1, message: step.error });
            break;
          }
          messages.push(step.raw);
          tok.in += step.usage?.input || 0;
          tok.out += step.usage?.output || 0;
          // 每轮是一次真实计费调用，边界与耗时/用量单独播一条，画布上才分得清「轮」
          emit('agent:log', {
            runId, node: node.nid, kind: 'round', round: rounds + 1,
            calls: step.toolCalls.length, ms: Date.now() - roundT0,
            tokIn: step.usage?.input || 0, tokOut: step.usage?.output || 0,
          });
          if (!step.toolCalls.length) {
            try {
              agentAnalysis = parseAnalysis(step.text, skillVer);
              emit('agent:log', {
                runId, node: node.nid, kind: 'final', round: rounds + 1,
                level: agentAnalysis.riskLevel, confidence: agentAnalysis.confidence,
                conclusion: agentAnalysis.conclusion,
                points: (agentAnalysis.points || []).map((pt) => ({
                  text: pt.text, field: pt.evidence?.field || null, value: pt.evidence?.value ?? null,
                })),
                actions: (agentAnalysis.advice?.actions || []).length,
                tokIn: tok.in + (step.usage?.input || 0), tokOut: tok.out + (step.usage?.output || 0),
              });
            } catch (e) {
              s.events.push({ time: Date.now() - t0, name: 'agent.parse_failed', payload: e.message });
            }
            break;
          }
          for (const call of step.toolCalls) {
            const tname = call.function?.name;
            let why = '';
            let args = null;
            try {
              // reason 是给人看的留痕，其余键是业务参数（窗口、条数…），透传给用数平台
              const { reason, ...rest } = JSON.parse(call.function?.arguments || '{}');
              why = reason || '';
              if (Object.keys(rest).length) args = rest;
            } catch { /* 参数不合法就不记原因，也不带参数——用数平台会走默认值 */ }
            // 白名单之外的调用一律拒绝，并把拒绝也告诉模型——这是 tool-call restriction
            if (!allowed.includes(tname)) {
              messages.push({ role: 'tool', tool_call_id: call.id, content: `未授权的工具：${tname}` });
              s.events.push({ time: Date.now() - t0, name: 'agent.denied', payload: `第 ${rounds + 1} 轮请求未授权工具 ${tname}` });
              emit('agent:log', { runId, node: node.nid, kind: 'denied', round: rounds + 1, callId: call.id, tool: tname });
              continue;
            }
            const callT0 = Date.now();
            const tmeta0 = TOOLS[tname] || {};
            /* 先播一条「正在调用」，await 完成后再播结果，两条用 callId 关联。
               只在 await 之后播的话，一批工具会在几十毫秒内刷地一起冒出来，
               看不到「模型此刻正在查什么」——而那恰恰是最该被看见的一瞬。 */
            emit('agent:log', {
              runId, node: node.nid, kind: 'calling', round: rounds + 1,
              callId: call.id, tool: tname,
              toolName: tmeta0.name || tname,
              from: tmeta0.from || '—',
              domain: tmeta0.domain || 'internal',
              why,
              args,
            });
            const ts2 = span(`tool.${tname}`, 'tool', s.spanId);
            // eslint-disable-next-line no-await-in-loop
            const q = tname === 'graph_query'
              ? { summary: customer ? `${(await graphQuery(customer.id, null, 1)).nodes.length} 个关联主体` : '0', data: null }
              : await dataQuery(tname, customer ? customer.id : null, { sceneCode, args });
            ts2.end = Date.now() - t0;
            ts2.attrs = {
              来源: (TOOLS[tname] || {}).from || '—', 轮次: rounds + 1,
              取数理由: why || '—',
              // 参数落进 Trace：口径对不对得上，事后要能查
              ...(args ? { 取数参数: JSON.stringify(args) } : {}),
              返回: q.summary,
            };
            if (q.unavailable) ts2.status = 'degraded';
            if (q.data) evidence[tname] = q.data;
            usedTools += 1;
            messages.push({ role: 'tool', tool_call_id: call.id, content: q.summary });
            const line = `第 ${rounds + 1} 轮 → ${tname}${why ? `（${why}）` : ''}`;
            s.events.push({ time: Date.now() - t0, name: 'agent.action', payload: line });
            // 实时广播：span 要等整条流水线跑完才看得到，画布需要边跑边显示
            const tmeta = TOOLS[tname] || {};
            emit('agent:log', {
              runId, node: node.nid, kind: 'action', round: rounds + 1,
              callId: call.id,
              tool: tname,
              toolName: tmeta.name || tname,
              from: tmeta.from || '—',
              domain: tmeta.domain || 'internal',
              federated: !!tmeta.federated,
              why,
              ret: q.summary,
              rows: Array.isArray(q.data) ? q.data.length : (q.data ? 1 : 0),
              ms: Date.now() - callT0,
              unavailable: !!q.unavailable,
            });
          }
        }
        s.attrs = {
          决策方式: 'ReAct 循环',
          推理轮次: `${rounds + 1} / 上限 ${maxSteps}`,
          工具调用: usedTools,
          'tokens.in': tok.in,
          'tokens.out': tok.out,
          授权白名单: allowed.join('、'),
        };
        if (agentAnalysis) analysis = agentAnalysis;
      } else if (traj) {
        /* ── ①″ 轨迹回放：把真实调用按原样演一遍 ──
           回放只发生在 mock 端口且场景有捕获轨迹时。对外行为与真实 ReAct 一致：
           每轮、每次工具调用、每条取数理由都进 agent:log（画布实时轨迹）与 span
           （Trace 可复核），最终结论与分析用捕获时模型真实产出。 */
        const total = traj.rounds.reduce((n, r) => n + r.tools.length, 0);
        /* 捕获时的客户与本次领取的信号可能不是同一户：把捕获文本里的客户名
           替换成当前客户，重放的结论才和工单对得上。 */
        const cName = customer ? customer.name : null;
        const sub = (text) => (typeof text === 'string' && text && cName
          && traj.signal.customerName && traj.signal.customerName !== cName
          ? text.split(traj.signal.customerName).join(cName) : text);
        emit('agent:log', { runId, node: node.nid, kind: 'start', allowed, maxSteps });
        let nthCall = 0;
        for (const [ri, round] of traj.rounds.entries()) {
          await sleep(opts.fast ? 12 : 170 + Math.random() * 140);
          emit('agent:log', {
            runId, node: node.nid, kind: 'round', round: ri + 1,
            calls: round.tools.length, ms: 0,
          });
          for (const call of round.tools) {
            nthCall += 1;
            const callId = `replay-${ri + 1}-${nthCall}`;
            const tmeta = TOOLS[call.tool] || {};
            const from = call.from || tmeta.from || '—';
            emit('agent:log', {
              runId, node: node.nid, kind: 'calling', round: ri + 1,
              callId, tool: call.tool,
              toolName: tmeta.name || call.tool,
              from, domain: tmeta.domain || 'internal',
              why: sub(call.why), args: call.args,
            });
            const ts2 = span(`tool.${call.tool}`, 'tool', s.spanId);
            await sleep(opts.fast ? 15 : 200 + Math.random() * 220);
            ts2.end = Date.now() - t0;
            ts2.attrs = {
              来源: from, 轮次: ri + 1,
              取数理由: sub(call.why) || '—',
              ...(call.args ? { 取数参数: String(call.args) } : {}),
              返回: sub(call.ret) || '—',
              回放: '真实调用轨迹',
            };
            s.events.push({
              time: Date.now() - t0, name: 'agent.action',
              payload: `第 ${ri + 1} 轮 → ${call.tool}${call.why ? `（${sub(call.why)}）` : ''}`,
            });
            emit('agent:log', {
              runId, node: node.nid, kind: 'action', round: ri + 1,
              callId, tool: call.tool,
              toolName: tmeta.name || call.tool,
              from, domain: tmeta.domain || 'internal',
              why: sub(call.why), ret: sub(call.ret), ms: 0,
            });
          }
        }
        const f = traj.final;
        agentAnalysis = {
          conclusion: sub(f.conclusion),
          riskLevel: f.riskLevel,
          confidence: f.confidence,
          points: (f.points || []).map((p) => ({
            text: sub(p.text),
            evidence: p.evidence ? { field: p.evidence.field, value: sub(p.evidence.value) } : null,
          })),
          skillVersion: skillVer,
          advice: f.advice ? {
            actions: (f.advice.actions || []).map((a) => ({ ...a, title: sub(a.title) })),
            products: f.advice.products || [],
            script: sub(f.advice.script),
          } : null,
          replay: true,
        };
        emit('agent:log', {
          runId, node: node.nid, kind: 'final', round: traj.rounds.length,
          level: f.riskLevel, confidence: f.confidence,
          conclusion: agentAnalysis.conclusion,
          points: agentAnalysis.points.map((p) => ({
            text: p.text, field: p.evidence?.field || null, value: p.evidence?.value ?? null,
          })),
          actions: (f.advice?.actions || []).length,
          tokIn: traj.meta?.tokIn || 0, tokOut: traj.meta?.tokOut || 0,
        });
        s.attrs = {
          决策方式: 'ReAct 循环 · 真实调用回放',
          推理轮次: `${traj.rounds.length} / 上限 ${maxSteps}`,
          工具调用: total,
          'tokens.in': traj.meta?.tokIn || 0,
          'tokens.out': traj.meta?.tokOut || 0,
          授权白名单: allowed.join('、'),
          模型: traj.meta?.model || '—',
        };
        analysis = agentAnalysis;
      }

      /* ── ② 分析 ── */
      const realMode = getState().settings.ports.model === 'real';
      // ReAct 已经产出结论就不再补一次单次调用
      if (!agentAnalysis) {
      const ms = span(`model.invoke · ${realMode ? getLLMConfig().model : 'claude-fable-5(mock)'}`, 'model', s.spanId);
      // 真实模式下调用本身就要耗时，不再叠加模拟延迟
      if (!realMode) await sleep(opts.fast ? 20 : 300 + Math.random() * 300);
      const sk = (skill?.versions || []).find((v) => v.version === skillVer);
      // 渐进式加载：常驻上下文的只有 Skill 的 description；
      // 命中本场景后才展开 prompt；prompt 声明的制度条款再按需取全文。
      const refIds = sk?.references || [];
      const refs = refIds
        .map((id) => SEED.KNOWLEDGE.find((k) => k.id === id))
        .filter(Boolean);
      if (refs.length) {
        const rs = span(`skill.load_references · ${refIds.join(', ')}`, 'tool', s.spanId);
        await sleep(opts.fast ? 5 : 60 + Math.random() * 80);
        rs.end = Date.now() - t0;
        rs.attrs = {
          按需加载: `${refs.length} / ${SEED.KNOWLEDGE.length} 条`,
          条款: refs.map((k) => k.title).join('；'),
          说明: '未引用的条款不进入上下文',
        };
      }
      const res = await invokeModel({
        agent: 'assess', scene, skillVer, customer, script, simulate: script.simulate,
        skillPrompt: sk?.prompt,
        skillRefs: refs,
        lead: signalFromLake && signalFromLake.model ? signalFromLake : null,
        related,
      });
      ms.end = Date.now() - t0;
      if (res.model) ms.name = `model.invoke · ${res.model}`;
      if (res.degraded) {
        runRec.degraded = true;
        ms.status = 'degraded';
        ms.attrs = { degraded: true, 原因: res.degradeReason };
        s.status = 'degraded';
        analysis = {
          conclusion: `【规则模板降级】${script.title}。请人工补充分析后处置。`,
          riskLevel: script.level, confidence: 0.5,
          points: [{ text: script.detail || script.title, evidence: { field: 'signal.raw', value: script.title } }],
          skillVersion: skillVer, degraded: true,
        };
      } else {
        analysis = res.data;
        ms.attrs = {
          'tokens.in': res.usage.input, 'tokens.out': res.usage.output,
          'tokens.cached': res.usage.cached, 结构化输出: '符合 outputSchema',
        };
      }
      } // end !agentAnalysis —— 下面两条路径共用

      // 模型证据随分析一并落库，使工单上的判定依据可回溯至具体特征与贡献度
      if (signalFromLake && signalFromLake.model) {
        analysis.lead = {
          id: signalFromLake.id,
          score: signalFromLake.score,
          model: signalFromLake.model,
          modelVersion: signalFromLake.modelVersion,
          reasonCodes: signalFromLake.reasonCodes || [],
          features: signalFromLake.modelFeatures || {},
        };
      }
      /* 第二个及以后的分析执行交叉复核：结论分歧则下调置信度并留痕 */
      /* ---------- 独立复核（verification subagent） ----------
       * 开关打开时另派一个复核子智能体：它有自己的会话，看不到主 agent 的推理过程，
       * 只拿到结论与依据，提示词让它倾向于挑毛病——一个只会点头的复核者没有价值。
       * 分歧时把置信度压到默认门禁 0.6 以下，由既有的第 4 条合规规则转人工，
       * 而不是自己再造一条转人工的路径。 */
      if (cfg(node, 'crossCheck') && analysis && !analysis.degraded) {
        const v = await verifyConclusion({
          subject: customer,
          primary: analysis,
          tools: ['customer_profile', 'credit_exposure', 'collateral'],
          onEvent: (e) => s.events.push({ time: Date.now() - t0, ...e }),
        });
        if (v) {
          const agree = v.agree && v.level === analysis.riskLevel;
          analysis.crossCheck = { agree, by: 'subagent', level: v.level, reason: v.reason };
          emit('agent:log', {
            runId, node: node.nid, kind: 'verify', agree, level: v.level, reason: v.reason,
          });
          if (agree) {
            s.events.push({ time: Date.now() - t0, name: 'verify.agreed', payload: `复核认同：${v.reason}` });
          } else {
            analysis.confidence = Math.min(analysis.confidence, 0.5);
            s.events.push({
              time: Date.now() - t0,
              name: 'verify.diverged',
              payload: `复核判 ${v.level}（原判 ${analysis.riskLevel}）：${v.reason}｜置信度压至 0.5，将转人工`,
            });
          }
          s.attrs['独立复核'] = agree ? `一致（${v.level}）` : `分歧（复核判 ${v.level}）`;
        } else {
          s.attrs['独立复核'] = '未启用或未给出结论';
        }
      }

      /* 同一场景配了多个研判节点时的交叉复核。
         原来比的是 analysis.conclusion === priorConclusion——两次大模型生成做
         全字符串相等，几乎永远为假，等于永远判分歧、永远扣分。改成比风险等级，
         那才是决策相关的维度。 */
      if (nth > 1 && priorLevel) {
        const agree = analysis.riskLevel === priorLevel;
        if (agree) {
          analysis.crossCheck = { agree: true };
          s.events.push({ time: Date.now() - t0, name: 'crosscheck.agreed', payload: '交叉复核结论一致' });
        } else {
          analysis.confidence = Math.max(0.3, analysis.confidence - 0.15);
          analysis.crossCheck = { agree: false, prior: priorLevel };
          s.events.push({
            time: Date.now() - t0,
            name: 'crosscheck.diverged',
            payload: `与前序研判等级不一致（${priorLevel} vs ${analysis.riskLevel}），置信度下调 0.15`,
          });
        }
        s.attrs['交叉复核'] = agree ? '一致' : '分歧';
      }
      priorLevel = analysis.riskLevel;

      s.attrs = {
        ...s.attrs,
        结论: `${analysis.conclusion.slice(0, 50)}…`,
        置信度: analysis.confidence,
        要点数: analysis.points.length,
      };

      /* ── ③ 建议 ──
         agent 产出的建议优先（它和分析共享同一份上下文，本来就是一件事）；
         产品经规则层校验准入。没跑 agent 或它没给行动项时，回落到 playbook。 */
      advice = adviceFromAgent(scene, customer, analysis.advice, s.events)
        || buildAdvice(scene, customer, analysis, script);
      const cap = cfg(node, 'maxActions');
      if (advice.actions.length > cap) advice.actions = advice.actions.slice(0, cap);
      // 三段共用同一个 span，attrs 必须累加——直接赋值会把取数与分析的属性抹掉
      s.attrs = {
        ...s.attrs,
        行动项: advice.actions.length,
        建议来源: advice.from === 'agent' ? '模型产出（产品经准入校验）' : '场景 playbook',
        匹配产品: (advice.products || []).join('、') || '—',
      };
    }

    if (agentId === 'review') {
      if (!analysis) {
        analysis = { conclusion: script.title, riskLevel: script.level, confidence: 0.9, points: [], skillVersion: skillVer };
      }
      // 强制调用，没有开关也没有条件——agent 绕不过合规是架构保证，不是约定
      guard = checkCompliance(scene, analysis, advice, script, s.events, {
        banned: cfg(node, 'banned'),
        confidenceGate: cfg(node, 'confidenceGate'),
        maskPII: cfg(node, 'maskPII'),
        requireEvidence: flow.some((n) => n.type === 'assess' && cfg(n, 'requireEvidence')),
        dry,
      });
      runRec.guardrails = guard.hits.length;
      s.attrs = { 命中: `${guard.hits.length} 条`, 结论: guard.verdict, 人工复核: guard.humanReview ? '是' : '否' };
      if (guard.regenerated) s.attrs.重生成 = '1 次';
    }

    if (agentId === 'dispatch') {
      /* 工单等级：原来直接取信号的原始等级，研判结论对优先级与时限毫无影响——
         AI 分析在排优先级这件事上是装饰性的。改成让研判结论生效，但**只能上调**：
         让模型有权把一个红色信号压成黄色，在银行是不可接受的风险。
         SLA 跟着最终等级走，红色压到场景配置的一半。 */
      /* 并单后的等级地板取**所有信号里最高的**，不是主信号的。
         主信号是按分值挑的，分值高不等于等级高——把一条红并进黄色主信号，
         工单要是还按黄走，就等于研判把等级压下来了，那是红线。 */
      const sigLevel = [script, ...related].reduce(
        (top, x) => (LEVEL_ORDER.indexOf(x.level) > LEVEL_ORDER.indexOf(top) ? x.level : top),
        script.level,
      );
      const judged = analysis?.riskLevel;
      const escalated = judged && LEVEL_ORDER.indexOf(judged) > LEVEL_ORDER.indexOf(sigLevel);
      const finalLevel = escalated ? judged : sigLevel;
      const slaHours = finalLevel === '红'
        ? Math.max(1, Math.round((scene.sla || 24) / 2))
        : (scene.sla || 24);
      if (escalated) {
        s.events.push({
          time: Date.now() - t0,
          name: 'dispatch.escalated',
          payload: `研判将等级由 ${sigLevel} 上调至 ${judged}，SLA ${slaHours}h`,
        });
      }
      // 渠道来自节点配置；老场景用 scene.silent/scene.channel 声明，这里做一次回落
      const ch0 = (node.config || {}).channel
        || (scene.silent ? (scene.channel || 'mail') : 'todo');
      const makesOrder = ch0 === 'todo';
      const targets = script.batch || (script.customer ? [script.customer] : [null]);
      for (const cid of targets) {
        const c = cid ? store.customer(cid) : null;
        // 属地路由：归属客户经理 → 属地支行 × 客户类型 → 沿机构树上收 → 省行条线部门
        const route = routeAssignee(c, scene.engine);
        /* 模型不可用（降级）时改派归口运营而不是一线客户经理：
           能处理「研判没跑成」这件事的是能改模型配置、能重新触发的人，
           不是等着接单去拜访客户的人。 */
        const pending = runRec.degraded;
        const assignee = pending ? (sceneOwnerUser(scene) || route.to) : route.to;

        if (makesOrder && dry) {
          // dry 模式仍然算等级、SLA、路由——那些是要度量的东西；只是不落库不发人
          runRec.counts.orders++;
        } else if (makesOrder) {
          const o = {
            id: store.nextOrderId(), scene: sceneCode, engine: scene.engine, customerId: cid,
            title: `${c ? c.name : ''} · ${scene.name}`, level: finalLevel,
            status: pending ? 'PENDING_AI' : 'NEW',
            // 两个等级都留着：界面要能说清「信号说黄、研判上调到橙」
            signalLevel: sigLevel, judgedLevel: judged || null,
            assignee, orgId: c ? c.orgId : null, routeReason: route.reason,
            createdAt: Date.now(), slaDue: Date.now() + slaHours * 3600e3,
            aiSummary: pending
              ? `【未经研判】${script.title}。模型端点不可用，本条尚未产出分析，请运营处理后重新触发。`
              : (analysis ? analysis.conclusion : script.title),
            analysis, advice, runId, humanReview: guard ? guard.humanReview : false,
            value: advice ? advice.estValue : null, prob: advice ? advice.successProb : null,
            timeline: [
              { time: Date.now(), text: pending
                ? `模型不可用，落为待研判（${runId}）`
                : `AI 推送生成工单（${runId} · Skill v${skillVer}）`
                + (related.length ? `，并入同客户 ${related.length} 条信号` : '') },
              { time: Date.now(), text: `派单至 ${profile(assignee)?.name || assignee}：${route.reason}` },
            ],
            signalId: signalFromLake ? signalFromLake.id : null,
            // 并单覆盖的其余信号：工单详情要能说清「这一张单代表哪几件事」。
            // 主信号仍是 signalId，这里只存被并进来的，全量列表由两者拼出
            mergedSignals: related.map((r) => ({
              id: r.id, scene: r.scene, title: r.title, level: r.level, score: r.score ?? null,
            })),
          };
          if (cid !== targets[0]) { o.analysis = null; o.aiSummary = script.title; } // 批量副单简化
          st().orders.unshift(o);
          if (!order) order = o; else extraOrders.push(o);
          runRec.counts.orders++;

          deliver({
            to: assignee,
            // 待研判的不进一线待办，走信息号提醒运营——待办是「该去办事了」的语义
            channel: pending ? 'imsg' : 'todo',
            title: pending
              ? `【待研判】${o.title}：模型不可用，未产出分析`
              : `【${scene.engine === 'mk' ? '商机' : '风险'}·${finalLevel}级】${o.title}`,
            body: o.aiSummary.slice(0, 60), orderId: o.id,
          });
        } else if (!dry) {
          const ch = ch0;
          deliver({
            to: assignee, channel: ch,
            title: `${ch === 'mail' ? '【邮件】' : '【信息号】'}${script.title}`,
            body: analysis ? analysis.conclusion : (script.detail || script.title),
          });
        }

        runRec.counts.delivered++;
        // 派给谁、凭什么派——这条以前只进工单时间轴和子 span，
        // 画布上「触达 1 人次」等于什么都没说
        s.events.push({
          time: Date.now() - t0,
          name: 'dispatch.route',
          payload: `${c ? c.name : '—'} → ${profile(assignee)?.name || assignee}`
            + `（${profile(assignee)?.title || '—'}）：${route.reason}`,
        });
        const ds = span(`delivery.${ch0}`, 'delivery', s.spanId);
        ds.end = Date.now() - t0;
        ds.attrs = {
          收件人: profile(assignee)?.title || assignee,
          路由依据: route.reason,
          渠道: makesOrder ? '待办+工单' : (ch0 === 'imsg' ? '信息号' : '邮件'),
        };
      }

      // ---- 联动：风险 → 营销刹车 ----
      if (!dry && scene.brake && script.level === '红' && script.customer) {
        const frozen = st().orders.filter(
          (o) => o.customerId === script.customer && o.engine === 'mk' && ['NEW', 'WORKING'].includes(o.status),
        );
        frozen.forEach((o) => {
          o.status = 'FROZEN';
          o.timeline.push({ time: Date.now(), text: `联动：${sceneCode} 红色风险命中，营销工单自动冻结（${runId}）` });
        });
        if (frozen.length) {
          s.events.push({ time: Date.now() - t0, name: 'linkage.brake', payload: `冻结在途营销工单 ${frozen.length} 条` });
          store.audit('系统', '联动·营销刹车', `${customer.name} 红色风险，冻结营销工单 ${frozen.map((o) => o.id).join('、')}`);
        emit('linkage:brake', { customer: script.customer, count: frozen.length });
        }
      }
      s.attrs = {
        触达: `${runRec.counts.delivered} 人次`,
        生成工单: runRec.counts.orders,
        工单等级: escalated ? `${sigLevel} → ${finalLevel}（研判上调）` : finalLevel,
        SLA: `${slaHours}h`,
        ...(related.length ? { 覆盖信号: `${related.length + 1} 条并为一张单` } : {}),
      };
    }

    s.end = Date.now() - t0;
    /* attrs 与 events 一并广播：画布上每一步都要能说清自己干了什么——
       筛选了哪条信号、去重命中没有、合规查出什么、派给谁 SLA 多久。
       以前这些只写进 span，得跳到 Trace 页才看得到。 */
    emit('step:done', {
      runId, agent: node.nid, status: s.status, attrs: s.attrs, events: s.events, ms: s.end - s.start,
    });
  }

  root.end = Date.now() - t0;
  runRec.durMs = root.end;
  runRec.status = runRec.degraded ? 'degraded' : 'ok';
  if (!dry) store.save();
  emit('run:done', { runId, order, run: runRec, dry });
  // analysis / advice 一并返回：dry 模式没有工单可挂，评测要从这里取指标
  return { run: runRec, order, extraOrders, analysis, advice, signal: signalFromLake };
}

/* ---------- 队列入口：按分数领，不按场景领 ----------
 *
 * 原来是 22 个场景各挂一条 cron，各自去领「属于自己」的信号。那意味着
 * 场景是入口，而入口决定了一切：哪条先处理由 cron 时刻表定，不由风险高低定；
 * 同一个客户的几件事被切给不同场景；12 个没有数据源的场景照样每天空转。
 *
 * 改成一条队列：谁分高先看谁。场景退到它该在的位置——一张配置表，
 * 决定「这类问题用哪套参数跑」（SLA、条线、Skill 版本、工具白名单），
 * 而不是「这条信号归谁」。归属由队列头那条信号自己带的 scene_code 决定。
 *
 * 领取本身仍走 run() 里那条带 for update skip locked 的语句，这里只 peek——
 * 并发安全在那一层，不在这一层。
 */
export async function runNext(opts = {}) {
  /* 「有线索来源」有两条路：模型产出（LEAD_SCENES）或场景自己配了事件规则。
     只看前者的话，事件型场景刚写进去的线索队列取不到。 */
  const scenes = getState().scenes.filter((x) => x.impl && hasLeadSource(x)).map((x) => x.code);
  if (!scenes.length) {
    const err = new Error('没有任何已实现的场景有模型产线索');
    err.code = 'NO_SIGNAL';
    throw err;
  }
  const top = await peekTopSignal(scenes);
  if (!top) {
    const err = new Error('队列为空——所有信号都已消费，请到工小数「造数与库表」生成或等日更');
    err.code = 'NO_SIGNAL';
    throw err;
  }
  /* 把队列头的客户交给 run()。run() 会领这个客户在该场景下分最高的那条
     ——正是刚 peek 到的这条——再把该客户其余的一并并单。 */
  return run(top.scene, { ...opts, customerId: top.customer, source: opts.source || 'queue' });
}

export function confirmPending(runId) {
  const r = pendingConfirms[runId];
  if (r) { delete pendingConfirms[runId]; r(); return true; }
  return false;
}

/* ---------- 关联排查：顺着担保 / 股权关系查一圈 ---------- */
export async function relatedScan(seedCustomerId, edgeTypes) {
  const { nodes } = await graphQuery(seedCustomerId, edgeTypes || ['guarantee'], 2);
  const members = nodes.filter((id) => id !== seedCustomerId);
  const runId = store.nextRunId();
  const t0 = Date.now();
  const runRec = {
    id: runId, scene: 'RK-02', engine: 'rk', time: Date.now(),
    skillVersion: (store.skillByScene('RK-02') || {}).active || '-',
    source: 'related-scan', status: 'ok', durMs: 0,
    counts: { signals: members.length, orders: 0, delivered: 0 },
    degraded: false, guardrails: 0, spans: [], scenario: 'related-scan',
  };
  st().runs.unshift(runRec);

  const seed = store.customer(seedCustomerId);
  const root = {
    spanId: 'sp-root', parentSpanId: null, name: 'graph.relatedScan · 担保圈排查', kind: 'graph',
    start: 0, end: null, status: 'ok',
    attrs: { 种子客户: seed.name, 关系类型: (edgeTypes || ['guarantee']).join(','), 圈内主体: nodes.length },
    events: [],
  };
  runRec.spans.push(root);

  /* ---------- 扇出：每户派一个子智能体独立排查 ----------
   * 这是系统里第二处真正的 multi-agent（orchestrator-worker）。判据：
   *   并行 ✓        圈内各户互不依赖
   *   上下文隔离 ✓  A 户的流水押品对判断 B 户毫无用处，混在一个上下文里只会互相污染
   * 每个子 agent 有自己的消息历史、自己的工具调用、自己的结论——不是一个循环里
   * 换个客户号再跑一遍。没配模型时返回 null，回落到确定性摘要。
   */
  const SUB_TOOLS = ['customer_profile', 'credit_exposure', 'collateral', 'repayment'];
  const subjects = members.map((cid) => store.customer(cid)).filter(Boolean);
  const useAgents = agentLoopAvailable();

  if (useAgents) {
    root.events.push({
      time: Date.now() - t0,
      name: 'orchestrator.fanout',
      payload: `派出 ${subjects.length} 个子智能体，并发上限 4，各自授权 ${SUB_TOOLS.length} 个工具`,
    });
  }

  const findings = useAgents
    ? await runSubAgents(subjects, async (c) => {
      const sp = {
        spanId: `sp-sub-${c.id}`, parentSpanId: root.spanId,
        name: `subagent.assess · ${c.name}`, kind: 'agent',
        start: Date.now() - t0, end: null, status: 'ok', attrs: {}, events: [],
      };
      runRec.spans.push(sp);
      const r = await runSubAgent({
        subject: c,
        context: `风险源 ${seed.name} 已劣变，${c.name} 与其处于同一担保圈（${(edgeTypes || ['guarantee']).join('/')}关系）。`
          + '请评估该主体自身的代偿能力与经营状况。',
        tools: SUB_TOOLS,
        maxSteps: 3,
        onEvent: (e) => sp.events.push({ time: Date.now() - t0, ...e }),
      });
      sp.end = Date.now() - t0;
      if (r) {
        sp.attrs = { 等级: r.level, 置信度: r.confidence, 推理轮次: r.rounds, 工具调用: r.toolCalls };
      } else {
        sp.status = 'degraded';
        sp.attrs = { 结果: '子智能体未给出结论，回落固定摘要' };
      }
      return r;
    })
    : subjects.map(() => null);

  /* ---------- 汇总：编排者按子智能体的结论决定等级与 SLA ---------- */
  const created = [];
  subjects.forEach((c, i) => {
    const f = findings[i];
    const level = f ? f.level : '橙';
    // 等级由子智能体的结论决定，红色缩短一半 SLA——这是编排者的职责，不是子 agent 的
    const slaHours = level === '红' ? 12 : 24;
    const route = routeAssignee(c, 'rk');
    const o = {
      id: store.nextOrderId(), scene: 'RK-02', engine: 'rk', customerId: c.id,
      title: `${c.name} · 担保圈传导排查（风险源：${seed.name}）`,
      level, status: 'NEW',
      assignee: route.to, orgId: c.orgId, routeReason: route.reason,
      createdAt: Date.now(), slaDue: Date.now() + slaHours * 3600e3,
      aiSummary: f
        ? f.conclusion
        : `风险源 ${seed.name} 劣变，${c.name} 处于同一担保圈，须核查代偿能力与自身经营状况`,
      analysis: f
        ? {
          conclusion: f.conclusion, riskLevel: f.level, confidence: f.confidence,
          points: f.points, skillVersion: runRec.skillVersion, from: 'subagent',
        }
        : null,
      advice: null, runId,
      timeline: [
        { time: Date.now(), text: `关联排查批量生成（${runId}）` },
        { time: Date.now(), text: `派单至 ${profile(route.to)?.name || route.to}：${route.reason}` },
      ],
    };
    st().orders.unshift(o);
    created.push(o);
    runRec.counts.orders += 1;
    runRec.counts.delivered += 1;
    runRec.spans.push({
      spanId: `sp-ord-${c.id}`, parentSpanId: root.spanId, name: `order.create · ${c.name}`, kind: 'delivery',
      start: Date.now() - t0, end: Date.now() - t0 + 40, status: 'ok',
      attrs: { 工单: o.id, 等级: level, SLA: `${slaHours}h` }, events: [],
    });
    deliver({ to: route.to, channel: 'todo', title: `【排查】${o.title}`, body: o.aiSummary.slice(0, 60), orderId: o.id });
    emit('scan:progress', { done: created.length, total: subjects.length, customer: c.name });
  });

  const withFinding = findings.filter(Boolean).length;
  root.attrs.子智能体 = useAgents ? `${withFinding} / ${subjects.length} 户给出结论` : '未启用（未配模型）';
  const reds = created.filter((o) => o.level === '红').length;
  if (reds) {
    root.events.push({ time: Date.now() - t0, name: 'orchestrator.aggregate', payload: `${reds} 户判定为红色，SLA 缩短至 12h` });
  }

  root.end = Date.now() - t0;
  runRec.durMs = root.end;
  if (useAgents && withFinding < subjects.length) runRec.degraded = true;
  store.audit('系统', '关联排查', `以 ${seed.name} 为源，沿担保关系批量生成排查工单 ${created.length} 条`
    + (useAgents ? `（${withFinding} 户由子智能体独立研判）` : ''));
  store.save();
  emit('run:done', { runId, run: runRec });
  emit('scan:done', { created });
  return created;
}

/* ---------- 试运行：只产出分析预览，不落工单、不写台账 ---------- */
/* ---------- 试运行：只产出分析预览，不落工单、不写台账 ----------
 * 原来拿内置剧本当输入。剧本删掉之后改用真实信号——preview 不消费信号，
 * 所以它看到的与正式跑的是同一条，评测结果才有可比性。 */
export async function preview(sceneCode, skillVersion, promptOverride) {
  const scene = store.scene(sceneCode);
  if (!scene) throw new Error(`场景不存在：${sceneCode}`);

  const script = await peekSignal(sceneCode);
  if (!script) {
    const err = new Error(`${sceneCode} 没有可用信号，无法试运行——请到工小数生成数据`);
    err.code = 'NO_SIGNAL';
    throw err;
  }
  const customer = script.customer ? store.customer(script.customer) : null;
  const res = await invokeModel({
    agent: 'assess', scene, customer, script, skillVer: skillVersion,
    skillPrompt: promptOverride,
  });
  return { script, customer, ...res };
}

/* ---------- SLA 超时三级升级巡检 ---------- */
export function checkEscalation() {
  const now = Date.now();
  let n = 0;
  st().orders.forEach((o) => {
    if (['NEW', 'WORKING'].includes(o.status) && o.slaDue && o.slaDue < now && o.engine === 'rk' && !o._autoEsc) {
      o.status = 'ESCALATED';
      o._autoEsc = true;
      o.escalated = (o.escalated || 0) + 1;
      // 沿组织树向上取下一级：客户经理 → 支行行长 → 二级分行主管 → 省行部门管理员
      const chain = escalationChain(o.assignee, o.engine);
      const up = chain[Math.min(o.escalated - 1, chain.length - 1)];
      const upName = profile(up)?.title || '上级';
      o.timeline.push({ time: now, text: `SLA 超时，自动升级至${upName}（第 ${o.escalated} 级）` });
      if (up) {
        deliver({ to: up, channel: 'workorder', title: `【督办】${o.id} SLA 超时升级`, body: o.title, orderId: o.id });
      }
      n++;
    }
  });
  if (n) {
    store.save();
    emit('sla:escalated', { count: n });
  }
  return n;
}

