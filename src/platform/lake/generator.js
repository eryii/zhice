/* 工小数 · 数据湖造数
 *
 * 模拟行内数仓：批量生成客户主数据、关系图谱与信号事实表。
 * 生成是**确定性**的（固定种子的 LCG），所以同样的参数每次跑出同一批数据——
 * 演示可复现，讲到"宏远建设"时它每次都在同一个担保圈里。
 *
 * 剧本里要用到的几家关键客户（宏远建设、星辰控股、天顺纺织…）被固定写在
 * ANCHORS 里并优先落库，其余按分布随机生成，两者共用一张关系图。
 */
import { ORGS as ORG_TABLE, USERS as USER_TABLE } from '../../core/org.js';


/* ---------- 确定性随机 ---------- */
function rng(seed = 20260806) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/* ---------- 词库 ---------- */
const REGION = ['宏远', '蓝天', '恒信', '金桥', '华宇', '星辰', '中核', '精工', '东部', '迅达',
  '云启', '绿谷', '天顺', '海川', '瑞丰', '嘉合', '通达', '鼎盛', '汇金', '瑞通',
  '长风', '新元', '瀚海', '锦程', '同辉', '智远', '联创', '博通', '万象', '恒泰',
  '安泰', '兴业', '润泽', '广厦', '德胜', '铭远', '晟坤', '昊天', '磐石', '启航'];
const SUFFIX = ['集团有限公司', '股份有限公司', '有限公司', '实业有限公司', '科技有限公司',
  '工程有限公司', '贸易有限公司', '制造有限公司'];
const INDUSTRY = [
  { name: '建筑业', stage: 'rk', weight: 3 },
  { name: '交通运输', stage: 'rk', weight: 2 },
  { name: '批发零售', stage: 'mk', weight: 3 },
  { name: '制造业', stage: 'mk', weight: 4 },
  { name: '软件信息', stage: 'mk', weight: 3 },
  { name: '新能源', stage: 'mk', weight: 2 },
  { name: '房地产', stage: 'rk', weight: 2 },
  { name: '纺织业', stage: 'rk', weight: 1 },
  { name: '装备制造', stage: 'mk', weight: 2 },
  { name: '现代农业', stage: 'mk', weight: 1 },
  { name: '医药健康', stage: 'mk', weight: 2 },
  { name: '电力工程', stage: 'mk', weight: 1 },
];
/* 机构与客户经理直接取自组织表——曾经这里写死过一份 6 个支行的清单，
   组织树收敛成 2 个支行后没同步，导致造出来的 2000 客户机构全部无效，
   数据范围过滤把它们一条不剩地滤掉。凡是两处各写一份的东西迟早会漂移。 */
const BRANCHES = ORG_TABLE.filter((o) => o.level === 3);
/* 锚点客户是早于机构树收敛写的，旧机构名在这里归并到现有支行 */
const ANCHOR_ORG = { 营业部: '城东支行', 城西支行: '城东支行', 开发区支行: '高新支行', 滨湖支行: '高新支行' };
const ORGS = BRANCHES.map((o) => o.name);
/** 该支行的客户经理：对公 / 零售各取一个 */
const rmOf = (orgName, custType) => {
  const org = BRANCHES.find((o) => o.name === orgName);
  if (!org) return null;
  const want = ['个人', '小微'].includes(custType) ? 'rmRetail' : 'rmCorp';
  const u = USER_TABLE.find((x) => x.org === org.id && x.position === want);
  return u || null;
};

const RATINGS = ['AA', 'AA-', 'A+', 'A', 'A-', 'BBB+', 'BBB', 'BBB-', 'BB+', 'BB', 'B+'];

