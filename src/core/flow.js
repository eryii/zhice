/* 工小策 · 编排模型
 *
 * 场景的执行流水线由一串节点组成，而不再是一个 squad 字符串数组。
 * 注意：这些节点是**确定性步骤**，不是智能体——不要被「筛选/分析」这类命名误导。
 * 升级的意义在于三件事：
 *   · 同类节点可多实例（两个取数取不同工具集；二次分析做交叉复核）
 *   · 人工确认点成为独立节点，可插在任意位置，而非写死在建议之后
 *   · 顺序可调，但受硬约束校验（审查必须在分发之前等）
 *
 * 运行时是顺序执行，所以流水线是线性的——不引入坐标与任意连线，
 * 那些在这个执行模型下没有语义。
 */

export const NODE_TYPES = {
  filter: {
    type: 'filter', name: '筛选', kind: 'step',
    role: '扫描信号、去重合并、初判紧急度',
    singleton: true, pinned: 'head', removable: false,
  },
  /* 取数、分析、建议合并成一个节点，因为它们本来就该是一件事：
     ReAct 是「思考 → 取数 → 观察 → 再思考」，推理正是驱动下一次取数的东西。
     切成三个节点等于按工种拆、顺序执行、共享全部上下文——这是 Anthropic 明确
     点名的 problem-centric decomposition 反模式，交接处只会丢信息。
     合并之后它是全系统唯一的 kind: 'agent'。
     singleton 保持 false：多个实例即交叉复核，结论分歧时下调置信度。 */
  assess: {
    type: 'assess', name: '研判', kind: 'agent',
    role: '自主取数、结构化分析、给出处置建议',
    singleton: false, removable: true,
  },
  review: {
    type: 'review', name: '审查', kind: 'step',
    role: '脱敏、禁用话术、依据核验、门禁',
    singleton: true, removable: false,
  },
  dispatch: {
    type: 'dispatch', name: '分发', kind: 'step',
    role: '解析收件人、选择渠道、触发联动',
    singleton: true, pinned: 'tail', removable: false,
  },
  confirm: {
    type: 'confirm', name: '人工确认', kind: 'control',
    role: '暂停流转，等待指定角色确认',
    singleton: false, removable: true,
  },
};

/* kind 只有两种：step 是确定性步骤，control 是编排原语（人工确认）。
   目前一个真正的智能体都没有——六个「员」全是固定代码，取数的返回值甚至是写死的字符串。
   S1b 把取数/分析/建议合并成 assess 之后，它会是唯一一个 kind: 'agent'。 */
export const STEP_TYPES = Object.values(NODE_TYPES).filter((t) => t.kind === 'step');
export const CONTROL_TYPES = Object.values(NODE_TYPES).filter((t) => t.kind === 'control');

