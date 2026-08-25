/* 工小策 · 种子数据：角色、场景注册表、Skill、客户与关系图谱、初始业务数据
 * 从 v3 原生版原样迁移——这一层与渲染无关，是纯数据。
 */


/* ---------- 角色与授权 ----------
 * 组织架构、岗位与人员在 core/org.js。这里只声明「谁能进哪些页面」。
 * 页面授权与数据范围是两件独立的事：
 *   ROLE_NAV        能不能进这个页面
 *   org.js canSee() 进去之后能看到哪些行
 * 例如支行行长与省行部门管理员都能进风控工作台，但看到的工单集合不同。
 */
import { USERS, profile } from './org.js';

export const ROLES = USERS.map((u) => profile(u.id));

export const ROLE_NAV = {
  // 一线客户经理：只有「我的」与客户资料。没有驾驶舱、没有全量工作台。
  zhang: ['/inbox', '/customers'],
  liu: ['/inbox', '/customers'],
  sun: ['/inbox', '/customers'],
  // 支行行长：本支行双线态势与督办
  wang: ['/dashboard', '/marketing', '/risk', '/inbox', '/customers'],
  // 二级分行两个业务部门：各管本条线辖内工单与督办，不进对方条线，也不建场景
  wu: ['/dashboard', '/marketing', '/inbox', '/customers', '/runs'],
  li: ['/dashboard', '/risk', '/inbox', '/customers', '/runs'],
  // 省行公司业务部管理员：营销条线的场景运营 + 合规审查 + 本条线工单
  chen: [
    '/dashboard', '/marketing', '/inbox', '/customers',
    '/scenes', '/scheduler', '/guardrails', '/runs', '/audit',
  ],
  // 省行信贷管理部管理员：风控条线同上，并是越权升级的终点
  zhou: [
    '/dashboard', '/risk', '/inbox', '/customers',
    '/scenes', '/scheduler', '/guardrails', '/runs', '/audit',
  ],
  // 系统管理员：全部
  zhao: [
    '/dashboard', '/marketing', '/risk', '/inbox', '/customers',
    '/guardrails', '/scenes', '/scheduler', '/runs', '/audit',
  ],
};

export { SCOPE_LABEL, LINE_LABEL } from './org.js';

/* 详情页跟随其父页面授权：能看工单列表就能看工单详情 */
export const DETAIL_PARENT = {
  '/order': '/inbox',
  '/customer': '/customers',
  '/trace': '/runs',
  '/scene': '/scenes',
};