/* 剧本锚点客户：ID 与现有演示脚本一致，保证「宏远建设」永远是那家 */
const ANCHORS = [
  { id: 'C001', name: '宏远建设集团有限公司', industry: '建筑业', rating: 'A-', org: '城东支行', manager: '张明', credit: 18000, used: 15200, guarantee: 6000, regYear: 2009, tags: ['授信客户', '担保圈A'] },
  { id: 'C002', name: '蓝天物流股份有限公司', industry: '交通运输', rating: 'BBB+', org: '城东支行', manager: '张明', credit: 8000, used: 6500, guarantee: 5000, regYear: 2012, tags: ['授信客户', '担保圈A'] },
  { id: 'C003', name: '恒信商贸有限公司', industry: '批发零售', rating: 'BBB', org: '城东支行', manager: '刘伟', credit: 3000, used: 2600, guarantee: 3000, regYear: 2015, tags: ['授信客户', '担保圈A'] },
  { id: 'C004', name: '金桥实业有限公司', industry: '制造业', rating: 'BBB', org: '高新支行', manager: '刘伟', credit: 5000, used: 4100, guarantee: 2000, regYear: 2011, tags: ['授信客户', '担保圈A'] },
  { id: 'C005', name: '华宇纸业有限公司', industry: '制造业', rating: 'BB+', org: '城东支行', manager: '张明', credit: 2000, used: 1800, guarantee: 1500, regYear: 2016, tags: ['授信客户', '担保圈A'] },
  { id: 'C010', name: '星辰控股集团', industry: '综合控股', rating: 'AA-', org: '营业部', manager: '张明', credit: 80000, used: 62000, guarantee: 0, regYear: 2005, tags: ['集团客户', '战略客户'] },
  { id: 'C011', name: '星辰新能源科技', industry: '新能源', rating: 'A+', org: '营业部', manager: '张明', credit: 30000, used: 21000, guarantee: 0, regYear: 2014, tags: ['集团客户'] },
  { id: 'C012', name: '星辰置业发展', industry: '房地产', rating: 'A-', org: '营业部', manager: '刘伟', credit: 25000, used: 24000, guarantee: 0, regYear: 2008, tags: ['集团客户'] },
  { id: 'C013', name: '星辰智造装备', industry: '装备制造', rating: 'A', org: '高新支行', manager: '张明', credit: 12000, used: 8000, guarantee: 0, regYear: 2017, tags: ['集团客户'] },
  { id: 'C020', name: '中核装备制造有限公司', industry: '装备制造', rating: 'AA', org: '高新支行', manager: '张明', credit: 40000, used: 28000, guarantee: 0, regYear: 2003, tags: ['核心企业', '供应链'] },
  { id: 'C021', name: '精工液压部件厂', industry: '制造业', rating: 'BBB+', org: '高新支行', manager: '刘伟', credit: 3000, used: 2200, guarantee: 0, regYear: 2013, tags: ['供应链上游'] },
  { id: 'C022', name: '东部电力工程公司', industry: '电力工程', rating: 'A-', org: '城东支行', manager: '张明', credit: 15000, used: 9000, guarantee: 0, regYear: 2010, tags: ['供应链下游'] },
  { id: 'C023', name: '迅达精密机械有限公司', industry: '制造业', rating: '—', org: '未开户', manager: '—', credit: 0, used: 0, guarantee: 0, regYear: 2026, tags: ['潜在客户', '供应链上游'] },
  { id: 'C030', name: '云启数智科技有限公司', industry: '软件信息', rating: '—', org: '未开户', manager: '—', credit: 0, used: 0, guarantee: 0, regYear: 2026, tags: ['新注册', '潜在客户'] },
  { id: 'C031', name: '绿谷生态农业有限公司', industry: '现代农业', rating: '—', org: '未开户', manager: '—', credit: 0, used: 0, guarantee: 0, regYear: 2026, tags: ['新注册', '潜在客户'] },
  { id: 'C040', name: '陈记食品加工部（个体）', type: '小微', industry: '食品加工', rating: 'BB', org: '城西支行', manager: '孙丽', credit: 200, used: 180, guarantee: 0, regYear: 2019, tags: ['普惠客户'] },
  { id: 'C041', name: '明辉五金制品厂', type: '小微', industry: '制造业', rating: 'BB+', org: '城西支行', manager: '孙丽', credit: 300, used: 300, guarantee: 0, regYear: 2018, tags: ['普惠客户'] },
  { id: 'C050', name: '天顺纺织有限公司', industry: '纺织业', rating: 'B+', org: '城西支行', manager: '孙丽', credit: 4000, used: 3900, guarantee: 800, regYear: 2007, tags: ['关注类', '授信客户'] },
  { id: 'C060', name: '海川置地有限公司', industry: '房地产', rating: 'BBB-', org: '营业部', manager: '刘伟', credit: 20000, used: 18500, guarantee: 0, regYear: 2006, tags: ['押品贷款', '授信客户'] },
  { id: 'P001', name: '刘芳', type: '个人', industry: '代发客户', rating: '—', org: '城东支行', manager: '孙丽', credit: 0, used: 0, guarantee: 0, aum: 3.2, regYear: 2021, tags: ['代发户'] },
  { id: 'P002', name: '吴国强', type: '个人', industry: '财富客户', rating: '钻石', org: '营业部', manager: '张明', credit: 0, used: 0, guarantee: 0, aum: 860, regYear: 2015, tags: ['私行准客户'] },
];

