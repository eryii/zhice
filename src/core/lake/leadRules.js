/* 事件型线索规则 —— 两个平台共用的一份声明
 *
 * 与 core/lake/modelConfig.js 同样的分法：口径在这里（可用事件源、允许参与
 * 条件的字段、比较符、合法性校验），SQL 执行在 server/leadrules.js。
 * 界面要渲染规则编辑器、要在保存前校验，所以声明必须是浏览器能 import 的。
 *
 * 状态型信号（逾期、还款结构、敞口、日均余额）由评分卡与异常检测周期性打分产出，
 * 那条链路已经跑通。事件型信号——今天新入湖了一条负面舆情、一处押品被查封——
 * 一直是空的：15 个已实现场景里 12 个没有任何模型给它产线索，RK-01「授信客户
 * 负面舆情」这个专门为舆情设的场景，每次触发都是 NO_SIGNAL。
 *
 * 根因不是漏了个模型，是**用错了工具**。评分卡吃的是时间窗聚合，而事件的关键
 * 属性恰恰是「新发生」：一条负面新闻今天进来，之后 30 天都留在
 * news_negative_cnt_30d 的窗口里，分数会连着高一个月，但那件事只发生了一次。
 * 窗口聚合把「新」抹掉了。
 *
 * 事件型不需要模型，需要的是规则：入湖即判，命中就出线索，天然带时间戳、
 * 天然只触发一次。
 *
 * ── 安全边界 ──
 * 规则是配置（存在场景上，运营可改），但**不接受配置里来的 SQL**。
 * 表名、字段名一律经下面的白名单，比较符取自固定集合，值走参数占位符。
 * 这跟 server/db/tables.js 是同一条纪律：表名可以是请求参数，标识符不能。
 */

/* 可作为事件源的表，以及各自允许参与条件的字段。
   只列事件型事实表——流水与还款是状态型的，它们的判定该走评分卡。 */
export const RULE_SOURCES = {
  lake_news: {
    label: '舆情',
    dateField: 'published_at',
    titleField: 'title',
    fields: {
      sentiment: { label: '情感分', type: 'number', hint: '负值为负面，取值 -1 ~ 1' },
      relevance: { label: '相关度', type: 'number', hint: '0 ~ 1' },
    },
  },
  lake_filings: {
    label: '工商司法',
    dateField: 'filing_date',
    titleField: 'title',
    fields: {
      severity: { label: '严重度', type: 'number', hint: '1 ~ 5，失信与股权冻结为 4~5' },
      amount: { label: '涉案金额', type: 'number', hint: '万元' },
      type: { label: '类型', type: 'text', hint: '司法 / 失信 / 股权冻结 / 行政处罚 / 工商变更' },
    },
  },
  lake_collateral: {
    label: '押品',
    dateField: 'valuation_date',
    titleField: 'name',
    fields: {
      ltv: { label: '抵押率', type: 'number', hint: '百分数，超过 100 即资不抵押' },
      status: { label: '权属状态', type: 'text', hint: '正常 / 查封' },
    },
  },
};

/** 比较符白名单。值走参数占位符，不拼进 SQL 文本 */
export const OPS = {
  lt: '<', lte: '<=', gt: '>', gte: '>=', eq: '=', ne: '<>',
};

/* 事件线索的分值。队列按 score 排序，NULL 排最后——不给分的话一条红色舆情
   会排在一百多条商机线索后面，永远轮不到，等于白做。
   映射对齐 pipeline.js 的 levelOf（>=85 红 / >=70 橙 / >=55 黄），
   取各档中位，让事件线索与模型线索在同一把尺子上可比。
   规则里显式写了 score 就用它，允许运营把某类事件调得更靠前。 */
export const LEVEL_SCORE = { 红: 88, 橙: 75, 黄: 60, 绿: 45 };

export const OP_LABEL = {
  lt: '小于', lte: '不超过', gt: '大于', gte: '不低于', eq: '等于', ne: '不等于',
};

/** 规则合法性检查。返回 { ok, errors[] }——界面与执行前各调一次 */
export function validateRule(rule) {
  const errors = [];
  if (!rule || typeof rule !== 'object') return { ok: false, errors: ['规则为空'] };
  const src = RULE_SOURCES[rule.table];
  if (!src) errors.push(`不支持的事件源：${rule.table}`);
  if (!Array.isArray(rule.where) || !rule.where.length) errors.push('至少要有一个条件');
  (rule.where || []).forEach((c, i) => {
    if (src && !src.fields[c.field]) errors.push(`第 ${i + 1} 个条件的字段不可用：${c.field}`);
    if (!OPS[c.op]) errors.push(`第 ${i + 1} 个条件的比较符不可用：${c.op}`);
    if (c.value === undefined || c.value === null || c.value === '') errors.push(`第 ${i + 1} 个条件缺少取值`);
  });
  if (!['红', '橙', '黄', '绿'].includes(rule.level)) errors.push('等级必须是红/橙/黄/绿之一');
  const w = Number(rule.windowDays);
  if (!Number.isFinite(w) || w < 1 || w > 90) errors.push('回溯窗口须在 1~90 天');
  return { ok: !errors.length, errors };
}