let seq = 0;
export const newNid = (type) => `${type}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

/* 老数据兼容：squad 里的 collect / analyze / advise 折叠成一个 assess。
   折叠而不是逐个映射——否则 ['collect','analyze','advise'] 会变成三个研判节点。 */
const LEGACY_ASSESS = new Set(['collect', 'analyze', 'advise']);

export function foldLegacy(types) {
  const out = [];
  types.forEach((t) => {
    const v = LEGACY_ASSESS.has(t) ? 'assess' : t;
    if (v === 'assess' && out[out.length - 1] === 'assess') return;
    out.push(v);
  });
  return out;
}

/** 把已存的 flow 节点列表就地折叠（store 载入时迁移用） */
export function foldLegacyFlow(flow) {
  const out = [];
  flow.forEach((n) => {
    if (!LEGACY_ASSESS.has(n.type)) { out.push(n); return; }
    if (out[out.length - 1]?.type === 'assess') {
      // 合并配置：三个老节点各自的配置项并到同一个 assess 上
      out[out.length - 1].config = { ...(out[out.length - 1].config || {}), ...(n.config || {}) };
      return;
    }
    out.push({ ...n, type: 'assess', nid: n.nid.replace(/^(collect|analyze|advise)/, 'assess') });
  });
  return out;
}

/**
 * 把场景归一化成节点列表。
 * 老数据只有 squad + intervention，这里向后兼容地转换一次。
 */
export function normalizeFlow(scene) {
  if (Array.isArray(scene.flow) && scene.flow.length) return scene.flow;

  // 老数据的 squad 里是 collect / analyze / advise 三项，折叠成一个 assess；
  // 连续重复的只留一个，否则一条流水线会冒出三个研判节点
  const squad = foldLegacy(scene.squad || ['filter', 'dispatch']);
  const flow = [];
  // nid 必须是确定性的：界面与引擎各自调用一次 normalizeFlow，
  // 若用时间戳生成 id，两边算出的节点 id 对不上，运行时节点就永远不会点亮。
  const push = (t, config) => flow.push({ nid: `${t}-${flow.length}`, type: t, ...(config ? { config } : {}) });
  squad.forEach((t) => {
    if (!NODE_TYPES[t]) return;
    push(t);
    // 老的 intervention 声明等价于在该智能体之后插一个人工确认节点
    if ((scene.intervention || {})[t] === 'confirm') push('confirm', { role: 'wang' });
  });
  return flow;
}

/** 节点列表回写场景：同时维护 squad 与 intervention，保证既有逻辑与库结构不变 */
export function applyFlow(scene, flow) {
  // 空流水线一定是异常（校验器也不会放行），写进去会让 normalizeFlow 静默回落到 squad，
  // 表现为"配置莫名其妙丢了"。这里直接拒绝。
  if (!Array.isArray(flow) || flow.length === 0) return scene;
  scene.flow = flow;
  scene.squad = flow.filter((n) => NODE_TYPES[n.type]?.kind === 'step').map((n) => n.type);
  const intervention = {};
  flow.forEach((n, i) => {
    if (n.type !== 'confirm') return;
    const prev = [...flow.slice(0, i)].reverse().find((x) => NODE_TYPES[x.type]?.kind === 'step');
    if (prev) intervention[prev.type] = 'confirm';
  });
  scene.intervention = Object.keys(intervention).length ? intervention : undefined;
  return scene;
}

/**
 * 约束校验。返回 { ok, errors[], warnings[] }。
 * 硬约束来自执行语义与合规要求，不是随意加的：
 *   · 筛选是入口，分发是出口
 *   · 审查必须在分发之前，否则等于未经合规检查就触达
 *   · 分析之前必须有取数，否则没有上下文可分析
 */
export function validateFlow(flow) {
  const errors = [];
  const warnings = [];
  const types = flow.map((n) => n.type);
  const idxOf = (t) => types.indexOf(t);
  const countOf = (t) => types.filter((x) => x === t).length;

  if (types[0] !== 'filter') errors.push('流水线必须以筛选开始');
  if (types[types.length - 1] !== 'dispatch') errors.push('流水线必须以分发结束');

  Object.values(NODE_TYPES).filter((t) => t.singleton).forEach((t) => {
    const c = countOf(t.type);
    if (c === 0) errors.push(`缺少${t.name}`);
    if (c > 1) errors.push(`${t.name}只能有一个`);
  });

  if (idxOf('review') > -1 && idxOf('dispatch') > -1 && idxOf('review') > idxOf('dispatch')) {
    errors.push('审查必须排在分发之前，否则将在未经合规检查的情况下触达');
  }

  // 取数与分析之间的先后不再需要校验——它们在同一个 agent 里，
  // 由 ReAct 循环自己决定取几轮，不是两个节点的排序问题
  if (idxOf('assess') === -1) warnings.push('流水线里没有研判节点，将直接按原始信号建单');

  if (countOf('assess') > 1) warnings.push('存在多个研判节点，后续节点将执行交叉复核并在结论分歧时下调置信度');
  if (countOf('confirm') > 0 && idxOf('confirm') < idxOf('review')) {
    warnings.push('人工确认点排在审查之前，确认时看到的是未经合规改写的初稿');
  }

  return { ok: errors.length === 0, errors, warnings };
}

export const nodeLabel = (n) => NODE_TYPES[n.type]?.name || n.type;

/* ============================================================
 * 节点配置
 *
 * Skill 只作用于分析——它是分析的系统提示词与版本生命周期。
 * 其余节点的行为参数在这里声明，由引擎在运行时读取，
 * 而不是像过去那样按场景编码写死在 engine.js 里。
 * ============================================================ */

/* from 对齐 core/lake/domains.js 的来源域：行内自有 / 外部引入 / 加工产出，
   界面上按它上色，一眼看出这条数据从哪来。 */
export const TOOLS = {
  customer_profile: { name: '客户画像', from: 'CIF 主数据', domain: 'internal' },
  credit_exposure: { name: '授信敞口', from: '信贷系统', domain: 'internal' },
  repayment: { name: '还款记录', from: '信贷系统', domain: 'internal' },
  collateral: { name: '押品信息', from: '押品系统', domain: 'internal' },
  graph_query: { name: '关系图谱', from: '图库 · Neo4j', domain: 'internal' },
  news_search: { name: '舆情检索', from: '第三方舆情服务商', domain: 'external' },
  product_match: { name: '产品匹配', from: '产品目录', domain: 'derived' },
  policy_lookup: { name: '制度条款', from: '知识库', domain: 'derived' },
  // 隐私计算：参与方之间不交换明细，只交换建模结果，因此仅返回 1~5 分箱
  fed_peer_debt: { name: '他行共债水平', from: '同业联邦', domain: 'fed', federated: true, grain: '仅 1~5 分箱' },
  fed_tax_invoice: { name: '银税联合评分', from: '银税联邦', domain: 'fed', federated: true, grain: '仅 1~5 分箱' },
};

export const FED_TOOLS = Object.keys(TOOLS).filter((k) => TOOLS[k].federated);

/* 紧急度由低到高。这一份是唯一来源——引擎的门槛比较必须 import 它，
   不能各处各写一份，否则少一个档位就会让整类信号被静默丢弃。 */
export const LEVEL_ORDER = ['绿', '黄', '橙', '红'];

export const NODE_CONFIG = {
  filter: {
    minLevel: {
      label: '最低处理等级', type: 'select', options: LEVEL_ORDER, def: '绿',
      hint: '低于该等级的信号直接丢弃，不进入后续节点',
    },
    dedupHours: {
      label: '去重窗口', type: 'number', unit: '小时', def: 24, min: 1, max: 168,
      hint: '同源信号在窗口内只处理一次',
    },
  },
  assess: {
    tools: {
      label: '取数工具', type: 'tools', def: null,
      hint: '不选则按场景条线取默认工具集。这是**授权白名单**，不是必调列表',
    },
    fedTools: {
      label: '隐私计算取数', type: 'fedTools', def: [],
      hint: '联邦参与方之间不交换明细，只返回分箱结果；勾选后进入上下文的是档位而非原值',
    },
    maxSteps: {
      label: '推理轮次上限', type: 'number', def: 4, min: 1, max: 10,
      hint: 'ReAct 循环最多跑几轮。这是三类护栏里的 action-chain limit——'
        + '没有上限的 agent 循环是生产事故的温床',
    },
    crossCheck: {
      label: '独立复核', type: 'switch', def: false,
      hint: '研判完成后另派一个复核子智能体独立质疑结论。'
        + '分歧时置信度压到门禁以下，由既有的置信度规则转人工——'
        + '相当于双人复核，高风险场景建议打开',
    },
    requireEvidence: {
      label: '要点必须携带依据', type: 'switch', def: true,
      hint: '关闭后审查不再因缺少 evidence 下调置信度',
    },
    maxActions: {
      label: '行动项上限', type: 'number', def: 3, min: 1, max: 8,
      hint: '超出部分截断，避免工单动作过多难以执行',
    },
  },
  review: {
    confidenceGate: {
      label: '置信度门禁', type: 'number', def: 0.6, min: 0, max: 1, step: 0.05,
      hint: '低于该值转人工复核队列',
    },
    maskPII: {
      label: '敏感信息脱敏', type: 'switch', def: true,
      hint: '手机号、证件号自动改写',
    },
    banned: {
      label: '禁用话术', type: 'tags', def: ['必然违约', '肯定坏账', '保证收益', '稳赚', '必涨'],
      hint: '命中则打回重生成',
    },
  },
  dispatch: {
    channel: {
      label: '触达渠道', type: 'select', def: 'todo',
      options: ['todo', 'mail', 'imsg'],
      optionLabels: { todo: '待办（生成工单）', mail: '邮件（不生成工单）', imsg: '信息号（不生成工单）' },
    },
  },
  confirm: {
    role: {
      label: '确认角色', type: 'user', def: 'wang',
      hint: '流转暂停后由该角色确认',
    },
  },
};

/** 取节点某项配置，未设置则回落到声明的默认值 */
export function cfg(node, key) {
  const schema = (NODE_CONFIG[node?.type] || {})[key];
  const v = (node?.config || {})[key];
  if (v === undefined || v === null) return schema ? schema.def : undefined;
  return v;
}

/** 场景默认的取数工具集——旧的按场景编码分支挪到这里 */
export function defaultTools(scene) {
  // 这是**授权白名单**，不是必调列表——ReAct 可用时由模型从中挑，
  // 挑白名单之外的会被拒绝并回告模型（tool-call restriction）。
  // 押品与还款是用数平台真实提供的能力，风控线一律放开。
  if (scene.code === 'RK-01') return ['customer_profile', 'credit_exposure', 'graph_query', 'news_search', 'collateral', 'repayment'];
  // 供应链拓客的判断依据在核心企业那一侧，不查图谱就只剩一个空壳客户
  if (scene.code === 'MK-02') return ['customer_profile', 'credit_exposure', 'graph_query', 'product_match'];
  // 代发客群是个人客户，没有授信敞口可取
  if (scene.code === 'MK-04') return ['customer_profile', 'product_match'];
  if (scene.engine === 'mk') return ['customer_profile', 'credit_exposure', 'product_match'];
  return ['customer_profile', 'credit_exposure', 'graph_query', 'policy_lookup', 'collateral', 'repayment'];
}

/** 该节点是否有可配置项 */
export const hasConfig = (type) => Object.keys(NODE_CONFIG[type] || {}).length > 0;
