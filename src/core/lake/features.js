/* 特征工程 —— 两个平台共用的一份声明
 *
 * buildFeatures() 只有工小数会调用（造数时算特征）；
 * FEATURE_CATALOG 两边都读：工小策拿它把线索里的特征号翻成人话。
 * 所以放在 core/ 而不是 platform/。
 *
 * 把五张原始事实表压成一行一客户的特征宽表。这里做的是三件事：
 *   · 时间窗聚合（近 30/90 天）
 *   · 结构占比（还款来源里经营回款占多少）
 *   · 同比环比与变化量（本期 vs 上期）
 * 这三样单表都算不出来——"一条线索要多数据结合"的具体所指就是这里。
 *
 * 另外挂两个 federated 特征。真实隐私计算的约束是**只拿得到分箱不拿得到原值**，
 * 所以这两个特征的值域是 1~5 档，且在 sources 里标出来，血缘上可追。
 */


const D = 86400e3;
const day = (s) => new Date(s).getTime();
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const r1 = (v) => (v == null || Number.isNaN(v) ? null : Math.round(v * 10) / 10);
const r3 = (v) => (v == null || Number.isNaN(v) ? null : Math.round(v * 1000) / 1000);

/**
 * @param {Array} customers
 * @param {object} facts  generateFacts 的产物
 * @param {object} opts { now, labels }  labels 是造数时抽样定好的表现期结果
 */
