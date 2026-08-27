/* 工小策 · 编排模型
 *
 * 场景的执行流水线是两条固定基线之一，外加一个「研判后要不要人工确认」的开关。
 * 曾经可以自由编排——拖拽、增删、多实例、顺序可调，配一套硬约束校验兜底。
 * 实测 22 个场景只落在三种形态上，自定义 flow 一个都没有，于是撤掉了。
 *
 * 注意：除 assess 外的节点都是**确定性步骤**，不是智能体——
 * 不要被「筛选/审查」这类命名误导。assess 是全系统唯一的 kind: 'agent'。
 *
 * 可调的是节点**配置**（等级门槛、去重窗口、工具白名单、置信度门禁…），
 * 声明在 NODE_CONFIG，存在 scene.nodeConfig 上，由引擎运行时读取。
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
   assess 是全系统唯一的 kind: 'agent'。 */

/* ============================================================
 * 固定形态
 *
 * 流水线原来是可自由编排的：节点能拖、能删、能插、能改顺序，外加一套硬约束校验
 * 兜底（筛选必须在头、审查必须在分发之前…）。实测 22 个场景只落在三种形态上，
 * 自定义 flow 一个都没有——那套自由度是为零个用户服务的。
 *
 * 现在只有两条基线加一个开关。真实的变化维度是节点的**配置**（等级门槛、
 * 去重窗口、工具白名单、SLA），不是节点的顺序，配置那部分原样保留。
 * ============================================================ */
export const PIPELINES = {
  // 研判型：走完整链路，产出工单
  full: ['filter', 'assess', 'review', 'dispatch'],
  // 通道型：命中即按模板触达，不经研判也不建工单（到期提醒、资讯直达）
  channel: ['filter', 'dispatch'],
};

/* 老 squad 里 collect / analyze / advise 是三个节点，后来合并成了 assess。
   这里只用来判断「这个场景要不要研判」，不再做逐节点折叠。 */
const ASSESS_ALIAS = new Set(['assess', 'collect', 'analyze', 'advise']);

/** 场景走哪条基线：squad 里出现过研判（或它的老名字）就是研判型 */
export const shapeOf = (scene) => ((scene.squad || []).some((t) => ASSESS_ALIAS.has(t)) ? 'full' : 'channel');

/**
 * 把场景归一化成节点列表。
 *
 * 不再读 scene.flow —— 流水线不可编排之后那就是死字段，继续读它只会让
 * 「库里存着一个谁也改不动的旧形状」这种问题悄悄留在数据里。
 *
 * 节点配置改挂在 scene.nodeConfig 上，按**节点类型**索引而不是按位置。
 * 形态固定之后每种节点至多一个实例，类型就是唯一键；而位置索引在形态变化时
 * 会静默错位（原来第 2 个节点的配置跑到新的第 2 个节点上），是个隐患。
 */
export function normalizeFlow(scene) {
  const types = [...PIPELINES[shapeOf(scene)]];
  /* 人工确认仍然可配，但它是一个开关，不是一个能拖到任意位置的节点：
     研判之后、审查之前是唯一有意义的位置——早于研判没有东西可确认，
     晚于审查则确认的是已经发出去的东西。 */
  if ((scene.intervention || {}).assess === 'confirm') {
    types.splice(types.indexOf('assess') + 1, 0, 'confirm');
  }
  const stored = scene.nodeConfig || {};
  // nid 必须是确定性的：界面与引擎各自调用一次 normalizeFlow，
  // 若用时间戳生成 id，两边算出的节点 id 对不上，运行时节点就永远不会点亮。
  return types.map((t, i) => {
    const config = { ...(t === 'confirm' ? { role: 'wang' } : {}), ...(stored[t] || {}) };
    return {
      nid: `${t}-${i}`,
      type: t,
      ...(Object.keys(config).length ? { config } : {}),
    };
  });
}