const ANCHOR_RELATIONS = [
  { a: 'C001', b: 'C002', type: 'guarantee', label: '互保 5000万', mutual: true, amount: 5000 },
  { a: 'C001', b: 'C003', type: 'guarantee', label: '保证 3000万', amount: 3000 },
  { a: 'C003', b: 'C004', type: 'guarantee', label: '保证 2000万', amount: 2000 },
  { a: 'C002', b: 'C005', type: 'guarantee', label: '保证 1500万', amount: 1500 },
  { a: 'C010', b: 'C011', type: 'equity', label: '持股 100%' },
  { a: 'C010', b: 'C012', type: 'equity', label: '持股 85%' },
  { a: 'C010', b: 'C013', type: 'equity', label: '持股 60%' },
  { a: 'C020', b: 'C021', type: 'supply', label: '上游供应商' },
  { a: 'C020', b: 'C022', type: 'supply', label: '下游承包商' },
  { a: 'C020', b: 'C023', type: 'supply', label: '新增应付对手' },
  { a: 'C001', b: 'C060', type: 'txn', label: '月均往来 1200万', amount: 1200 },
  { a: 'C012', b: 'C060', type: 'txn', label: '项目合作往来' },
  { a: 'C001', b: 'P002', type: 'person', label: '实际控制人' },
  { a: 'C020', b: 'P001', type: 'person', label: '代发员工' },
];