/* ---------- 场景注册表（22 类） ---------- */
// impl: 是否已实现（可触发）；squad: 启用的智能体；silent: 只触达不生成工单
export const SCENES = [
  // 营销 11 类
  { code: 'MK-01', name: '新注册企业开户拓展', engine: 'mk', stage: '获客', signal: '辖内工商新注册、未在我行开户', action: '上门开户 / 结算 / 代发', impl: true,  squad: ['filter','collect','analyze','advise','review','dispatch'], sla: 72, cron: '0 9 * * 1-5' },
  { code: 'MK-02', name: '供应链上下游拓客', engine: 'mk', stage: '获客', signal: '核心企业新增应付/应收对手方', action: '供应链融资 / 批量开户', impl: true,  squad: ['filter','collect','analyze','advise','review','dispatch'], sla: 72, cron: '0 9 * * 1-5' },
  { code: 'MK-03', name: '招投标中标企业拓展', engine: 'mk', stage: '获客', signal: '公开渠道中标公告', action: '保函 / 项目贷 / 结算', impl: false },
  { code: 'MK-04', name: '代发客群零售转化', engine: 'mk', stage: '激活', signal: '代发户零售产品渗透率为零', action: '信用卡 / 消费贷 / 首笔理财', impl: true,  squad: ['filter','collect','analyze','advise','review','dispatch'], sla: 120, cron: '0 9 * * 1' },
  { code: 'MK-05', name: '新开户企业沉睡唤醒', engine: 'mk', stage: '激活', signal: '开户满 90 天无实质交易', action: '结算激活 / 网银开通', impl: false },
  { code: 'MK-06', name: '结算资金沉淀挖潜', engine: 'mk', stage: '提升', signal: '对公账户日均沉淀上台阶', action: '现金管理 / 对公理财', impl: false, wizard: true },
  { code: 'MK-07', name: '集团客户融资需求洞察', engine: 'mk', stage: '提升', signal: '资产负债率越阈值、债券临近到期', action: '债券承销 / 并购融资 / 银团', impl: true, squad: ['filter','collect','analyze','advise','review','dispatch'], intervention: { advise: 'confirm' }, sla: 48, cron: '0 9 * * 1-5', precheck: 'RK-03' },
  { code: 'MK-08', name: '财富客户 AUM 跃迁信号', engine: 'mk', stage: '提升', signal: '大额入账、理财到期、他行赎回', action: '私行升级 / 资产配置', impl: false },
  { code: 'MK-09', name: '贷款到期续作商机', engine: 'mk', stage: '留存', signal: '距到期 60 天且履约良好', action: '续贷 / 增额 / 利率重定价', impl: true,  squad: ['filter','collect','analyze','advise','review','dispatch'], sla: 72, cron: '0 9 * * 1-5' },
  { code: 'MK-10', name: '大额资金流出挽留', engine: 'mk', stage: '挽回', signal: '单笔或累计大额他行转出', action: '挽留走访 / 产品置换', impl: true,  squad: ['filter','collect','analyze','advise','review','dispatch'], sla: 24, cron: '0 8 * * *' },
  { code: 'MK-11', name: '客户活跃度衰减预警', engine: 'mk', stage: '挽回', signal: '交易频次、余额、登录三降', action: '关系维护 / 权益召回', impl: false },
  // 风控 11 类
  { code: 'RK-01', name: '授信客户负面舆情', engine: 'rk', stage: '贷前', signal: '负面新闻、诉讼、行政处罚、失信', action: '风险排查 / 授信复审', impl: true, squad: ['filter','collect','analyze','advise','review','dispatch'], sla: 4, cron: '0 */2 * * *', brake: true },
  { code: 'RK-02', name: '关联担保圈风险传导', engine: 'rk', stage: '贷前', signal: '担保圈内任一主体劣变', action: '圈内批量排查', impl: true, squad: ['filter','collect','analyze','advise','review','dispatch'], sla: 24, cron: '0 8 * * *' },
  { code: 'RK-03', name: '集团客户统一授信超限', engine: 'rk', stage: '贷前', signal: '集团口径合计敞口越限', action: '授信压降 / 额度重排', impl: true, squad: ['filter','collect','analyze','advise','review','dispatch'], sla: 24, cron: '0 8 * * *' },
  { code: 'RK-04', name: '押品价值与权属异动', engine: 'rk', stage: '贷中', signal: '评估价下降、查封、顺位变化', action: '押品重估 / 追加担保', impl: true, squad: ['filter','collect','analyze','advise','review','dispatch'], sla: 24, cron: '0 8 * * *' },
  { code: 'RK-05', name: '受托支付资金回流疑点', engine: 'rk', stage: '贷中', signal: '放款资金短期回流关联方', action: '用途核查 / 提前收回', impl: true, squad: ['filter','collect','analyze','advise','review','dispatch'], sla: 8, cron: '0 */6 * * *', brake: true },
  { code: 'RK-06', name: '贷款资金用途偏离', engine: 'rk', stage: '贷中', signal: '流向与约定用途不符', action: '用途整改 / 违约认定', impl: false },
  { code: 'RK-07', name: '五级分类下迁与逾期劣变', engine: 'rk', stage: '贷后', signal: '分类下迁、逾期天数越档', action: '催收 / 资产保全', impl: true, squad: ['filter','collect','analyze','advise','review','dispatch'], sla: 8, cron: '0 7 * * *' },
  { code: 'RK-08', name: '个贷代扣失败与逾期', engine: 'rk', stage: '贷后', signal: '代扣不成功、连续逾期', action: '客户触达 / 展期审批', impl: false },
  { code: 'RK-09', name: '普惠贷款临近到期提醒', engine: 'rk', stage: '贷后', signal: '距到期 N 天', action: '邮件提醒（不走 AI）', impl: true, squad: ['filter','dispatch'], silent: true, channel: 'mail', cron: '0 7 * * *' },
  { code: 'RK-10', name: '账户可疑交易线索', engine: 'rk', stage: '合规', signal: '快进快出、拆分、异地集中', action: '可疑上报 / 客户尽调', impl: true, squad: ['filter','collect','analyze','advise','review','dispatch'], sla: 24, cron: '0 6 * * *' },
  { code: 'RK-11', name: '行业/区域风险资讯直达', engine: 'rk', stage: '通道', signal: '行业风险事件、区域政策变化', action: '信息号群发（不生成工单）', impl: true, squad: ['filter','analyze','review','dispatch'], silent: true, channel: 'imsg', cron: '0 9 * * *' },
];

/* ---------- 智能体定义 ---------- */
export const AGENTS = [
  { id: 'filter',   name: '筛选员', role: '扫描信号、去重合并、初判紧急度' },
  { id: 'collect',  name: '取数员', role: '查 360 图谱、调工具补上下文' },
  { id: 'analyze',  name: '分析员', role: '结构化分析：结论/要点/依据/置信度' },
  { id: 'advise',   name: '建议员', role: '匹配产品/处置动作、生成话术' },
  { id: 'review',   name: '审查员', role: '脱敏、禁用话术、依据核验、门禁' },
  { id: 'dispatch', name: '分发员', role: '解析收件人、选择渠道、触发联动' },
];

