/* 产品目录 —— 两个平台共用的声明
 *
 * 与特征目录、模型登记表同层：这里只声明「有哪些产品、卖给谁、什么口径」，
 * 匹配的实现在用数平台（server/datasvc.js 的 product_match），
 * 消费在工小策（研判 agent 的建议部分）。
 *
 * 为什么要有这张表：建议员原来是查 MK_PLAYBOOK / RK_PLAYBOOK 两张写死的表，
 * 只覆盖 9 个场景，而已实现的场景有 15 个——更要命的是「四步向导现场新建场景
 * 并立即执行」是演示主线第 8 步，新建场景必然走兜底，建议卡是空话。
 *
 * applies 是**可售约束**，不是推荐理由：agent 选出的产品必须落在客户的可售
 * 清单里，越界的会被规则层剔除并留痕。规则层的存在是为了让「模型选产品」
 * 这件事在银行语境下站得住——模型可以选，但不能突破准入。
 */

export const PRODUCTS = [
  /* ---------- 对公 · 结算与现金管理 ---------- */
  { id: 'settle-pkg', name: '对公结算套餐（含网银）', line: 'mk', kind: '结算',
    applies: { type: ['企业', '小微'] }, value: 300, note: '开户当天网银可用' },
  { id: 'payroll', name: '薪管家代发方案', line: 'mk', kind: '结算',
    applies: { type: ['企业', '小微'] }, value: 260, note: '代发户可带零售转化' },
  { id: 'cash-tianli', name: '现金管理 · 天添利', line: 'mk', kind: '现金管理',
    applies: { type: ['企业', '小微'] }, value: 180, note: '活期起息，T+0 赎回' },

  /* ---------- 对公 · 融资 ---------- */
  /* 保理的真实准入是「有核心企业上下游关系」——那是图谱属性，不是行业清单。
     所以这里不按行业卡：能不能做由 agent 查 graph_query 判断，目录只管准入。
     早先我在这儿写死过四个行业词，而种子里的行业有二十来种（建筑业/零部件/
     装备制造/精密制造…），那等于把正在修的毛病又犯一遍。 */
  { id: 'supply-factoring', name: '供应链保理', line: 'mk', kind: '融资',
    applies: { type: ['企业', '小微'] },
    value: 2560, note: '基于核心企业信用，不占用自身授信；需先确认上下游关系' },
  { id: 'proj-loan-renew', name: '项目贷续作 / 增额', line: 'mk', kind: '融资',
    applies: { type: ['企业'], minRating: 'BBB' }, value: 12000, note: '到期前 30 天预审' },
  { id: 'mtn', name: '中期票据承销', line: 'mk', kind: '投行',
    applies: { type: ['企业'], minRating: 'AA' }, value: 15000, note: '承销不占用信贷额度' },
  { id: 'syndicate', name: '银团贷款安排', line: 'mk', kind: '投行',
    applies: { type: ['企业'], minRating: 'AA' }, value: 20000, note: '大额长周期项目' },
  { id: 'price-retain', name: '结算价格套餐 · 挽留档', line: 'mk', kind: '结算',
    applies: { type: ['企业', '小微'] }, value: 1850, note: '仅用于流失预警客户' },

  /* ---------- 零售 ---------- */
  { id: 'xinyi-card', name: '薪意卡（代发专属信用卡）', line: 'mk', kind: '零售',
    applies: { type: ['个人'] }, value: 12, note: '代发客户免年费，当天出额度' },
  { id: 'anxin-90', name: '安鑫理财 · 90 天', line: 'mk', kind: '零售',
    applies: { type: ['个人'] }, value: 20, note: '1 万元起投，需做风险揭示' },
];

const RATING_ORDER = ['C', 'CC', 'CCC', 'B', 'BB', 'BBB', 'A', 'AA', 'AAA'];

/** 评级是否达到门槛。BBB+ 这类带后缀的按主档比。 */
function ratingOk(rating, min) {
  if (!min) return true;
  const base = String(rating || '').replace(/[+-]$/, '');
  const i = RATING_ORDER.indexOf(base);
  const j = RATING_ORDER.indexOf(min);
  return i >= 0 && j >= 0 && i >= j;
}

/** 这个客户的可售清单——准入判断，与「推荐哪个」是两回事 */
export function sellableTo(customer) {
  if (!customer) return [];
  return PRODUCTS.filter((p) => {
    const a = p.applies || {};
    if (a.type && !a.type.includes(customer.type)) return false;
    // 行业维度保留但目前没有产品用它：种子与造数的行业词表有二十来种，
    // 写死一个短清单只会把大部分客户误挡在外面。要用就得先统一行业口径。
    if (a.industries && !a.industries.includes(customer.industry)) return false;
    if (!ratingOk(customer.rating, a.minRating)) return false;
    return true;
  });
}

export const productById = (id) => PRODUCTS.find((p) => p.id === id || p.name === id) || null;