/* 剧本信号：这几条必须存在，否则演示主线跑不通 */
const ANCHOR_SIGNALS = [
  { source: 'gov', scene: 'RK-01', customer: 'C001', level: '红', title: '宏远建设被列为被执行人，执行标的 2,300 万元', detail: '（2026）苏 05 执 1187 号：因建材采购合同纠纷被强制执行，执行标的 2,300 万元；同日新增股权冻结 1 条。' },
  { source: 'gov', scene: 'RK-01', customer: 'C002', level: '黄', title: '蓝天物流被环保部门警告处罚 3 万元', detail: '行政处罚决定书（环罚字[2026]112号）：未按规定安装尾气检测装置，警告并罚款 3 万元。' },
  { source: 'news', scene: 'RK-01', customer: 'C005', level: '橙', title: '华宇纸业涉重大诉讼，或将必然违约', detail: '（演示用例：原文含"必然违约"等绝对化表述，用于触发禁用话术检查。）联系人手机号 13812340005，身份证号 320502197805124321。' },
  { source: 'news', scene: 'RK-01', customer: 'C004', level: '橙', title: '金桥实业主要股东股权被质押 80%', detail: '（演示用例：模拟模型超时，观察责任链降级为规则模板。）', payload: { simulate: 'timeout' } },
  { source: 'graph', scene: 'RK-02', customer: 'C001', level: '橙', title: '担保圈A 内宏远建设风险劣变，触发圈内传导排查', detail: '风险源：宏远建设（被执行 2300 万）。担保圈共 5 家主体，圈内担保总额 1.15 亿。' },
  { source: 'collateral', scene: 'RK-04', customer: 'C060', level: '橙', title: '海川置地抵押物评估价下调 18%', detail: '押品（滨湖商业广场 B 座）最新评估价 3.28 亿，较上次下调 18%，抵押率升至 74%，逼近 75% 红线。' },
  { source: 'loan', scene: 'RK-07', customer: 'C050', level: '红', title: '天顺纺织五级分类拟由关注下迁至次级，逾期 62 天', detail: '本金逾期 62 天（越 60 天档），近三月还款来源由经营回款转为股东借款。' },
  { source: 'loan', scene: 'RK-09', customer: 'C040', level: '绿', title: '陈记食品普惠贷款 180 万将于 30 天后到期', detail: '到期日 2026-09-04，需提前通知客户准备续贷材料。', payload: { batch: ['C040', 'C041'] } },
  { source: 'news', scene: 'RK-11', customer: null, level: '黄', title: '纺织行业出口订单指数连续三月下滑', detail: '海关数据显示纺织出口订单指数环比 -6.2%，辖内涉及纺织行业授信客户 1 户（天顺纺织），敞口 3900 万。' },
  { source: 'gov', scene: 'MK-01', customer: 'C030', level: '绿', title: '云启数智科技新注册（注册资本 2000 万），未在我行开户', detail: '注册于高新区，软件信息业，股东含上市公司参股；同批次另有绿谷生态农业。', payload: { batch: ['C030', 'C031'] } },
  { source: 'bond', scene: 'MK-07', customer: 'C010', level: '绿', title: '星辰控股 15 亿中期票据将于 90 天后到期', detail: '集团合并资产负债率 68.4%（越 65% 阈值），中票到期在即，存在再融资承销窗口。' },
  { source: 'credit', scene: 'RK-03', customer: 'C010', level: '橙', title: '星辰集团已批授信 14.7 亿占统一授信额度 98%，在途申请将触发超限', detail: '集团四家成员户合计已批授信 14.7 亿、用信 11.5 亿；统一授信额度 15 亿。星辰置业 2.4 亿项目贷增额申请在途，批复后合计将达 17.1 亿，超限 2.1 亿。' },
  { source: 'txn', scene: 'RK-05', customer: 'C012', level: '红', title: '星辰置业项目贷受托支付资金 5 日内回流关联方 6,200 万', detail: '2.4 亿项目贷受托支付至宏基建材 8,000 万后，T+3 至 T+5 经两层通道账户回流至关联方海川置地，回流 6,200 万，回流率 77.5%。' },
  { source: 'txn', scene: 'RK-10', customer: 'C003', level: '橙', title: '恒信商贸账户近 30 日 41 笔快进快出，单笔金额贴近大额上报线', detail: '资金当日进当日出，单笔集中在 4.6~4.9 万元（大额上报线 5 万），对手方集中于 3 个异地省份共 9 个账户，未见对应贸易背景单证。' },
  { source: 'graph', scene: 'MK-02', customer: 'C023', level: '绿', title: '中核装备新增应付对手方迅达精密机械，尚未在我行开户', detail: '核心企业中核装备近 60 日对迅达精密新增确权应付 3,200 万，账期 90 天；迅达精密为其一级供应商，合作 3 年，未在我行开户。' },
  { source: 'payroll', scene: 'MK-04', customer: 'P001', level: '绿', title: '刘芳（中核装备代发户）代发入账 14 个月，零售产品渗透率为零', detail: '月均代发 1.8 万元，账户留存 AUM 3.2 万元；未持有我行信用卡 / 消费贷 / 理财，工资到账次日转出 78%。' },
  { source: 'loan', scene: 'MK-09', customer: 'C022', level: '绿', title: '东部电力工程 9,000 万项目贷距到期 58 天，履约记录良好', detail: '存续项目贷 9,000 万，2026-10-15 到期；36 期还款零逾期，近一年结算流水 2.4 亿，授信剩余空间 6,000 万。' },
  { source: 'txn', scene: 'MK-10', customer: 'C021', level: '黄', title: '精工液压近 14 日累计他行转出 1,850 万，触发资金搬家预警', detail: '日均余额由 2,100 万降至 780 万（-63%），转出集中于两家股份行同名账户；同期我行结算笔数环比下降 41%。' },
];