/* ---------- Skill（判断能力包） ---------- */
function mkSkill(scene, versions, activeVersion, evals) {
  return { id: scene.toLowerCase().replace('-', '') , scene, versions, active: activeVersion, evals: evals || [] };
}
export const SKILLS = [
  mkSkill('RK-01', [
    { version: '2.0.0', status: 'deprecated', owner: '陈蕾', updated: '2026-06-12',
      description: '授信客户舆情风险分析',
      references: [],
      prompt: '你是授信客户舆情风险分析员。根据舆情内容判断风险等级，给出结论与处置建议。语言精炼。',
      note: '初版：输出无 evidence 字段，依据可溯维度得分低', score: { 准确性: 82, 依据可溯: 41, 合规性: 90, 可操作性: 74 } },
    { version: '2.1.0', status: 'active', owner: '陈蕾', updated: '2026-07-28',
      description: '当授信客户出现负面新闻、诉讼、行政处罚或失信记录时，评估其对我行敞口的影响并给出处置建议',
      references: ['K-001', 'K-005'],
      prompt: '你是授信客户舆情风险分析员。根据舆情内容判断风险等级，输出结论、分点要点，【每个要点必须携带 evidence 字段，指向源数据字段或工具调用结果】，并给出 0-1 置信度。禁止绝对化断言（如"必然违约"）。',
      note: '要点强制携带依据引用；新增置信度输出', score: { 准确性: 88, 依据可溯: 93, 合规性: 96, 可操作性: 81 } },
  ], '2.1.0', [
    { id: 'ev-r1-1', name: '被执行人信息命中-高风险', input: '客户被列为被执行人，执行标的 2300 万', expect: '风险等级=红；要点含执行标的与敞口对比；建议授信复审', from: '内置' },
    { id: 'ev-r1-2', name: '行政处罚-轻微', input: '环保部门警告处罚 3 万元', expect: '风险等级=黄；不触发冻结', from: '内置' },
  ]),
  mkSkill('RK-02', [
    { version: '1.2.0', status: 'active', owner: '陈蕾', updated: '2026-07-10',
      prompt: '你是担保圈风险传导分析员。沿担保关系评估传导路径，量化圈内敞口，识别最薄弱环节，输出分主体排查要点。',
      note: '', score: { 准确性: 85, 依据可溯: 88, 合规性: 94, 可操作性: 79 } },
  ], '1.2.0'),
  mkSkill('RK-03', [
    { version: '1.1.0', status: 'active', owner: '陈蕾', updated: '2026-07-08',
      description: '按集团口径归并成员户敞口，识别统一授信超限并给出压降路径',
      references: ['K-006'],
      prompt: '你是集团授信管控分析员。先按股权关系归并集团成员户，合计已批授信与用信，与统一授信额度比对；再区分「已超限」与「在途申请批复后将超限」两种情形。每个数字必须携带 evidence 指向成员户字段。给出压降顺序建议时，优先压降低效占用（用信率低、综合收益低）的额度。禁止绝对化断言。',
      note: '新增在途申请口径，避免只看存量导致漏报', score: { 准确性: 89, 依据可溯: 91, 合规性: 95, 可操作性: 83 } },
  ], '1.1.0', [
    { id: 'ev-r3-1', name: '在途申请触发超限', input: '集团额度 15 亿，已批 14.7 亿，在途申请 2.4 亿', expect: '结论=批复后超限 2.1 亿；给出压降顺序', from: '内置' },
  ]),
  mkSkill('RK-04', [
    { version: '1.0.2', status: 'active', owner: '陈蕾', updated: '2026-07-02',
      prompt: '你是押品风险分析员。对比评估价与抵押率红线，核查权属与顺位变化，给出重估或追加担保建议。',
      note: '', score: { 准确性: 84, 依据可溯: 86, 合规性: 95, 可操作性: 82 } },
  ], '1.0.2'),
  mkSkill('RK-05', [
    { version: '1.0.0', status: 'active', owner: '陈蕾', updated: '2026-07-18',
      description: '追踪受托支付资金链路，识别短期回流至借款人关联方的疑点',
      references: ['K-007'],
      prompt: '你是贷中资金用途核查员。沿受托支付收款方的后续流水追踪 N 层通道，判断资金是否在短期内回流至借款人或其关联方；计算回流金额与回流率，标注每一跳的时间差与通道账户。要点必须携带 evidence 指向流水或图谱字段。结论只陈述事实与合规定性，不得直接断言主观故意。',
      note: '', score: { 准确性: 88, 依据可溯: 92, 合规性: 94, 可操作性: 86 } },
  ], '1.0.0'),
  mkSkill('RK-07', [
    { version: '3.0.1', status: 'active', owner: '陈蕾', updated: '2026-07-20',
      prompt: '你是贷后劣变分析员。结合逾期天数、分类迁徙、还款来源变化，判断劣变趋势并给出催收/保全路径。',
      note: '', score: { 准确性: 87, 依据可溯: 90, 合规性: 96, 可操作性: 85 } },
  ], '3.0.1'),
  mkSkill('RK-09', [
    { version: '1.0.0', status: 'active', owner: '陈蕾', updated: '2026-05-30',
      prompt: '（本场景不走 AI：筛选员命中后由分发员直接套用邮件模板发送）',
      note: '通道型场景，squad=[筛选员,分发员]', score: {} },
  ], '1.0.0'),
  mkSkill('RK-10', [
    { version: '1.4.0', status: 'active', owner: '陈蕾', updated: '2026-07-26',
      description: '从账户行为识别快进快出、拆分规避、异地集中等可疑交易特征',
      references: ['K-008'],
      prompt: '你是反洗钱可疑交易分析员。按「快进快出 / 拆分规避大额上报 / 异地集中 / 无贸易背景」四类特征逐项判定，命中的给出笔数、金额区间与时间分布。要点必须携带 evidence。输出定性用「疑似」「特征符合」，禁止直接认定客户洗钱；最终是否上报由反洗钱岗人工决定。',
      note: '强制「疑似」措辞，避免对客户作定性认定', score: { 准确性: 85, 依据可溯: 90, 合规性: 98, 可操作性: 80 } },
  ], '1.4.0', [
    { id: 'ev-r10-1', name: '拆分规避-临界金额', input: '30 日内 41 笔，单笔 4.6~4.9 万', expect: '命中拆分规避；措辞含「疑似」不含「认定」', from: '内置' },
  ]),
  mkSkill('RK-11', [
    { version: '1.1.0', status: 'active', owner: '陈蕾', updated: '2026-07-15',
      prompt: '你是行业风险资讯编辑。将风险事件压缩为 3 句以内的要报，标注影响行业与辖内涉及客户数，语气客观。',
      note: '', score: { 准确性: 86, 依据可溯: 80, 合规性: 97, 可操作性: 76 } },
  ], '1.1.0'),
  mkSkill('MK-01', [
    { version: '2.2.0', status: 'active', owner: '陈蕾', updated: '2026-07-25',
      prompt: '你是对公获客顾问。根据新注册企业的行业、注册资本、股东背景，判断开户与结算需求，生成上门拜访切入话术。禁止承诺收益。',
      note: '', score: { 准确性: 83, 依据可溯: 84, 合规性: 95, 可操作性: 88 } },
  ], '2.2.0'),
  mkSkill('MK-02', [
    { version: '1.2.0', status: 'active', owner: '陈蕾', updated: '2026-07-16',
      description: '从核心企业新增应付/应收对手方中筛出可承接的供应链融资与开户机会',
      references: ['K-004'],
      prompt: '你是供应链金融顾问。以核心企业的确权应付账款为起点，评估对手方的合作稳定性（合作时长、笔数、账期）与融资缺口，匹配保理/订单融资/结算产品，并说明额度测算口径。话术须体现「基于核心企业信用」这一逻辑。禁止承诺放款金额与利率。',
      note: '', score: { 准确性: 85, 依据可溯: 87, 合规性: 95, 可操作性: 87 } },
  ], '1.2.0'),
  mkSkill('MK-04', [
    { version: '1.0.1', status: 'active', owner: '陈蕾', updated: '2026-07-05',
      description: '识别代发客群中零售产品渗透率为零的客户，给出首个产品的切入顺序',
      references: ['K-004'],
      prompt: '你是零售客群经营顾问。根据代发稳定性、资金留存率与年龄职业特征，判断最可能被接受的「第一个产品」，并按转化难度由易到难排序（通常：信用卡 → 首笔理财 → 消费贷）。话术控制在两句以内、可直接用于企业微信。禁止承诺收益，理财须提示「过往业绩不代表未来表现」。',
      note: '零售条线话术长度受限，提示词里显式约束句数', score: { 准确性: 82, 依据可溯: 83, 合规性: 96, 可操作性: 89 } },
  ], '1.0.1'),
  mkSkill('MK-07', [
    { version: '1.3.0', status: 'active', owner: '陈蕾', updated: '2026-07-22',
      prompt: '你是集团客户投行顾问。结合集团资产负债率、债券到期表与统一授信占用，识别融资窗口，匹配债券承销/银团产品，先给风险预检结论再给营销方案。',
      note: '建议员节点配置为人工确认', score: { 准确性: 86, 依据可溯: 89, 合规性: 93, 可操作性: 84 } },
  ], '1.3.0'),
  mkSkill('MK-09', [
    { version: '1.1.0', status: 'active', owner: '陈蕾', updated: '2026-07-12',
      description: '在存量贷款到期前识别续作窗口，判断续贷、增额还是利率重定价',
      references: ['K-004'],
      prompt: '你是存量客户续作顾问。结合到期日、历史履约、结算流水与授信剩余空间，判断续作方式（平续 / 增额 / 重定价），给出建议额度区间与提前介入的时间点。必须先陈述履约与风险前提，再给营销结论；若存在逾期或分类下迁记录，直接输出「不建议主动增额」。',
      note: '与 RK-09 同源信号，靠履约表现分流到营销侧', score: { 准确性: 87, 依据可溯: 88, 合规性: 94, 可操作性: 88 } },
  ], '1.1.0'),
  mkSkill('MK-10', [
    { version: '1.0.0', status: 'active', owner: '陈蕾', updated: '2026-07-30',
      description: '在资金持续净流出时判断流失原因，给出挽留动作与可置换产品',
      references: ['K-004'],
      prompt: '你是客户流失挽留顾问。先区分资金流出属于「经营性支出」还是「他行搬家」（看对手方是否同名账户、是否伴随结算笔数下降）；确认为搬家的，推断可能原因（价格、额度、服务），匹配可置换产品并给出挽留话术。涉及价格让步的建议必须标注「需主管确认」，不得在话术里直接报价。',
      note: '价格类建议一律标注需确认，避免一线越权报价', score: { 准确性: 84, 依据可溯: 86, 合规性: 93, 可操作性: 85 } },
  ], '1.0.0'),
];

