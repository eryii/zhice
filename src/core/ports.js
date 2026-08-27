/* 工小策 · 三个端口（PRD 1.3 第 2 条：mock 可换真）
 *
 *   invokeModel  —— 模型调用
 *   graphQuery   —— 图谱查询
 *   deliver      —— 触达通道
 *   dataQuery    —— 行内取数（同上）
 *
 * 引擎只认这几个函数签名。换真实现＝在下面每个 real* 分支里填端点，
 * 其余 3000 行业务代码一行不动。设置页 →「数据源」可逐个切换并观察系统行为。
 */
import { getState, store } from './store.js';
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
 * 端口四：隐私计算取数
 *
 * 实现属于工小数的用数平台（src/platform/privacy/），不属于编排层。
 * 这里只留签名，由 shell/serverPorts 在启动时注入——引擎从此不认识
 * DH-PSI、Paillier、VFL 里的任何一个符号。
 *
 * 它是**只读、无副作用**的能力，所以将来 agent 可以自主决定要不要调；
 * 合规检查与触达则不同，那两个有副作用，只能由外壳强制调用。
 * ============================================================ */
let dataImpl = null;

export function configureDataPort(fn) { dataImpl = fn; }

/** 取一次数。未接入时明确说「未接入」，不返回假数据冒充取到了。
 *  ctx.args 是模型这一轮给的业务参数（窗口、条数…），原样透传给用数平台。 */
export async function dataQuery(tool, customerId, ctx) {
  if (!dataImpl) return { unavailable: true, summary: '用数平台未接入', data: null };
  /* 制度条款存在库里（kb_policies），但「本场景声明适用哪几条」是 Skill 的属性，
     库不知道，所以把声明的条款 id 一并带下去，服务端只拿它排序。 */
  const refs = ctx?.sceneCode ? declaredRefs(ctx.sceneCode) : [];
  const args = ctx?.args || null;
  if (!refs.length && !args) return dataImpl(tool, customerId, undefined);
  return dataImpl(tool, customerId, { ...(refs.length ? { refs } : {}), ...(args ? { args } : {}) });
}

function declaredRefs(sceneCode) {
  return store.skillActiveVersion(sceneCode)?.references || [];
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
  ],
  "actions": [
    { "title": "具体行动项", "owner": "客户经理|风控专员|信贷审查|反洗钱岗|运营主管", "priority": "紧急|高|中" }
  ],
  "products": ["产品名称，必须取自 product_match 返回的可售清单，没调过该工具就给空数组"],
  "script": "面向客户的沟通话术；风控类场景给 null"
}
points 给 2-4 条，actions 给 1-3 条。evidence.field 必须取自下文「可引用字段」列表，不得杜撰。
products 越界会被规则层剔除——可售清单是准入约束，不是建议范围。`;

/** 把引擎传来的上下文拍平成模型能读的字段表，同时充当 evidence 的合法取值域 */
async function buildContext(req) {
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
    /* graphQuery 走真实图库后是 async，这里必须 await——漏掉时拿到的是 Promise，
       g.nodes 为 undefined，读 .length 直接把整次运行打成「运行失败」。 */
    const g = await graphQuery(customer.id, null, 1);
    rows.push(['graph_query.related', `${(g.nodes || []).length - 1} 个关联主体`]);
  }
  /* 同户并单的其余信号也要进字段表——它们既是上下文，也是 evidence 的合法
     取值域。不放进来的话，模型即便看到了也没法引用，要点会因缺依据被压置信度。 */
  (req.related || []).forEach((r, i) => {
    rows.push([`related_signal.${i + 1}`,
      `[${r.scene || '—'}] ${r.title}（${r.level}级${r.score != null ? ` · ${r.score} 分` : ''}）`]);
  });
  if (req.lead) {
    rows.push(
      ['model_lead.score', String(req.lead.score)],
      ['model_lead.model', req.lead.model],
      ['model_lead.reasonCodes', (req.lead.reasonCodes || []).join('、') || '—'],
    );
  }
  return rows;
}

/* ---------- ReAct：模型自主决定取哪些数 ----------
 *
 * 这一层只做「发一轮、把 tool_calls 交回去」，循环本身在 engine 里跑——
 * 步数上限、工具授权白名单、每轮落 span 都是编排层的职责，不是模型客户端的。
 *
 * 只在真实模式且配了端点时可用。mock 模式与未配密钥时返回 supported:false，
 * 编排层据此回落到按配置遍历固定工具集的老路径：断网也要能演示完。
 */
export function agentLoopAvailable() {
  return portMode('model') === 'real' && isLLMReady();
}

/** 把工具白名单转成 OpenAI function-calling 的 schema。
 *
 * description 带上返回内容说明与用法示例——工具接口要按人机界面的标准下功夫，
 * 只写一句「客户画像（来源：CIF）」，模型既不知道能拿到什么字段，也不知道
 * 有哪些参数可调。参数声明在 flow.js 的 TOOLS[].params 里，与这里一一对应。
 */
export function toolSchemas(names, meta) {
  return names.map((n) => {
    const t = meta[n] || {};
    const desc = [
      `${t.name || n}（来源：${t.from || '—'}）`,
      t.desc || '',
      t.example ? `示例调用：${t.example}` : '',
    ].filter(Boolean).join('\n');
    return {
      type: 'function',
      function: {
        name: n,
        description: desc,
        parameters: {
          type: 'object',
          properties: {
            ...(t.params || {}),
            reason: { type: 'string', description: '为什么这一步需要取这个数' },
          },
          required: ['reason'],
        },
      },
    };
  });
}

/** 系统提示词与首轮 user 消息——与单次调用共用同一套人设和输出契约 */
export function buildAgentMessages(req) {
  const refBlock = (req.skillRefs || []).length
    ? `\n\n【适用制度】\n${req.skillRefs.map((k) => `- ${k.title}：${k.text}`).join('\n')}`
    : '';
  const system = `${req.skillPrompt || '你是银行风险与营销分析智能体。'}${refBlock}
