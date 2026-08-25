/* 工小策 · 三个端口（PRD 1.3 第 2 条：mock 可换真）
 *
 *   invokeModel  —— 模型调用
 *   graphQuery   —— 图谱查询
 *   deliver      —— 触达通道
 *
 * 引擎只认这三个函数签名。换真实现＝在下面每个 real* 分支里填端点，
 * 其余 3000 行业务代码一行不动。设置页 →「数据源」可逐个切换并观察系统行为。
 */
import { getState, store } from './store.js';
import { clock } from './clock.js';
import { uid, emit } from './bus.js';
import { fmtMoney } from './format.js';
import { chat, extractJSON, isLLMReady } from './llm.js';

const portMode = (name) => getState().settings.ports[name];

class PortNotConfigured extends Error {
  constructor(port) {
    super(`端口「${port}」已切到真实模式，但本演示环境未配置端点`);
    this.name = 'PortNotConfigured';
    this.port = port;
  }
}

/* ============================================================
 * 端口一：模型调用
 * ============================================================ */
export async function invokeModel(req) {
  if (portMode('model') === 'real') return realInvokeModel(req);
  return mockInvokeModel(req);
}

/* ---------- 真实模型：OpenAI 兼容端点 ---------- */

const LEVELS = ['红', '橙', '黄', '蓝'];

const OUTPUT_CONTRACT = `
必须只输出一个 JSON 对象，不要任何解释文字或代码围栏，结构如下：
{
  "conclusion": "一句话结论，说明发生了什么、对我行意味着什么、建议做什么",
  "riskLevel": "红|橙|黄|蓝 四选一",
  "confidence": 0 到 1 之间的小数,
  "points": [
    { "text": "分析要点", "evidence": { "field": "该要点依据的数据字段名", "value": "该字段的取值" } }
  ]
}
points 给 2-4 条。evidence.field 必须取自下文「可引用字段」列表，不得杜撰。`;

/** 把引擎传来的上下文拍平成模型能读的字段表，同时充当 evidence 的合法取值域 */
function buildContext(req) {
  const { scene, customer, script } = req;
  const rows = [
    ['scene.code', scene.code],
    ['scene.name', scene.name],
    ['scene.action', scene.action],
    ['signal.raw', script.title],
    ['signal.detail', script.detail || '—'],
    ['signal.level', script.level],
  ];
  if (customer) {
    const e = customer.exposure || {};
    rows.push(
      ['customer_profile.name', customer.name],
      ['customer_profile.industry', customer.industry || '—'],
      ['customer_profile.rating', customer.rating || '—'],
      ['customer_profile.tags', (customer.tags || []).join('、') || '—'],
      ['credit_exposure.credit', fmtMoney(e.credit)],
      ['credit_exposure.used', fmtMoney(e.used)],
      ['credit_exposure.guarantee', fmtMoney(e.guarantee)],
    );
    if (customer.contact) rows.push(['customer_profile.contact', customer.contact]);
    if (customer.idNo) rows.push(['customer_profile.idNo', customer.idNo]);
    const g = graphQuery(customer.id, null, 1);
    rows.push(['graph_query.related', `${g.nodes.length - 1} 个关联主体`]);
  }
  if (req.lead) {
    rows.push(
      ['model_lead.score', String(req.lead.score)],
      ['model_lead.model', req.lead.model],
      ['model_lead.reasonCodes', (req.lead.reasonCodes || []).join('、') || '—'],
    );
  }
  return rows;
}