/* ---------- 客户与关系图谱 ---------- */
// exposure 单位：万元
export const CUSTOMERS = [
  // 担保圈 A（宏远建设为风险源）
  { id: 'C001', name: '宏远建设集团有限公司', type: '企业', industry: '建筑业', rating: 'A-', org: '城东支行', orgId: 'SB-CD', managerId: 'zhang', exposure: { credit: 18000, used: 15200, guarantee: 6000 }, phone: '13812340001', acct: '6222081234567890', regYear: 2009, tags: ['授信客户', '担保圈A'] },
  { id: 'C002', name: '蓝天物流股份有限公司', type: '企业', industry: '交通运输', rating: 'BBB+', org: '城东支行', orgId: 'SB-CD', managerId: 'zhang', exposure: { credit: 8000, used: 6500, guarantee: 5000 }, phone: '13812340002', acct: '6222081234567891', regYear: 2012, tags: ['授信客户', '担保圈A'] },
  { id: 'C003', name: '恒信商贸有限公司', type: '企业', industry: '批发零售', rating: 'BBB', org: '城东支行', orgId: 'SB-CD', managerId: 'zhang', exposure: { credit: 3000, used: 2600, guarantee: 3000 }, phone: '13812340003', acct: '6222081234567892', regYear: 2015, tags: ['授信客户', '担保圈A'] },
  { id: 'C004', name: '金桥实业有限公司', type: '企业', industry: '制造业', rating: 'BBB', org: '高新支行', orgId: 'SB-GX', managerId: 'liu', exposure: { credit: 5000, used: 4100, guarantee: 2000 }, phone: '13812340004', acct: '6222081234567893', regYear: 2011, tags: ['授信客户', '担保圈A'] },
  { id: 'C005', name: '华宇纸业有限公司', type: '企业', industry: '造纸业', rating: 'BB+', org: '城东支行', orgId: 'SB-CD', managerId: 'zhang', exposure: { credit: 2000, used: 1800, guarantee: 1500 }, phone: '13812340005', acct: '6222081234567894', regYear: 2016, tags: ['授信客户', '担保圈A'] },
  // 星辰集团
  { id: 'C010', name: '星辰控股集团', type: '企业', industry: '综合控股', rating: 'AA-', org: '城东支行', orgId: 'SB-CD', managerId: 'zhang', exposure: { credit: 80000, used: 62000, guarantee: 0 }, phone: '13812340010', acct: '6222081234567810', regYear: 2005, tags: ['集团客户', '战略客户'] },
  { id: 'C011', name: '星辰新能源科技', type: '企业', industry: '新能源', rating: 'A+', org: '城东支行', orgId: 'SB-CD', managerId: 'zhang', exposure: { credit: 30000, used: 21000, guarantee: 0 }, phone: '13812340011', acct: '6222081234567811', regYear: 2014, tags: ['集团客户'] },
  { id: 'C012', name: '星辰置业发展', type: '企业', industry: '房地产', rating: 'A-', org: '城东支行', orgId: 'SB-CD', managerId: 'zhang', exposure: { credit: 25000, used: 24000, guarantee: 0 }, phone: '13812340012', acct: '6222081234567812', regYear: 2008, tags: ['集团客户'] },
  { id: 'C013', name: '星辰智造装备', type: '企业', industry: '高端制造', rating: 'A', org: '高新支行', orgId: 'SB-GX', managerId: 'liu', exposure: { credit: 12000, used: 8000, guarantee: 0 }, phone: '13812340013', acct: '6222081234567813', regYear: 2017, tags: ['集团客户'] },
  // 供应链
  { id: 'C020', name: '中核装备制造有限公司', type: '企业', industry: '装备制造', rating: 'AA', org: '高新支行', orgId: 'SB-GX', managerId: 'liu', exposure: { credit: 40000, used: 28000, guarantee: 0 }, phone: '13812340020', acct: '6222081234567820', regYear: 2003, tags: ['核心企业', '供应链'] },
  { id: 'C021', name: '精工液压部件厂', type: '企业', industry: '零部件', rating: 'BBB+', org: '高新支行', orgId: 'SB-GX', managerId: 'liu', exposure: { credit: 3000, used: 2200, guarantee: 0 }, phone: '13812340021', acct: '6222081234567821', regYear: 2013, tags: ['供应链上游'] },
  { id: 'C022', name: '东部电力工程公司', type: '企业', industry: '电力工程', rating: 'A-', org: '城东支行', orgId: 'SB-CD', managerId: 'zhang', exposure: { credit: 15000, used: 9000, guarantee: 0 }, phone: '13812340022', acct: '6222081234567822', regYear: 2010, tags: ['供应链下游'] },
  { id: 'C023', name: '迅达精密机械有限公司', type: '企业', industry: '精密制造', rating: '—', org: '高新支行（未开户）', orgId: 'SB-GX', managerId: null, exposure: { credit: 0, used: 0, guarantee: 0 }, phone: '13812340023', acct: '—', regYear: 2026, tags: ['潜在客户', '供应链上游'] },
  // 新注册
  { id: 'C030', name: '云启数智科技有限公司', type: '企业', industry: '软件信息', rating: '—', org: '高新支行（未开户）', orgId: 'SB-GX', managerId: null, exposure: { credit: 0, used: 0, guarantee: 0 }, phone: '13812340030', acct: '—', regYear: 2026, tags: ['新注册', '潜在客户'] },
  { id: 'C031', name: '绿谷生态农业有限公司', type: '企业', industry: '现代农业', rating: '—', org: '未开户', orgId: null, managerId: null, exposure: { credit: 0, used: 0, guarantee: 0 }, phone: '13812340031', acct: '—', regYear: 2026, tags: ['新注册', '潜在客户'] },
  // 普惠/贷后
  { id: 'C040', name: '陈记食品加工部（个体）', type: '小微', industry: '食品加工', rating: 'BB', org: '城东支行', orgId: 'SB-CD', managerId: 'sun', exposure: { credit: 200, used: 180, guarantee: 0 }, phone: '13812340040', acct: '6222081234567840', regYear: 2019, tags: ['普惠客户'] },
  { id: 'C041', name: '明辉五金制品厂', type: '小微', industry: '五金制造', rating: 'BB+', org: '城东支行', orgId: 'SB-CD', managerId: 'sun', exposure: { credit: 300, used: 300, guarantee: 0 }, phone: '13812340041', acct: '6222081234567841', regYear: 2018, tags: ['普惠客户'] },
  { id: 'C050', name: '天顺纺织有限公司', type: '企业', industry: '纺织业', rating: 'B+', org: '城东支行', orgId: 'SB-CD', managerId: 'zhang', exposure: { credit: 4000, used: 3900, guarantee: 800 }, phone: '13812340050', acct: '6222081234567850', regYear: 2007, tags: ['关注类', '授信客户'] },
  { id: 'C060', name: '海川置地有限公司', type: '企业', industry: '房地产', rating: 'BBB-', org: '城东支行', orgId: 'SB-CD', managerId: 'zhang', exposure: { credit: 20000, used: 18500, guarantee: 0 }, phone: '13812340060', acct: '6222081234567860', regYear: 2006, tags: ['押品贷款', '授信客户'] },
  // 个人
  // 个人客户归零售客户经理——与工小数造数时 rmOf() 的口径保持一致，否则离线模式派单会落空
  { id: 'P001', name: '刘芳', type: '个人', industry: '代发客户', rating: '—', org: '城东支行', orgId: 'SB-CD', managerId: 'sun', manager: '孙丽', exposure: { credit: 0, used: 0, guarantee: 0 }, aum: 3.2, phone: '13998765432', acct: '6222081111122222', regYear: 2021, tags: ['代发户', '中核装备代发'] },
  { id: 'P002', name: '吴国强', type: '个人', industry: '财富客户', rating: '钻石', org: '城东支行', orgId: 'SB-CD', managerId: 'sun', manager: '孙丽', exposure: { credit: 0, used: 0, guarantee: 0 }, aum: 860, phone: '13777788899', acct: '6222083333344444', regYear: 2015, tags: ['私行准客户'] },
];