export function buildFeatures(customers, facts, { now = Date.now(), labels = {} } = {}) {
  const asOf = new Date(now).toISOString().slice(0, 10);

  // 先按客户分组，避免每户都全表扫一遍
  const byCust = (rows, key = 'customer_id') => {
    const m = new Map();
    rows.forEach((x) => {
      if (!m.has(x[key])) m.set(x[key], []);
      m.get(x[key]).push(x);
    });
    return m;
  };
  const txnM = byCust(facts.txn);
  const repM = byCust(facts.repayment);
  const colM = byCust(facts.collateral);
  const filM = byCust(facts.filings);
  const newsM = byCust(facts.news);

  // federated 特征的分箱是"算好了只给档位"，这里用确定性哈希模拟外部返回
  const fedBin = (id, salt) => {
    let h = 0;
    const s = `${id}|${salt}`;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return (h % 5) + 1;
  };

  const rows = [];

  customers.forEach((c) => {
    const f = {};
    const src = {};
    const put = (k, v, source = 'internal') => { f[k] = v; src[k] = source; };

    /* ---------- 流水类 ---------- */
    const txn = (txnM.get(c.id) || []).slice().sort((a, b) => day(a.dt) - day(b.dt));
    if (txn.length) {
      const last30 = txn.filter((t) => day(t.dt) >= now - 30 * D);
      const prev30 = txn.filter((t) => day(t.dt) >= now - 60 * D && day(t.dt) < now - 30 * D);
      const last90 = txn.filter((t) => day(t.dt) >= now - 90 * D);

      const bal30 = avg(last30.map((t) => Number(t.balance_eod)));
      const balPrev30 = avg(prev30.map((t) => Number(t.balance_eod)));
      const bal90 = avg(last90.map((t) => Number(t.balance_eod)));

      put('bal_avg_30d', r1(bal30));
      put('bal_avg_90d', r1(bal90));
      put('bal_mom_pct', balPrev30 > 0 ? r1(((bal30 - balPrev30) / balPrev30) * 100) : 0);
      put('inflow_30d', r1(last30.reduce((s, t) => s + Number(t.inflow), 0)));
      put('outflow_30d', r1(last30.reduce((s, t) => s + Number(t.outflow), 0)));
      put('net_flow_30d', r1(f.inflow_30d - f.outflow_30d));
      // 结算稳定度：有实质进出的天数占比，用来区分"真在这经营"和"只是个壳账户"
      const activeDays = last90.filter((t) => Number(t.inflow) > 0 && Number(t.outflow) > 0).length;
      put('settle_stability_90d', r3(last90.length ? activeDays / last90.length : 0));
      put('loan_in_days_30d', last30.filter((t) => t.is_loan_in).length);
    }

    /* ---------- 还款类：结构占比 + 变化量 ---------- */
    const rep = (repM.get(c.id) || []).slice().sort((a, b) => day(a.due_date) - day(b.due_date));
    if (rep.length) {
      const recent = rep.filter((x) => day(x.due_date) >= now - 90 * D);
      const prior = rep.filter((x) => day(x.due_date) >= now - 180 * D && day(x.due_date) < now - 90 * D);
      const opRatio = (list) => (list.length
        ? (list.filter((x) => x.source === '经营回款').length / list.length) * 100
        : null);

      const cur = opRatio(recent);
      const pre = opRatio(prior);
      put('repay_src_operating_ratio_90d', r1(cur));
      put('repay_src_ratio_delta', cur != null && pre != null ? r1(cur - pre) : 0);
      put('overdue_days_max_90d', recent.length ? Math.max(...recent.map((x) => x.overdue_days || 0)) : 0);
      put('overdue_cnt_90d', recent.filter((x) => (x.overdue_days || 0) > 0).length);
      const dueSum = recent.reduce((s, x) => s + Number(x.due_amt || 0), 0);
      const paidSum = recent.reduce((s, x) => s + Number(x.paid_amt || 0), 0);
      put('repay_fulfill_ratio_90d', dueSum > 0 ? r3(paidSum / dueSum) : 1);
    }

    /* ---------- 押品类 ---------- */
    const col = (colM.get(c.id) || []).slice().sort((a, b) => day(a.valuation_date) - day(b.valuation_date));
    if (col.length) {
      const latest = col[col.length - 1];
      const oldest = col[0];
      put('ltv_current', r1(Number(latest.ltv)));
      put('collateral_value_delta_pct',
        Number(oldest.value) > 0
          ? r1(((Number(latest.value) - Number(oldest.value)) / Number(oldest.value)) * 100)
          : 0);
      put('collateral_seized', latest.status === '查封' ? 1 : 0);
    }

    /* ---------- 工商司法 ---------- */
    const fil = (filM.get(c.id) || []).filter((x) => day(x.filing_date) >= now - 90 * D);
    put('filing_cnt_90d', fil.length);
    put('filing_severity_sum_90d', fil.reduce((s, x) => s + (x.severity || 0), 0));
    put('judicial_amt_90d', r1(fil.filter((x) => x.type === '司法').reduce((s, x) => s + Number(x.amount || 0), 0)));

    /* ---------- 舆情 ---------- */
    const nw = (newsM.get(c.id) || []).filter((x) => day(x.published_at) >= now - 30 * D);
    const negs = nw.filter((x) => Number(x.sentiment) < -0.2);
    put('news_negative_cnt_30d', negs.length);
    put('news_sentiment_min_30d', nw.length ? r3(Math.min(...nw.map((x) => Number(x.sentiment)))) : 0);

    /* ---------- 敞口类（来自客户主数据） ---------- */
    const credit = Number(c.credit) || 0;
    const used = Number(c.used) || 0;
    put('exposure_used_ratio', credit > 0 ? r1((used / credit) * 100) : 0);
    put('guarantee_out_ratio', credit > 0 ? r1((Number(c.guarantee) / credit) * 100) : 0);

    /* ---------- 联邦特征：只拿得到分箱 ---------- */
    put('peer_debt_level_bin', fedBin(c.id, 'peer_debt'), 'federated');
    put('tax_invoice_yoy_bin', fedBin(c.id, 'tax_yoy'), 'federated');

    /* ---------- 表现期标签 ----------
       观察点是今天，表现期是未来 90 天：
         label_bad —— 是否发生 M2+ 逾期（评估风控模型）
         label_opp —— 是否发生实质业务转化（评估营销模型）
       两个标签在造数时就按隐藏状态**抽样**定好了，不是从上面的特征算出来的——
       否则等于把答案喂进模型，KS 会虚高到 0.99。 */
    const lab = labels[c.id] || {};
    rows.push({
      customer_id: c.id,
      as_of: asOf,
      features: f,
      sources: src,
      label_bad: used > 0 ? !!lab.bad : null,
      label_opp: f.bal_avg_30d > 0 ? !!lab.opp : null,
    });
  });

  return rows;
}

