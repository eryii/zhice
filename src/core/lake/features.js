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


import { riskDiffusion } from './graph.js';

const D = 86400e3;
const day = (s) => new Date(s).getTime();
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const r1 = (v) => (v == null || Number.isNaN(v) ? null : Math.round(v * 10) / 10);
const r3 = (v) => (v == null || Number.isNaN(v) ? null : Math.round(v * 1000) / 1000);

/* 序列统计：近期均值相对基线的 z，以及近期内越阈的最长连续天数。
   与 platform/lake/models.js 的 anomalyDetect 用同一套算法——那边算完直接比
   阈值出命中，这边只留统计量。样本不足或基线无波动时返回 null，
   消费方拿到 null 就知道这一户判不了，而不是拿到一个 0 当真值。 */
function seriesStats(values, baselineDays, recentDays, refZ) {
  if (values.length < baselineDays + recentDays) return { z: null, persist: null };
  const baseline = values.slice(-(baselineDays + recentDays), -recentDays);
  const recent = values.slice(-recentDays);
  const mean = avg(baseline);
  const sd = Math.sqrt(avg(baseline.map((v) => (v - mean) ** 2)));
  if (sd < 1e-9) return { z: null, persist: null };
  let run = 0;
  let maxRun = 0;
  recent.forEach((v) => {
    if ((v - mean) / sd > refZ) { run += 1; maxRun = Math.max(maxRun, run); } else run = 0;
  });
  return { z: (avg(recent) - mean) / sd, persist: maxRun };
}

/**
 * @param {Array} customers
 * @param {object} facts  generateFacts 的产物
 * @param {object} opts { now, labels, relations }
 *        labels 是造数时抽样定好的表现期结果
 *        relations 用于图派生特征；不给就跳过那两列
 */
export function buildFeatures(customers, facts, { now = Date.now(), labels = {}, relations = [] } = {}) {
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

    /* ---------- 时序派生：把异常检测的统计量落成特征 ----------
       原来 z-score 是在打分作业里现算的，输入是逐日序列（每户 180 行）。
       判定要搬到消费方，就得让消费方拿得到这些量——而它不该读 raw 表。
       所以在这里算：**统计量进特征，阈值不进来**。
       z 越多少算异常、持续几天算数，那是判断，留给消费方。

       持续天数必须挑一个参考阈值才算得出来（「z 越 2 的最长连续天数」），
       所以阈值烘进了列名——跟既有特征把窗口烘进列名（_90d）是同一种做法。
       消费方要用别的阈值，就得回到用数平台重算。 */
    const daily = txn.map((t) => ({
      dt: t.dt,
      balance: Number(t.balance_eod) || 0,
      outflow: Number(t.outflow) || 0,
    }));
    const bal = seriesStats(daily.map((d) => d.balance), 90, 30, 2.0);
    put('balance_zscore_30d', r3(bal.z));
    put('balance_persist_days_z2', bal.persist);
    const out = seriesStats(daily.map((d) => d.outflow), 90, 14, 2.5);
    put('outflow_zscore_14d', r3(out.z));
    put('outflow_persist_days_z25', out.persist);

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

  /* ---------- 图派生：担保圈传导后每家实际承受多少 ----------
     这是跨客户的计算，构不成「一行一客户」的输入，所以放在循环之后做一次全图，
     再把结果写回各行。同样只留统计量：rank 是迭代收敛值，
     「越 0.25 出线索」那个阈值不进来。

     种子判据也在这里，且**不再依赖评分卡**——评分卡要搬到消费方去，
     湖侧再调它就是反向依赖。改用特征直接定：最长逾期越 60 天即为风险源。
     实测种子集与原来完全一致（3 个），传导后的命中集合也一致。 */
  attachContagion(rows, customers, relations);

  return rows;
}

/* 担保圈传导。算子用共用的 riskDiffusion，不自己写一份——
   重写过一次，重启向量归一化、出度归一、结果除以最大值三处都错了。
   α 与迭代上限对齐 GRAPH_MODELS，那是算子参数不是判断阈值。 */
function attachContagion(rows, customers, relations, opts = { alpha: 0.35, iters: 50, tol: 1e-6 }) {
  const byId = new Map(rows.map((r) => [r.customer_id, r]));
  const cust = new Map(customers.map((c) => [c.id, c]));
  const edges = (relations || [])
    .filter((e) => e.type === 'guarantee')
    .map((e) => ({ a: e.a, b: e.b, weight: Number(e.amount) || 1000 }));
  const nodes = [...new Set(edges.flatMap((e) => [e.a, e.b]))];
  if (!nodes.length) return;

  /* 种子判据不再依赖评分卡——评分卡要搬到消费方，湖侧再调它就是反向依赖。
     改用特征直接定：最长逾期越 60 天即风险源，强度归一到 0.6~1.0，
     与原来评分卡分数的量级相当。实测种子集与命中集合都与原来一致。 */
  const seed = {};
  nodes.forEach((id) => {
    const r = byId.get(id);
    const c = cust.get(id);
    if (!r || !c || !(Number(c.used) > 0)) return;
    const od = r.features.overdue_days_max_90d;
    if (od >= 60) seed[id] = Math.min(1, 0.6 + od / 300);
  });

  const { rank } = riskDiffusion(nodes, edges, seed, opts);
  nodes.forEach((id) => {
    const row = byId.get(id);
    if (!row) return;
    row.features.contagion_rank = rank[id] ?? null;
    row.features.contagion_is_seed = seed[id] ? 1 : 0;
    row.sources.contagion_rank = 'internal';
    row.sources.contagion_is_seed = 'internal';
  });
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
  /* 派生统计量。判定阈值不在这里——「z 越 2.0 且持续 8 天算上台阶」是消费方的判断，
     本平台只交付统计量。持续天数的参考阈值烘在列名里。 */
  { key: 'balance_zscore_30d', name: '日均余额 z 值', from: 'lake_txn_daily', how: '近 30 天均值相对 90 天基线' },
  { key: 'balance_persist_days_z2', name: '余额越阈持续天数', from: 'lake_txn_daily', how: 'z>2 的最长连续天数' },
  { key: 'outflow_zscore_14d', name: '出账 z 值', from: 'lake_txn_daily', how: '近 14 天均值相对 90 天基线' },
  { key: 'outflow_persist_days_z25', name: '出账越阈持续天数', from: 'lake_txn_daily', how: 'z>2.5 的最长连续天数' },
  { key: 'contagion_rank', name: '担保圈传导风险值', from: 'lake_relations', how: '迭代至收敛' },
  { key: 'contagion_is_seed', name: '是否传导种子', from: 'lake_repayment', how: '最长逾期越 60 天' },
  { key: 'news_negative_cnt_30d', name: '负面舆情条数', from: 'lake_news', how: '情感分越阈计数' },
  { key: 'news_sentiment_min_30d', name: '最负面情感分', from: 'lake_news', how: '窗口最小值' },
  { key: 'exposure_used_ratio', name: '用信占授信比例', from: 'lake_customers', how: '用信 / 授信' },
  { key: 'guarantee_out_ratio', name: '对外担保占授信比例', from: 'lake_customers', how: '担保 / 授信' },
  { key: 'peer_debt_level_bin', name: '他行共债水平', from: '隐私计算（联邦）', how: '只返回 1~5 分箱', federated: true },
  { key: 'tax_invoice_yoy_bin', name: '税务开票同比', from: '隐私计算（联邦）', how: '只返回 1~5 分箱', federated: true },
];