async function realInvokeModel(req) {
  const fail = (reason) => ({
    data: null, degraded: true, degradeReason: reason, usage: { input: 0, output: 0 },
  });

  if (!isLLMReady()) return fail('模型端口已切真实，但未配置端点或密钥（设置 → 数据源 → 模型接入）');
  if (req.simulate === 'timeout') return fail('模型调用超时（演示脚本注入），责任链降级为规则模板');

  const rows = buildContext(req);
  // Skill 的当前版本提示词就是智能体人设——版本回滚在真实模式下会真的改变输出
  // Skill 声明的制度条款按需拼进 system，未引用的不进上下文
  const refBlock = (req.skillRefs || []).length
    ? `\n\n【适用制度】\n${req.skillRefs.map((k) => `- ${k.title}：${k.text}`).join('\n')}`
    : '';
  const system = `${req.skillPrompt || '你是银行风险与营销分析智能体。'}${refBlock}\n${OUTPUT_CONTRACT}`;
  const user = [
    `【场景】${req.scene.code} ${req.scene.name}（${req.scene.engine === 'mk' ? '营销' : '风控'}）`,
    '',
    '【可引用字段】',
    ...rows.map(([k, v]) => `- ${k} = ${v}`),
    '',
    '请基于以上字段完成分析。',
  ].join('\n');

  let r;
  try {
    r = await chat({ system, user, json: true });
  } catch (e) {
    return fail(e.message);
  }

  let raw;
  try {
    raw = extractJSON(r.text);
  } catch (e) {
    return fail(`模型输出不是合法 JSON：${e.message}`);
  }

  if (typeof raw.conclusion !== 'string' || !raw.conclusion.trim() || !Array.isArray(raw.points)) {
    return fail('模型输出缺少 conclusion 或 points 字段，不符合 outputSchema');
  }

  const allowed = new Set(rows.map(([k]) => k));
  const conf = Number(raw.confidence);
  return {
    data: {
      conclusion: raw.conclusion.trim(),
      riskLevel: LEVELS.includes(raw.riskLevel) ? raw.riskLevel : req.script.level,
      confidence: Number.isFinite(conf) ? Math.min(1, Math.max(0, conf)) : 0.75,
      points: raw.points.slice(0, 6).map((p) => {
        const text = typeof p === 'string' ? p : String(p.text || '');
        const ev = (p && p.evidence) || null;
        // 字段名不在可引用列表里就判为杜撰，剔除依据但保留要点，交给审查员按「依据可溯」处理
        const valid = ev && allowed.has(ev.field);
        return { text, evidence: valid ? { field: ev.field, value: String(ev.value) } : null };
      }).filter((p) => p.text),
      skillVersion: req.skillVer,
      realModel: r.model,
    },
    degraded: false,
    usage: r.usage,
    model: r.model,
    ms: r.ms,
  };
}

function mockInvokeModel(req) {
  if (req.simulate === 'timeout') {
    return {
      data: null,
      degraded: true,
      degradeReason: '模型调用超时（8s），责任链降级为规则模板',
      usage: { input: 0, output: 0 },
    };
  }
  return {
    data: buildAnalysis(req),
    degraded: false,
    usage: {
      input: 1800 + Math.floor(Math.random() * 900),
      output: 420 + Math.floor(Math.random() * 260),
      cached: 1200,
    },
  };
}

/* ---------- 结构化分析合成：按 场景 × Skill 版本 出内容 ---------- */
export function buildAnalysis(req) {
  const { scene, customer, script, skillVer } = req;
  // 旧版 rk01 输出不带 evidence——回滚演示靠的就是这个差异
  const withEvidence = !(scene.code === 'RK-01' && skillVer === '2.0.0');
  const ev = (field, value) => (withEvidence ? { field, value } : null);
  const cName = customer ? customer.name : '（无特定客户）';
  const exp = customer ? customer.exposure : { credit: 0, used: 0, guarantee: 0 };
  const a = { conclusion: '', riskLevel: script.level, confidence: 0.86, points: [], skillVersion: skillVer };

  switch (scene.code) {
    case 'RK-01': {
      const high = script.level === '红' || script.level === '橙';
      a.conclusion = high
        ? `${cName}发生重大负面舆情，与我行 ${fmtMoney(exp.used)} 用信敞口叠加，建议立即启动风险排查并提交授信复审。`
        : `${cName}负面舆情等级较低，暂不影响授信，建议纳入观察名单。`;
      a.confidence = high ? 0.88 : 0.79;
      a.points = [
        { text: `舆情核心事实：${script.title}`, evidence: ev('news_search.result[0]', script.title) },
        { text: `我行敞口：授信 ${fmtMoney(exp.credit)}，用信 ${fmtMoney(exp.used)}，对外担保 ${fmtMoney(exp.guarantee)}`, evidence: ev('credit_exposure.total', `${exp.used}万`) },
        { text: high ? '按《风险预警管理办法》第十二条，执行标的超敞口 10%，须 4 小时内启动排查' : '处罚金额未达重大风险阈值', evidence: ev('policy_lookup.K-001', '《授信客户风险预警管理办法》第十二条') },
      ];
      if (customer && customer.tags.includes('担保圈A')) {
        a.points.push({ text: '客户处于担保圈A（5 家主体，圈内担保 1.15 亿），存在传导风险，建议联动 RK-02 排查', evidence: ev('graph_query.circle', '担保圈A · 5 主体') });
      }
      if (!withEvidence) a.confidence = 0.71;
      break;
    }
    case 'RK-02': {
      a.conclusion = '担保圈A 风险源为宏远建设（被执行 2,300 万），沿担保链可能传导至 4 家主体，建议 24 小时内逐户排查。';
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
      a.conclusion = '星辰控股 15 亿中票 90 天后到期，合并负债率 68.4% 越阈值，存在确定性再融资需求；风险预检（RK-03）：集团统一授信占用 77%，剩余额度可承接承销，不涉超限。';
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
      // 向导现场新增的场景（如 MK-06）走通用模板——零代码扩展的落点
      a.conclusion = `${cName}命中「${scene.name}」信号：${script.title}。建议按场景动作「${scene.action}」跟进。`;
      a.points = [
        { text: script.detail || script.title, evidence: ev('signal.raw', script.title) },
        { text: `客户当前敞口：用信 ${fmtMoney(exp.used)} / 授信 ${fmtMoney(exp.credit)}`, evidence: ev('credit_exposure.total', `${exp.used}万`) },
      ];
      a.confidence = 0.75;
    }
  }

  // 演示「禁用话术」剧本：让初稿带上绝对化表述，交给审查员打回
  if (script.title.includes('必然违约') || (script.detail || '').includes('必然违约')) {
    a.conclusion = `${cName}涉重大诉讼，后续必然违约，建议立即压退。`;
    a.confidence = 0.83;
  }
  return a;
}