你可以调用取数工具补充依据，一次可以调多个；证据足够时直接给出最终结论。
${OUTPUT_CONTRACT}
注意：evidence.field 只能引用你实际取到的数据字段，没取到的不许写。`;
  /* 同户并单：这一户名下其余未消费的信号一并给出。它们可能来自别的场景
     （既劣变又大额流出），要求一个通盘结论而不是就着主信号单独看。 */
  const rel = (req.related || []).length
    ? `\n【同一客户名下其余待处理信号】\n${req.related
      .map((r, i) => `${i + 1}. [${r.scene || '—'}] ${r.title}`
        + `（${r.level}级${r.score != null ? ` · ${r.score} 分` : ''}）`)
      .join('\n')}\n请给出覆盖以上全部信号的通盘结论，不要只回答主信号。`
    : '';
  const user = [
    `【场景】${req.scene.code} ${req.scene.name}（${req.scene.engine === 'mk' ? '营销' : '风控'}）`,
    `【信号】${req.script.title}`,
    req.script.detail ? `【详情】${req.script.detail}` : '',
    req.customer ? `【客户】${req.customer.name}（${req.customer.id}）` : '',
    rel,
    '',
    '先判断还缺什么依据，需要就调工具取数；依据充分后输出最终 JSON。',
  ].filter(Boolean).join('\n');
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

/** 发一轮。返回 { text, toolCalls, usage } 或 { error } */
export async function agentStep({ messages, tools }) {
  try {
    return await chat({ messages, tools });
  } catch (e) {
    return { error: e.message };
  }
}

/** 把模型最终输出解析成分析对象——与单次调用共用同一套校验 */
export function parseAnalysis(text, skillVer) {
  const raw = extractJSON(text);
  if (typeof raw.conclusion !== 'string' || !raw.conclusion.trim() || !Array.isArray(raw.points)) {
    throw new Error('模型输出缺少 conclusion 或 points');
  }
  return {
    conclusion: raw.conclusion.trim(),
    riskLevel: LEVELS.includes(raw.riskLevel) ? raw.riskLevel : '黄',
    confidence: Math.max(0, Math.min(1, Number(raw.confidence) || 0.6)),
    points: raw.points.slice(0, 6).map((p) => ({
      text: String(p.text || '').trim(),
      evidence: p.evidence && p.evidence.field
        ? { field: String(p.evidence.field), value: String(p.evidence.value ?? '') }
        : null,
    })).filter((p) => p.text),
    skillVersion: skillVer,
    // 建议部分随分析一起产出——它们共享同一份上下文，拆成两次调用没有意义
    advice: {
      actions: Array.isArray(raw.actions) ? raw.actions.slice(0, 8).map((a) => ({
        title: String(a.title || '').trim(),
        owner: String(a.owner || '客户经理'),
        priority: ['紧急', '高', '中'].includes(a.priority) ? a.priority : '中',
      })).filter((a) => a.title) : [],
      products: Array.isArray(raw.products) ? raw.products.map(String) : [],
      script: typeof raw.script === 'string' && raw.script.trim() ? raw.script.trim() : null,
    },
  };
}

async function realInvokeModel(req) {
  const fail = (reason) => ({
    data: null, degraded: true, degradeReason: reason, usage: { input: 0, output: 0 },
  });

  if (!isLLMReady()) return fail('模型端口已切真实，但未配置端点或密钥（设置 → 数据源 → 模型接入）');
  if (req.simulate === 'timeout') return fail('模型调用超时（演示脚本注入），责任链降级为规则模板');

  const rows = await buildContext(req);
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
        // 字段名不在可引用列表里就判为杜撰，剔除依据但保留要点，交给审查按「依据可溯」处理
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
      a.conclusion = '星辰控股 15 亿中票 90 天后到期，合并负债率 68.4% 越阈值，存在确定性再融资需求；风险预检（RK-03）：集团统一授信 15 亿已批 14.7 亿，增贷空间不足，但承销不占用信贷额度，不涉超限。';
      a.points = [
        { text: '15 亿中期票据 2026-11-03 到期，再融资窗口约 60 天', evidence: ev('bond.maturity', '2026-11-03') },
        { text: '合并资产负债率 68.4%，越 65% 监控阈值，直接增贷空间有限，债券承销更适配', evidence: ev('finance.leverage', '68.4%') },
        { text: '【风险预检 RK-03】集团统一授信 15 亿、已批 14.7 亿（98%），信贷额度已近用尽；承销业务不占用信贷额度，无超限风险', evidence: ev('group_credit.approved', '14.7亿/15亿') },
        { text: '他行动向：两家股份行近期对集团做过路演，窗口竞争激烈', evidence: ev('crm.competitor', '2家股份行') },
      ];
      a.confidence = 0.81;
      break;
    }
    case 'RK-03': {
      a.conclusion = '星辰集团四家成员户已批授信 14.7 亿，占统一授信额度 15 亿的 98%；星辰置业 2.4 亿增额申请批复后合计 17.1 亿，将超限 2.1 亿，建议先压降后受理。';
      a.points = [
        { text: '集团口径归并：星辰控股 8 亿 / 新能源 3 亿 / 置业 2.5 亿 / 智造 1.2 亿，合计已批 14.7 亿', evidence: ev('group_credit.members', '4 户 / 14.7亿') },
        { text: '合计用信 11.5 亿，集团整体用信率 78.2%，额度使用充分', evidence: ev('group_credit.used', '11.5亿') },
        { text: '在途申请：星辰置业项目贷增额 2.4 亿，批复后合计 17.1 亿，超统一授信额度 2.1 亿', evidence: ev('credit_apply.pending', '2.4亿') },
        { text: '建议压降顺序：星辰智造 1.2 亿授信用信率仅 66.7%，为低效占用，可先压降 0.5 亿；其余缺口由置业申请金额下调补足', evidence: ev('group_credit.member.C013', '8000万/12000万') },
        { text: '按《集团客户授信业务风险管理指引》第九条，越限的须先压降存量再行受理', evidence: ev('policy_lookup.K-006', '《集团客户授信业务风险管理指引》第九条') },
      ];
      a.confidence = 0.91;
      break;
    }
    case 'RK-05': {
      a.conclusion = `${cName} 2.4 亿项目贷受托支付资金 5 日内经两层通道回流关联方 6,200 万（回流率 77.5%），用途特征与合同约定不符，建议立即启动用途核查并暂停后续放款。`;
      a.points = [
        { text: '受托支付：T 日向宏基建材支付 8,000 万，合同用途为工程材料采购', evidence: ev('loan.entrust_pay', '8000万 / 宏基建材') },
        { text: '回流路径：宏基建材 → 两层通道账户 → 海川置地，T+3 至 T+5 分 4 笔到账 6,200 万', evidence: ev('txn.trace_path', '2 跳 / 4 笔 / 6200万') },
        { text: '海川置地与借款人存在「项目合作往来」交易关系，属关联方口径', evidence: ev('graph_query.relation', 'C012 ↔ C060 txn') },
        { text: `借款人当前用信 ${fmtMoney(exp.used)}，占授信 ${exp.credit ? Math.round(exp.used / exp.credit * 100) : 0}%，无二次放款缓冲`, evidence: ev('credit_exposure.total', `${exp.used}万`) },
        { text: '按《固定资产贷款管理暂行办法》第二十五条，资金短期回流应认定用途违规，视情况提前收回', evidence: ev('policy_lookup.K-007', '《固定资产贷款管理暂行办法》第二十五条') },
      ];
      a.confidence = 0.89;
      break;
    }
    case 'RK-10': {
      a.conclusion = `${cName}账户近 30 日交易特征疑似符合「拆分规避大额上报 + 快进快出」，建议移交反洗钱岗核查并补充贸易背景尽调，是否报送由反洗钱岗决定。`;
      a.points = [
        { text: '拆分规避：41 笔单笔金额集中于 4.6~4.9 万元，紧贴 5 万元大额上报线', evidence: ev('txn.split_pattern', '41 笔 / 4.6~4.9万') },
        { text: '快进快出：其中 33 笔当日进当日出，账户日终余额始终低于 8 万元', evidence: ev('txn.same_day_out', '33/41') },
        { text: '异地集中：对手方涉 3 个异地省份共 9 个账户，与客户经营地及批发零售业态不匹配', evidence: ev('txn.counterparty_geo', '3 省 / 9 户') },
        { text: '未见对应贸易背景单证（合同、发票、物流）', evidence: ev('customer_profile.trade_doc', '缺失') },
        { text: '按《大额交易和可疑交易报告管理办法》第十一条，应作为可疑线索提交核查', evidence: ev('policy_lookup.K-008', '《金融机构大额交易和可疑交易报告管理办法》第十一条') },
      ];
      a.confidence = 0.83;
      break;
    }
    case 'MK-02': {
      a.conclusion = `${cName}为核心企业中核装备的一级供应商，近 60 日新增确权应付 3,200 万、账期 90 天，存在明确的账期占用融资缺口，建议以「开户 + 保理」组合切入。`;
      a.points = [
        { text: '核心企业中核装备（AA 评级）新增对其确权应付 3,200 万，账期 90 天', evidence: ev('graph_query.supply', 'C020 → C023 新增应付') },
        { text: '合作 3 年、履约稳定，保理额度可按确权应付的 80% 测算，约 2,560 万', evidence: ev('crm.coop_years', '3 年') },
        { text: '客户尚未在我行开户，结算与融资可一次性承接，避免只做单笔融资', evidence: ev('customer_profile.acct', '未开户') },
        { text: '保理基于核心企业信用，不占用对手方自身授信，审批路径短', evidence: ev('product_match.PR-06', '供应链保理') },
      ];
      a.confidence = 0.8;
      break;
    }
    case 'MK-04': {
      const aum = customer && customer.aum != null ? customer.aum : 0;
      a.conclusion = `${cName}代发入账已 14 个月且金额稳定，但零售产品持有为零、资金留存率仅 22%，建议以信用卡作为第一个产品切入，再引导首笔理财。`;
      a.points = [
        { text: '月均代发 1.8 万元，连续 14 个月无中断，收入稳定性良好', evidence: ev('payroll.months', '14 个月') },
        { text: `账户留存 AUM 仅 ${aum} 万元，工资到账次日转出 78%，资金未沉淀`, evidence: ev('txn.retention_ratio', '22%') },
        { text: '我行信用卡 / 消费贷 / 理财持有数均为 0，属零渗透客户', evidence: ev('crm.product_hold', '0/3') },
        { text: '转化顺序建议：信用卡（门槛最低）→ 首笔理财 → 消费贷；理财须提示过往业绩不代表未来表现', evidence: ev('policy_lookup.K-004', '《对公客户营销行为规范》第五条') },
      ];
      a.confidence = 0.76;
      break;
    }
    case 'MK-09': {
      a.conclusion = `${cName}存续项目贷 9,000 万距到期 58 天，36 期还款零逾期、结算贡献稳定，建议提前 30 天介入，按「平续 + 增额 3,000 万」方案沟通。`;
      a.points = [
        { text: '存续项目贷 9,000 万，2026-10-15 到期，剩余 58 天，处于 60 天介入窗口内', evidence: ev('loan.maturity', '2026-10-15') },
        { text: '履约前提：36 期还款零逾期，五级分类始终为正常，无主动增额禁止项', evidence: ev('loan.overdue_days', '0') },
        { text: `授信 ${fmtMoney(exp.credit)}、用信 ${fmtMoney(exp.used)}，剩余空间 ${fmtMoney(exp.credit - exp.used)}，可覆盖增额需求`, evidence: ev('credit_exposure.total', `${exp.credit - exp.used}万`) },
        { text: '近一年结算流水 2.4 亿，综合收益覆盖资金成本，具备重定价让利空间', evidence: ev('txn.settle_year', '2.4亿') },
      ];
      a.confidence = 0.85;
      break;
    }
    case 'MK-10': {
      a.conclusion = `${cName}近 14 日累计他行转出 1,850 万、日均余额降幅 63%，且伴随结算笔数下降 41%，判定为他行搬家而非经营性支出，建议 3 日内上门挽留。`;
      a.points = [
        { text: '近 14 日累计转出 1,850 万，日均余额由 2,100 万降至 780 万（-63%）', evidence: ev('anomaly.outflow_burst', '1850万 / -63%') },
        { text: '对手方为两家股份行同名账户，非供应商或员工，排除经营性支出', evidence: ev('txn.counterparty_same_name', '2 家股份行') },
        { text: '同期我行结算笔数环比 -41%，主结算行地位正在流失', evidence: ev('txn.settle_count_mom', '-41%') },
        { text: '推断原因：该客户为供应链上游，他行近期对中核装备供应商做过批量授信推介，可能以额度与价格切入', evidence: ev('crm.competitor', '他行批量推介') },
        { text: '可置换方案：结算价格套餐挽留档 + 供应链保理提额；价格让步需主管确认，话术中不直接报价', evidence: ev('product_match.PR-10', '结算价格套餐 · 挽留档') },
      ];
      a.confidence = 0.79;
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

  // 演示「禁用话术」剧本：让初稿带上绝对化表述，交给审查打回
  if (script.title.includes('必然违约') || (script.detail || '').includes('必然违约')) {
    a.conclusion = `${cName}涉重大诉讼，后续必然违约，建议立即压退。`;
    a.confidence = 0.83;
  }
  return a;
}

/* ============================================================
 * 端口二：图谱查询
 *
 * 真实现是一个可注入的适配器：服务端注入直连 Neo4j 的版本，浏览器注入
 * 打服务端 API 的版本，core/ 不认识这两者中的任何一个。
 *
 * 这个端口是异步的——图库查询本来就是跨进程的网络调用，装成同步只能靠
 * 预先把整张图搬进内存，那就等于没接图库。mock 分支也一并返回 Promise，
 * 免得调用方要区分两种形态。
 * ============================================================ */
let graphAdapter = null;

/** 由宿主在启动时注入，签名 (customerId, types, depth) => Promise<{nodes, edges}> */
export function configureGraphPort(fn) {
  graphAdapter = fn;
}

export async function graphQuery(customerId, types, depth) {
  if (portMode('graph') === 'real') {
    if (!graphAdapter) throw new PortNotConfigured('graph');
    return graphAdapter(customerId, types, depth);
  }
  return mockGraphQuery(customerId, types, depth);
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
    time: Date.now(),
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
  model: { name: '模型调用', fn: 'invokeModel()', file: 'core/ports.js', desc: '智能体的推理入口：分析、建议的结构化输出都从这里出' },
  graph: { name: '图谱查询', fn: 'graphQuery()', file: 'core/ports.js', desc: '客户信息 关系图、担保圈查一圈、取数补上下文共用同一入口' },
  delivery: { name: '触达通道', fn: 'deliver()', file: 'core/ports.js', desc: '待办 / 邮件 / 信息号 / 工单流转四渠道，带四态回执' },
};

export { PortNotConfigured };