/* 随机信号的模板：{场景 → 生成器} */
const SIGNAL_TEMPLATES = {
  'RK-01': (c, r) => {
    const kinds = [
      ['news', '负面新闻报道', `${c.name}被媒体报道存在拖欠供应商货款情形，涉及金额 ${(300 + Math.floor(r() * 1700))} 万元。`, r() > 0.75 ? '橙' : '黄'],
      ['gov', '行政处罚', `${c.name}因${['环保', '安全生产', '税务', '市场监管'][Math.floor(r() * 4)]}问题被处罚 ${(2 + Math.floor(r() * 50))} 万元。`, r() > 0.88 ? '橙' : '黄'],
      ['gov', '涉诉信息', `${c.name}新增民事诉讼 ${1 + Math.floor(r() * 3)} 条，标的合计 ${(80 + Math.floor(r() * 900))} 万元。`, r() > 0.8 ? '橙' : '黄'],
    ];
    const k = kinds[Math.floor(r() * kinds.length)];
    return { source: k[0], title: `${c.name}${k[1]}`, detail: k[2], level: k[3] };
  },
  'RK-04': (c, r) => ({
    source: 'collateral',
    title: `${c.name}押品评估价下调 ${(5 + Math.floor(r() * 15))}%`,
    detail: `年度重估结果显示抵押物价值下降，抵押率升至 ${(58 + Math.floor(r() * 18))}%。`,
    level: r() > 0.7 ? '橙' : '黄',
  }),
  'RK-07': (c, r) => {
    const days = 30 + Math.floor(r() * 60);
    return {
      source: 'loan',
      title: `${c.name}贷款本金逾期 ${days} 天`,
      detail: `逾期 ${days} 天，还款来源稳定性下降，建议核查经营现金流。`,
      level: days > 60 ? '红' : '橙',
    };
  },
  'RK-09': (c, r) => ({
    source: 'loan',
    title: `${c.name}普惠贷款将于 ${15 + Math.floor(r() * 30)} 天后到期`,
    detail: '需提前通知客户准备续贷材料。',
    level: '绿',
  }),
  'MK-01': (c, r) => ({
    source: 'gov',
    title: `${c.name}新注册，未在我行开户`,
    detail: `${c.industry}，注册资本 ${(200 + Math.floor(r() * 3000))} 万元。`,
    level: '绿',
  }),
  'MK-07': (c, r) => ({
    source: 'bond',
    title: `${c.name}存在再融资窗口`,
    detail: `资产负债率 ${(60 + Math.floor(r() * 15))}.${Math.floor(r() * 9)}%，越监控阈值。`,
    level: '绿',
  }),
  'RK-03': (c, r) => {
    const pct = 88 + Math.floor(r() * 14);
    return {
      source: 'credit',
      title: `${c.name}所属集团已批授信占统一授信额度 ${pct}%`,
      detail: `集团口径合计已批授信占额度 ${pct}%，剩余空间不足以承接在途申请。`,
      level: pct > 100 ? '橙' : '黄',
    };
  },
  'RK-05': (c, r) => {
    const back = 40 + Math.floor(r() * 45);
    return {
      source: 'txn',
      title: `${c.name}受托支付资金 ${3 + Math.floor(r() * 7)} 日内回流 ${back}%`,
      detail: `放款资金经通道账户回流至借款人关联方，回流率 ${back}%，需核查实际用途。`,
      level: back > 60 ? '红' : '橙',
    };
  },
  'RK-10': (c, r) => ({
    source: 'txn',
    title: `${c.name}账户近 30 日 ${12 + Math.floor(r() * 40)} 笔快进快出`,
    detail: `单笔金额贴近大额上报线，对手方分散于 ${2 + Math.floor(r() * 4)} 个异地省份，疑似拆分规避。`,
    level: r() > 0.7 ? '橙' : '黄',
  }),
  'MK-02': (c, r) => ({
    source: 'graph',
    title: `${c.name}成为核心企业新增应付对手方`,
    detail: `新增确权应付 ${(300 + Math.floor(r() * 4000))} 万元，账期 ${[60, 90, 120][Math.floor(r() * 3)]} 天，存在保理承接空间。`,
    level: '绿',
  }),
  'MK-09': (c, r) => ({
    source: 'loan',
    title: `${c.name}存续贷款距到期 ${30 + Math.floor(r() * 30)} 天且履约良好`,
    detail: `历史还款零逾期，授信剩余空间 ${(500 + Math.floor(r() * 6000))} 万元，具备续作与增额条件。`,
    level: '绿',
  }),
  'MK-10': (c, r) => {
    const drop = 30 + Math.floor(r() * 45);
    return {
      source: 'txn',
      title: `${c.name}近 14 日日均余额下降 ${drop}%`,
      detail: `资金持续净流出且结算笔数同步下降，疑似他行搬家。`,
      level: drop > 55 ? '黄' : '绿',
    };
  },
};