/** 特征清单：给「特征与模型」页展示血缘用 */
export const FEATURE_CATALOG = [
  { key: 'bal_avg_30d', name: '近 30 天日均余额', from: 'lake_txn_daily', how: '窗口均值' },
  { key: 'bal_avg_90d', name: '近 90 天日均余额', from: 'lake_txn_daily', how: '窗口均值' },
  { key: 'bal_mom_pct', name: '日均余额环比', from: 'lake_txn_daily', how: '本期 vs 上期' },
  { key: 'inflow_30d', name: '近 30 天入账合计', from: 'lake_txn_daily', how: '窗口求和' },
  { key: 'outflow_30d', name: '近 30 天出账合计', from: 'lake_txn_daily', how: '窗口求和' },
  { key: 'net_flow_30d', name: '近 30 天净流入', from: 'lake_txn_daily', how: '入账 − 出账' },
  { key: 'settle_stability_90d', name: '结算稳定度', from: 'lake_txn_daily', how: '有进出天数占比' },
  { key: 'loan_in_days_30d', name: '近 30 天放款到账天数', from: 'lake_txn_daily', how: '计数（用于排除假上台阶）' },
  { key: 'repay_src_operating_ratio_90d', name: '经营回款占比', from: 'lake_repayment', how: '结构占比' },
  { key: 'repay_src_ratio_delta', name: '经营回款占比变化', from: 'lake_repayment', how: '本期 − 上期' },
  { key: 'overdue_days_max_90d', name: '最长逾期天数', from: 'lake_repayment', how: '窗口最大值' },
  { key: 'overdue_cnt_90d', name: '逾期期数', from: 'lake_repayment', how: '窗口计数' },
  { key: 'repay_fulfill_ratio_90d', name: '还款履约率', from: 'lake_repayment', how: '实还 / 应还' },
  { key: 'ltv_current', name: '当前抵押率', from: 'lake_collateral', how: '最新一次估值' },
  { key: 'collateral_value_delta_pct', name: '押品价值变动', from: 'lake_collateral', how: '首末对比' },
  { key: 'collateral_seized', name: '押品是否查封', from: 'lake_collateral', how: '状态标记' },
  { key: 'filing_cnt_90d', name: '司法/处罚条目数', from: 'lake_filings', how: '窗口计数' },
  { key: 'filing_severity_sum_90d', name: '司法/处罚严重度合计', from: 'lake_filings', how: '窗口求和' },
  { key: 'judicial_amt_90d', name: '司法涉案金额', from: 'lake_filings', how: '窗口求和' },
  { key: 'news_negative_cnt_30d', name: '负面舆情条数', from: 'lake_news', how: '情感分越阈计数' },
  { key: 'news_sentiment_min_30d', name: '最负面情感分', from: 'lake_news', how: '窗口最小值' },
  { key: 'exposure_used_ratio', name: '用信占授信比例', from: 'lake_customers', how: '用信 / 授信' },
  { key: 'guarantee_out_ratio', name: '对外担保占授信比例', from: 'lake_customers', how: '担保 / 授信' },
  { key: 'peer_debt_level_bin', name: '他行共债水平', from: '隐私计算（联邦）', how: '只返回 1~5 分箱', federated: true },
  { key: 'tax_invoice_yoy_bin', name: '税务开票同比', from: '隐私计算（联邦）', how: '只返回 1~5 分箱', federated: true },
];