/** 改一项节点配置。写在场景上，按节点类型索引。 */
export function setNodeConfig(scene, type, key, value) {
  const nodeConfig = { ...(scene.nodeConfig || {}) };
  const one = { ...(nodeConfig[type] || {}) };
  // 置回默认值就把这一项删掉，别让 nodeConfig 里堆满与默认值相同的冗余项
  if (value === undefined || value === null || value === (NODE_CONFIG[type] || {})[key]?.def) delete one[key];
  else one[key] = value;
  if (Object.keys(one).length) nodeConfig[type] = one;
  else delete nodeConfig[type];
  scene.nodeConfig = Object.keys(nodeConfig).length ? nodeConfig : undefined;
  return scene;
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
/* desc / params / example 是给模型看的，不是给人看的——工具接口要按人机界面
   的标准下功夫。原来八个工具共用同一个 schema，业务参数一个没有：还款永远
   返回「近 24 期、无时间窗」，舆情永远「近 20 条」。于是工单上会同时出现
   「经营回款占比 0%」（模型证据，近 90 天口径）和「50%」（取数摘要，全期口径），
   同一份还款记录两个数。那不是模型没想到按窗口看，是接口没给它说的机会。

   window_days 用 enum 而不是自由整数，是防呆：模型填不出 87 天这种没人用的
   窗口。描述里直接写明哪个值与特征库口径一致，口径对齐从此是接口自带的，
   不靠谁记得。 */
const WINDOW = (def, note) => ({
  type: 'integer', enum: [30, 90, 180, 365], default: def,
  description: `回溯窗口（天）。${note}`,
});
const LIMIT = (def, max) => ({
  type: 'integer', default: def, maximum: max,
  description: `最多返回多少条，默认 ${def}`,
});

export const TOOLS = {
  customer_profile: {
    name: '客户画像', from: 'CIF 主数据', domain: 'internal',
    desc: '客户主数据一行：名称、类型、行业、内部评级、归属机构与客户经理、注册年份、标签。',
  },
  credit_exposure: {
    name: '授信敞口', from: '信贷系统', domain: 'internal',
    desc: '授信总额、已用信、对外担保、AUM，金额单位万元；附带用信占比。',
  },
  repayment: {
    name: '还款记录', from: '信贷系统', domain: 'internal',
    desc: '按到期日倒序的还款明细。金额单位万元，overdue_days 为逾期天数，'
      + 'source 为还款来源（经营回款 / 股东借款 / 变卖资产 / 其他）——'
      + '来源由经营回款转向其余三类，通常比逾期天数更早反映经营劣变。',
    params: {
      window_days: WINDOW(90, '特征库与模型证据用的是 90 天；要与 reason code 对照就取 90，否则两个数会打架'),
      limit: LIMIT(24, 60),
    },
    example: '{"window_days": 90, "reason": "核实经营回款占比是否如模型证据所述跌至 0%"}',
  },
  collateral: {
    name: '押品信息', from: '押品系统', domain: 'internal',
    desc: '押品估值历史，按估值日倒序。value 为评估价（万元），ltv 为抵押率（百分数，'
      + '超过 100 即资不抵押），status 为权属状态（正常 / 查封）。估值约每 60 天一次，'
      + '要看趋势就把窗口放长。',
    params: {
      window_days: WINDOW(365, '押品估值稀疏，窗口太短会只剩一条看不出趋势'),
      limit: LIMIT(20, 60),
    },
    example: '{"window_days": 365, "reason": "评分卡没有押品入参，需要单独确认抵押率与权属"}',
  },
  graph_query: {
    name: '关系图谱', from: '图库 · Neo4j', domain: 'internal',
    desc: '按担保 / 股权关系做多跳遍历，返回关联主体与路径。',
  },
  news_search: {
    name: '舆情检索', from: '第三方舆情服务商', domain: 'external',
    desc: '舆情原文，按发布时间倒序。sentiment 为情感分（负值为负面），'
      + 'relevance 为相关度。注意：读的是已入湖的舆情表，不会实时调服务商接口。'
      + '特征库里只有聚合值（近 30 天负面条数、最低情感分），标题原文只有这里有。',
    params: {
      window_days: WINDOW(30, '特征库用的是 30 天；要引原文写进工单可以放宽'),
      limit: LIMIT(20, 50),
      negative_only: {
        type: 'boolean', default: false,
        description: '只返回情感分为负的。排查风险时通常置 true，避免正面消息占满条数上限',
      },
    },
    example: '{"window_days": 90, "negative_only": true, "reason": "确认押品查封是否已有公开信息印证"}',
  },
  product_match: {
    name: '产品匹配', from: '产品目录', domain: 'derived',
    desc: '该客户的**可售清单**——这是准入结果不是推荐。'
      + '给出的产品名必须取自这里，越界的会被规则层剔除并留痕。',
  },
  policy_lookup: {
    name: '制度条款', from: '知识库', domain: 'derived',
    desc: '行内制度全文。本场景 Skill 声明适用的条款排在前面，其余一并给出——'
      + '排序而非过滤，适用性由你自己判断。',
  },
};

/* 隐私计算原来在这儿挂着两个工具（他行共债、银税联合评分），研判时现场跑一遍
   DH-PSI + 密文聚合。撤掉了：这两个特征的产物已经固化在特征宽表里（1~5 分箱），
   评分卡也已经拿它打过分，研判时重算一遍换回的是同一个数。而真实环境里联邦
   计算要跟参与方通信、按次计费、受采购协议约束，是全链路最贵的一次调用。
   联邦是一种**数据来源**，不是研判时按需调的能力——它的位置在特征工程阶段。
   协议实现保留在 src/platform/privacy/，归工小数。 */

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