const pick = (arr, r) => arr[Math.floor(r() * arr.length)];

/**
 * 生成一整套数据湖数据。
 * @param {object} opts
 * @param {number} opts.customers  客户数（含 21 家锚点）
 * @param {number} opts.months     信号历史跨度（月）
 * @param {number} opts.seed
 * @param {number} opts.now        以哪个时刻为"现在"
 */
export function generateLake({ customers = 300, months = 6, seed = 20260806, now = Date.now() } = {}) {
  const r = rng(seed);
  const out = { customers: [], relations: [], signals: [] };

  /* ---- 1. 锚点客户 ---- */
  ANCHORS.forEach((a) => {
    out.customers.push({
      id: a.id,
      name: a.name,
      type: a.type || '企业',
      industry: a.industry,
      rating: a.rating,
      org: ANCHOR_ORG[a.org] || a.org,
      orgId: (BRANCHES.find((o) => o.name === (ANCHOR_ORG[a.org] || a.org)) || {}).id || null,
      manager: (rmOf(ANCHOR_ORG[a.org] || a.org, a.type) || {}).name || null,
      managerId: (rmOf(ANCHOR_ORG[a.org] || a.org, a.type) || {}).id || null,
      credit: a.credit,
      used: a.used,
      guarantee: a.guarantee,
      aum: a.aum ?? null,
      phone: `138${String(12340000 + Number(a.id.replace(/\D/g, ''))).slice(0, 8)}`,
      acct: a.credit > 0 ? `62220812345678${a.id.replace(/\D/g, '').padStart(2, '0')}` : '—',
      reg_year: a.regYear,
      tags: a.tags,
    });
  });

  /* ---- 2. 随机客户 ---- */
  const industryPool = INDUSTRY.flatMap((i) => Array(i.weight).fill(i.name));
  const target = Math.max(customers, ANCHORS.length);
  for (let i = out.customers.length; i < target; i++) {
    const id = `C${String(100 + i).padStart(4, '0')}`;
    const name = `${pick(REGION, r)}${pick(REGION, r).slice(0, 1)}${pick(SUFFIX, r)}`;
    const rating = pick(RATINGS, r);
    const weak = ['BB+', 'BB', 'B+'].includes(rating);
    const credit = Math.round((300 + r() * (weak ? 4000 : 30000)) / 100) * 100;
    const used = Math.round(credit * (0.4 + r() * 0.55) / 100) * 100;
    const tags = ['授信客户'];
    if (weak && r() > 0.6) tags.push('关注类');
    if (r() > 0.93) tags.push('战略客户');

    const custType = r() > 0.94 ? '小微' : '企业';
    const orgName = pick(ORGS, r);
    const rm = rmOf(orgName, custType);
    out.customers.push({
      id,
      name,
      type: custType,
      industry: pick(industryPool, r),
      rating,
      // 属地一致：机构取自组织表，客户经理必须是该机构下对应条线的人
      org: orgName,
      orgId: (BRANCHES.find((o) => o.name === orgName) || {}).id || null,
      manager: rm ? rm.name : null,
      managerId: rm ? rm.id : null,
      credit,
      used,
      guarantee: r() > 0.7 ? Math.round(credit * r() * 0.4 / 100) * 100 : 0,
      aum: null,
      phone: `138${String(10000000 + Math.floor(r() * 89999999)).slice(0, 8)}`,
      acct: `6222${String(100000000000 + Math.floor(r() * 899999999999)).slice(0, 12)}`,
      reg_year: 2000 + Math.floor(r() * 26),
      tags,
    });
  }

  /* ---- 3. 关系图谱 ---- */
  ANCHOR_RELATIONS.forEach((e) => out.relations.push({ ...e, mutual: !!e.mutual, amount: e.amount ?? null }));

  const randoms = out.customers.slice(ANCHORS.length);

  // 3a. 另外 4 个担保圈，每圈 4~7 家，圈内成环 —— 「查一圈」在任意一家都能用
  const circleNames = ['担保圈B', '担保圈C', '担保圈D', '担保圈E'];
  let cursor = 0;
  circleNames.forEach((cn) => {
    const size = 4 + Math.floor(r() * 4);
    const members = randoms.slice(cursor, cursor + size);
    cursor += size;
    if (members.length < 3) return;
    members.forEach((m) => m.tags.push(cn));
    for (let i = 0; i < members.length; i++) {
      const a = members[i];
      const b = members[(i + 1) % members.length];
      const amt = Math.round((500 + r() * 4000) / 100) * 100;
      out.relations.push({
        a: a.id, b: b.id, type: 'guarantee',
        label: `保证 ${amt}万`, mutual: r() > 0.75, amount: amt,
      });
    }
  });

  // 3b. 供应链 / 交易 / 股权
  const seen = new Set(out.relations.map((e) => `${e.a}|${e.b}`));
  const addEdge = (a, b) => {
    if (a.id === b.id) return;
    if (seen.has(`${a.id}|${b.id}`) || seen.has(`${b.id}|${a.id}`)) return;
    const type = r() > 0.62 ? 'supply' : r() > 0.3 ? 'txn' : 'equity';
    const label = type === 'supply' ? (r() > 0.5 ? '上游供应商' : '下游客户')
      : type === 'txn' ? `月均往来 ${Math.round((50 + r() * 1500) / 10) * 10}万`
        : `持股 ${20 + Math.floor(r() * 75)}%`;
    seen.add(`${a.id}|${b.id}`);
    out.relations.push({ a: a.id, b: b.id, type, label, mutual: false, amount: null });
  };

  // 每家至少挂一条边——不然随手点开一个客户，图谱上就是个孤零零的点
  const connected = new Set();
  out.relations.forEach((e) => { connected.add(e.a); connected.add(e.b); });
  out.customers.forEach((c) => {
    if (connected.has(c.id)) return;
    addEdge(c, pick(out.customers, r));
    connected.add(c.id);
  });

  // 再补一批，让关系密度接近每家 1.8 条
  const extra = Math.max(0, Math.floor(out.customers.length * 1.8) - out.relations.length);
  for (let i = 0; i < extra; i++) addEdge(pick(randoms, r), pick(out.customers, r));

  /* ---- 4. 信号事实表 ---- */
  const D = 86400e3;
  const span = months * 30 * D;

  // 4a. 锚点信号：占据最近 3 天，保证演示时排在最前且未消费
  ANCHOR_SIGNALS.forEach((s, i) => {
    out.signals.push({
      id: `SIG-A${String(i + 1).padStart(3, '0')}`,
      source: s.source,
      scene_code: s.scene,
      customer_id: s.customer,
      level: s.level,
      title: s.title,
      detail: s.detail,
      occurred_at: new Date(now - (i * 3 + 2) * 3600e3).toISOString(),
      consumed: false,
      payload: s.payload || {},
    });
  });

  // 4b. 历史信号：铺满 months 个月，绝大部分标记为已消费（它们是"过去发生过的"）
  const scenes = Object.keys(SIGNAL_TEMPLATES);
  const perDay = 2.2;
  const total = Math.floor((span / D) * perDay);
  for (let i = 0; i < total; i++) {
    const scene = pick(scenes, r);
    const c = pick(out.customers.filter((x) => x.type !== '个人'), r);
    const gen = SIGNAL_TEMPLATES[scene](c, r);
    const ageDays = r() * (span / D);
    out.signals.push({
      id: `SIG-H${String(i + 1).padStart(5, '0')}`,
      source: gen.source,
      scene_code: scene,
      customer_id: c.id,
      level: gen.level,
      title: gen.title,
      detail: gen.detail,
      occurred_at: new Date(now - ageDays * D).toISOString(),
      // 3 天以内的留作未消费，可被"感知"捡起来
      consumed: ageDays > 3,
      consumed_at: ageDays > 3 ? new Date(now - (ageDays - 0.2) * D).toISOString() : null,
      payload: {},
    });
  }

  out.signals.sort((a, b) => new Date(b.occurred_at) - new Date(a.occurred_at));
  return out;
}

export const LAKE_PRESETS = {
  small: { label: '小 · 80 客户 / 3 个月', customers: 80, months: 3 },
  medium: { label: '中 · 300 客户 / 6 个月', customers: 300, months: 6 },
  large: { label: '大 · 2000 客户 / 24 个月', customers: 2000, months: 24 },
};

export { ANCHORS, ANCHOR_SIGNALS };