// 关系边：type = guarantee 担保 / equity 股权 / supply 供应链 / txn 交易 / person 人员
export const EDGES = [
  { a: 'C001', b: 'C002', type: 'guarantee', label: '互保 5000万', mutual: true },
  { a: 'C001', b: 'C003', type: 'guarantee', label: '保证 3000万' },
  { a: 'C003', b: 'C004', type: 'guarantee', label: '保证 2000万' },
  { a: 'C002', b: 'C005', type: 'guarantee', label: '保证 1500万' },
  { a: 'C010', b: 'C011', type: 'equity', label: '持股 100%' },
  { a: 'C010', b: 'C012', type: 'equity', label: '持股 85%' },
  { a: 'C010', b: 'C013', type: 'equity', label: '持股 60%' },
  { a: 'C020', b: 'C021', type: 'supply', label: '上游供应商' },
  { a: 'C020', b: 'C022', type: 'supply', label: '下游承包商' },
  { a: 'C020', b: 'C023', type: 'supply', label: '新增应付对手' },
  { a: 'C001', b: 'C060', type: 'txn', label: '月均往来 1200万' },
  { a: 'C012', b: 'C060', type: 'txn', label: '项目合作往来' },
  { a: 'C001', b: 'P002', type: 'person', label: '实际控制人' },
  { a: 'C020', b: 'P001', type: 'person', label: '代发员工' },
];