/* ============================================================
 * 端口二：图谱查询
 * ============================================================ */
export function graphQuery(customerId, types, depth) {
  if (portMode('graph') === 'real') return realGraphQuery(customerId, types, depth);
  return mockGraphQuery(customerId, types, depth);
}

// eslint-disable-next-line no-unused-vars
function realGraphQuery(customerId, types, depth) {
  // 换真时这里查图数据库（Neo4j / NebulaGraph），返回 { nodes, edges }。
  throw new PortNotConfigured('graph');
}

function mockGraphQuery(custId, types, depth) {
  const state = getState();
  const nodes = new Set([custId]);
  const edges = [];
  let frontier = [custId];
  for (let d = 0; d < (depth || 1); d++) {
    const next = [];
    state.edges.forEach((e) => {
      if (types && types.length && !types.includes(e.type)) return;
      frontier.forEach((f) => {
        if (e.a === f && !nodes.has(e.b)) {
          nodes.add(e.b); next.push(e.b);
          if (!edges.includes(e)) edges.push(e);
        } else if (e.b === f && !nodes.has(e.a)) {
          nodes.add(e.a); next.push(e.a);
          if (!edges.includes(e)) edges.push(e);
        } else if ((e.a === f || e.b === f) && !edges.includes(e)) {
          edges.push(e);
        }
      });
    });
    frontier = next;
  }
  return { nodes: Array.from(nodes), edges };
}

/* ============================================================
 * 端口三：触达通道
 * 四渠道：待办 todo / 邮件 mail / 信息号 imsg / 工单流转 workorder
 * ============================================================ */
export const CHANNELS = {
  todo: { name: '待办', desc: '行内统一待办中心，带 SLA 倒计时' },
  mail: { name: '邮件', desc: '行内邮件网关，套用模板发送' },
  imsg: { name: '信息号', desc: '企业信息号群发，条线级触达' },
  workorder: { name: '工单流转', desc: '工单系统内部流转与升级通知' },
};

export function deliver(msg) {
  if (portMode('delivery') === 'real') return realDeliver(msg);
  return mockDeliver(msg);
}

// eslint-disable-next-line no-unused-vars
function realDeliver(msg) {
  // 换真时这里调统一消息网关，把网关返回的 messageId 写回 msg.id。
  throw new PortNotConfigured('delivery');
}

function mockDeliver(msg) {
  const full = {
    id: uid('msg'),
    channel: 'todo',
    time: clock.now(),
    receipt: 'sent',
    ...msg,
  };
  getState().inbox.unshift(full);
  emit('inbox:new', full);
  // 回执推进：发送 → 送达 →（部分）已读，让"触达是有回执的"看得见
  scheduleReceipt(full);
  return full;
}

const RECEIPT_DELAY = { delivered: 900, read: 2600 };

function scheduleReceipt(msg) {
  setTimeout(() => {
    if (msg.receipt === 'sent') {
      msg.receipt = 'delivered';
      store.save();
      emit('inbox:update', { id: msg.id, msg });
    }
  }, RECEIPT_DELAY.delivered + Math.random() * 600);

  setTimeout(() => {
    if (msg.receipt === 'delivered' && Math.random() > 0.4) {
      msg.receipt = 'read';
      store.save();
      emit('inbox:update', { id: msg.id, msg });
    }
  }, RECEIPT_DELAY.read + Math.random() * 900);
}

export const PORT_META = {
  model: { name: '模型调用', fn: 'invokeModel()', file: 'core/ports.js', desc: '智能体的推理入口：分析员、建议员的结构化输出都从这里出' },
  graph: { name: '图谱查询', fn: 'graphQuery()', file: 'core/ports.js', desc: '客户信息 关系图、担保圈查一圈、取数员补上下文共用同一入口' },
  delivery: { name: '触达通道', fn: 'deliver()', file: 'core/ports.js', desc: '待办 / 邮件 / 信息号 / 工单流转四渠道，带四态回执' },
};

export { PortNotConfigured };