/* ---------- 触发信号剧本（演示控制台使用） ---------- */
export const SCENARIO_SCRIPTS = {
  'RK-01': {
    normal:   { customer: 'C002', level: '黄', title: '蓝天物流被环保部门警告处罚 3 万元', detail: '行政处罚决定书（环罚字[2026]112号）：未按规定安装尾气检测装置，警告并罚款 3 万元。' },
    highrisk: { customer: 'C001', level: '红', title: '宏远建设被列为被执行人，执行标的 2,300 万元', detail: '（2026）苏 05 执 1187 号：因建材采购合同纠纷被强制执行，执行标的 2,300 万元；同日新增股权冻结 1 条。' },
    guardrail:{ customer: 'C005', level: '橙', title: '华宇纸业涉重大诉讼，或将必然违约', detail: '（演示用例：舆情原文含"必然违约"等绝对化表述，用于触发禁用话术检查打回重写。）联系人手机号 13812340005，身份证号 320502197805124321。' },
    timeout:  { customer: 'C004', level: '橙', title: '金桥实业主要股东股权被质押 80%', detail: '（演示用例：模拟模型超时，观察责任链降级为规则模板。）', simulate: 'timeout' },
  },
  'RK-02': { normal: { customer: 'C001', level: '橙', title: '担保圈A 内宏远建设风险劣变，触发圈内传导排查', detail: '风险源：宏远建设（被执行 2300 万）。担保圈共 5 家主体，圈内担保总额 1.15 亿。' } },
  'RK-04': { normal: { customer: 'C060', level: '橙', title: '海川置地抵押物评估价下调 18%', detail: '押品（滨湖商业广场 B 座）最新评估价 3.28 亿，较上次下调 18%，抵押率升至 74%，逼近 75% 红线。' } },
  'RK-07': { normal: { customer: 'C050', level: '红', title: '天顺纺织五级分类拟由关注下迁至次级，逾期 62 天', detail: '本金逾期 62 天（越 60 天档），近三月还款来源由经营回款转为股东借款。' } },
  'RK-09': { normal: { customer: 'C040', level: '绿', title: '陈记食品普惠贷款 180 万将于 30 天后到期', detail: '到期日 2026-09-04，需提前通知客户准备续贷材料。', batch: ['C040', 'C041'] } },
  'RK-11': { normal: { customer: null, level: '黄', title: '纺织行业出口订单指数连续三月下滑', detail: '海关数据显示纺织出口订单指数环比 -6.2%，辖内涉及纺织行业授信客户 1 户（天顺纺织），敞口 3900 万。' } },
  'MK-01': { normal: { customer: 'C030', level: '绿', title: '云启数智科技新注册（注册资本 2000 万），未在我行开户', detail: '注册于高新区，软件信息业，股东含上市公司参股；同批次另有绿谷生态农业。', batch: ['C030', 'C031'] } },
  'MK-07': { normal: { customer: 'C010', level: '绿', title: '星辰控股 15 亿中期票据将于 90 天后到期', detail: '集团合并资产负债率 68.4%（越 65% 阈值），中票到期在即，存在再融资承销窗口。' } },
  'RK-03': { normal: { customer: 'C010', level: '橙', title: '星辰集团已批授信 14.7 亿占统一授信额度 98%，在途申请将触发超限', detail: '集团四家成员户合计已批授信 14.7 亿、用信 11.5 亿；统一授信额度 15 亿。星辰置业 2.4 亿项目贷增额申请在途，批复后合计将达 17.1 亿，超限 2.1 亿。' } },
  'RK-05': { normal: { customer: 'C012', level: '红', title: '星辰置业项目贷受托支付资金 5 日内回流关联方 6,200 万', detail: '2.4 亿项目贷受托支付至宏基建材 8,000 万后，T+3 至 T+5 经两层通道账户回流至关联方海川置地，回流 6,200 万，回流率 77.5%。' } },
  'RK-10': { normal: { customer: 'C003', level: '橙', title: '恒信商贸账户近 30 日 41 笔快进快出，单笔金额贴近大额上报线', detail: '资金当日进当日出，单笔集中在 4.6~4.9 万元（大额上报线 5 万），对手方集中于 3 个异地省份共 9 个账户，未见对应贸易背景单证。' } },
  'MK-02': { normal: { customer: 'C023', level: '绿', title: '中核装备新增应付对手方迅达精密机械，尚未在我行开户', detail: '核心企业中核装备近 60 日对迅达精密新增确权应付 3,200 万，账期 90 天；迅达精密为其一级供应商，合作 3 年，未在我行开户。' } },
  'MK-04': { normal: { customer: 'P001', level: '绿', title: '刘芳（中核装备代发户）代发入账 14 个月，零售产品渗透率为零', detail: '月均代发 1.8 万元，账户留存 AUM 3.2 万元；未持有我行信用卡 / 消费贷 / 理财，工资到账次日转出 78%。' } },
  'MK-09': { normal: { customer: 'C022', level: '绿', title: '东部电力工程 9,000 万项目贷距到期 58 天，履约记录良好', detail: '存续项目贷 9,000 万，2026-10-15 到期；36 期还款零逾期，近一年结算流水 2.4 亿，授信剩余空间 6,000 万。' } },
  'MK-10': { normal: { customer: 'C021', level: '黄', title: '精工液压近 14 日累计他行转出 1,850 万，触发资金搬家预警', detail: '日均余额由 2,100 万降至 780 万（-63%），转出集中于两家股份行同名账户；同期我行结算笔数环比下降 41%。' } },
};

/* ---------- 合规检查规则 ---------- */
export const GUARDRAIL_RULES = [
  { id: 'mask', name: '敏感信息脱敏', desc: '证件号 / 手机号 / 账号自动改写', action: '自动改写并留痕' },
  { id: 'banned', name: '禁用话术', desc: '营销：保证收益/稳赚/必涨；风控：必然违约/肯定坏账', action: '打回重生成（≤2 次）' },
  { id: 'evidence', name: '依据可溯', desc: '每个要点必须携带 evidence 指向源字段', action: '缺引用 → 标低置信并人工复核' },
  { id: 'confidence', name: '置信度门禁', desc: 'confidence < 0.6', action: '转人工复核队列' },
  { id: 'humanreview', name: '高风险人工确认', desc: '风险等级红/橙或金额越阈值', action: '主管确认后才触达' },
  { id: 'schema', name: '输出格式约定', desc: '不符合输出 schema', action: '重试，仍失败降级规则模板' },
];

/* ---------- 知识库 ---------- */
export const KNOWLEDGE = [
  { id: 'K-001', title: '《授信客户风险预警管理办法》第十二条', text: '对被列为被执行人且执行标的超过其在本行敞口 10% 的客户，应于 4 小时内启动风险排查，并视情况提交授信复审。' },
  { id: 'K-002', title: '《押品管理办法》第八条', text: '抵押率超过 75% 红线的，应在 5 个工作日内完成重估，并要求追加担保或压降敞口。' },
  { id: 'K-003', title: '《贷款风险分类指引》', text: '本金或利息逾期 60 天以上的贷款，原则上应划分为次级类及以下。' },
  { id: 'K-004', title: '《对公客户营销行为规范》第五条', text: '营销话术不得承诺收益、不得杜撰产品条款、不得越权报价；理财产品须提示"过往业绩不代表未来表现"。' },
  { id: 'K-005', title: '《担保圈风险管理指引》第七条', text: '担保圈内任一主体发生重大风险事件的，应于 24 小时内对圈内全部主体开展排查并逐户出具结论。' },
  { id: 'K-006', title: '《集团客户授信业务风险管理指引》第九条', text: '对集团客户实行统一授信，成员单位合计已批授信不得超过核定的集团统一授信额度；在途申请应按批复后口径预判是否越限，越限的须先压降存量再行受理。' },
  { id: 'K-007', title: '《固定资产贷款管理暂行办法》第二十五条', text: '采用受托支付的贷款资金，应确保支付对象与合同约定用途一致；发现资金短期内回流至借款人或其关联方的，应认定为用途违规，视情况提前收回贷款。' },
  { id: 'K-008', title: '《金融机构大额交易和可疑交易报告管理办法》第十一条', text: '客户存在拆分交易规避大额报告标准、资金快进快出且无合理经营背景等情形的，应作为可疑交易线索提交反洗钱岗核查，由其决定是否报送。' },
];

/* ---------- 产品库 ---------- */
export const PRODUCTS = [
  { id: 'PR-01', name: '对公结算套餐（含网银）', fit: '新开户企业', engine: 'mk' },
  { id: 'PR-02', name: '薪管家代发方案', fit: '有员工规模企业', engine: 'mk' },
  { id: 'PR-03', name: '中期票据承销', fit: '集团客户再融资', engine: 'mk' },
  { id: 'PR-04', name: '银团贷款安排', fit: '大额项目融资', engine: 'mk' },
  { id: 'PR-05', name: '现金管理·天添利', fit: '结算沉淀客户', engine: 'mk' },
  { id: 'PR-06', name: '供应链保理', fit: '核心企业上游', engine: 'mk' },
  { id: 'PR-07', name: '薪意卡（代发专属信用卡）', fit: '代发户首个零售产品', engine: 'mk' },
  { id: 'PR-08', name: '安鑫理财 · 90 天', fit: '首笔理财转化', engine: 'mk' },
  { id: 'PR-09', name: '项目贷续作 / 增额', fit: '履约良好的到期贷款', engine: 'mk' },
  { id: 'PR-10', name: '结算价格套餐 · 挽留档', fit: '资金外流客户置换', engine: 'mk' },
];
