/* 工小策 · 原始事实层造数
 *
 * 生成的是数据湖真正会给的东西：逐日流水、还款记录、押品估值、
 * 工商司法条目、舆情原文。**没有哪张表直接说"这是条线索"**——
 * 线索得靠后面的特征工程和模型算出来。
 *
 * 造数时给每户埋一个隐藏的"真实状态"（健康 / 劣变中 / 商机中），
 * 事实数据按这个状态生成，表现期标签也由它决定。
 * 模型事先看不到这个状态，只能从特征里学——这样 KS / AUC 才是真的。
 */

function rng(seed = 20260807) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
const pick = (arr, r) => arr[Math.floor(r() * arr.length)];
const dstr = (t) => new Date(t).toISOString().slice(0, 10);
const D = 86400e3;

/* 客户的隐藏真实状态——事实数据据此生成，模型看不到 */
const STATE = { HEALTHY: 'healthy', DECAYING: 'decaying', OPPORTUNITY: 'opportunity' };

/** 锚点客户强制指定状态，保证演示剧本里的那几家表现符合预期 */
const ANCHOR_STATE = {
  C050: STATE.DECAYING,      // 天顺纺织：逾期劣变
  C001: STATE.DECAYING,      // 宏远建设：被执行 + 担保圈风险源
  C060: STATE.DECAYING,      // 海川置地：押品价值下调
  C005: STATE.DECAYING,      // 华宇纸业：涉诉
  C020: STATE.OPPORTUNITY,   // 中核装备：结算沉淀上台阶（MK-06 主角）
  C010: STATE.OPPORTUNITY,   // 星辰控股：再融资窗口
  C022: STATE.OPPORTUNITY,
};

const REPAY_SRC = ['经营回款', '股东借款', '变卖资产', '其他'];
const FILING_TYPES = [
  { type: '行政处罚', sev: 2 }, { type: '司法', sev: 4 },
  { type: '工商变更', sev: 1 }, { type: '失信', sev: 5 }, { type: '股权冻结', sev: 4 },
];
const NEWS_SOURCES = ['财新', '证券时报', '地方日报', '行业媒体', '法院公告'];

/**
 * @param {Array} customers  lake_customers 行
 * @param {object} opts { days, seed, now }
 */
export function generateFacts(customers, { days = 180, seed = 20260807, now = Date.now() } = {}) {
  const r = rng(seed);
  const out = { txn: [], repayment: [], collateral: [], filings: [], news: [], states: {}, labels: {} };
  const today = new Date(now).setHours(0, 0, 0, 0);

  customers.forEach((c) => {
    // 未开户 / 个人客户不产生对公流水
    const active = c.credit > 0 || c.used > 0;
    let state = ANCHOR_STATE[c.id];
    if (!state) {
      const p = r();
      state = p < 0.12 ? STATE.DECAYING : p < 0.28 ? STATE.OPPORTUNITY : STATE.HEALTHY;
    }
    out.states[c.id] = state;

    /* 表现期标签：未来 90 天的真实结果。
     * 关键——**用隐藏状态随机抽样生成，不是当前特征的函数**。
     * 早先版本直接拿 overdue_days 和 filing_severity 拼标签，而这两个又是
     * 评分卡的入参，等于把答案喂进了模型，KS 直接冲到 0.99——典型的标签泄漏。
     * 现在同一状态下的客户有的会坏有的不会，模型只能从特征里学相关性。 */
    const badP = state === STATE.DECAYING ? 0.62 : state === STATE.HEALTHY ? 0.035 : 0.015;
    const oppP = state === STATE.OPPORTUNITY ? 0.55 : state === STATE.HEALTHY ? 0.08 : 0.02;
    out.labels[c.id] = { bad: r() < badP, opp: r() < oppP };

    /* ---------- 逐日流水 ---------- */
    if (active) {
      const base = Math.max(20, (Number(c.used) || 500) * (0.04 + r() * 0.06));
      // 商机户在最后 ~40 天抬一个台阶；劣变户余额缓慢走低
      const stepStart = days - Math.floor(30 + r() * 20);
      const stepMul = 1.5 + r() * 1.2;
      const loanDay = Math.floor(r() * days); // 某天有放款到账，用来制造"假上台阶"的干扰
      // 约 8% 的客户在最近两周发生资金搬家（大额持续净流出）——MK-10 挽留场景的信号源
      const fleeing = r() < 0.08;
      const fleeStart = days - 14;

      for (let d = days - 1; d >= 0; d--) {
        const idx = days - 1 - d;
        const dt = dstr(today - d * D);
        let level = base;
        if (state === STATE.OPPORTUNITY && idx >= stepStart) level = base * stepMul;
        if (state === STATE.DECAYING) level = base * (1 - 0.35 * (idx / days));

        const noise = 1 + (r() - 0.5) * 0.22;
        const balance = Math.max(1, level * noise);
        const isLoanIn = idx === loanDay && state === STATE.HEALTHY && r() > 0.5;
        const inflow = Math.max(0, balance * (0.15 + r() * 0.3)) + (isLoanIn ? base * 3 : 0);
        let outflow = Math.max(0, balance * (0.12 + r() * 0.3));
        if (fleeing && idx >= fleeStart) outflow *= 3.2 + r() * 1.5;

        out.txn.push({
          customer_id: c.id,
          dt,
          inflow: Math.round(inflow * 10) / 10,
          outflow: Math.round(outflow * 10) / 10,
          balance_eod: Math.round(balance * 10) / 10,
          is_loan_in: isLoanIn,
        });
      }
    }

    /* ---------- 还款记录（每月一期） ---------- */
    if (Number(c.used) > 0) {
      const periods = Math.floor(days / 30);
      for (let m = periods; m >= 1; m--) {
        const due = today - m * 30 * D;
        const dueAmt = Math.round((Number(c.used) / 24) * 10) / 10;
        // 劣变户越靠近现在，逾期越长、还款来源越偏离经营回款
        const nearness = 1 - (m - 1) / Math.max(periods, 1);
        let overdue = 0;
        let src = '经营回款';
        if (state === STATE.DECAYING) {
          overdue = Math.round(nearness * (20 + r() * 60));
          src = nearness > 0.6 ? (r() > 0.35 ? '股东借款' : '变卖资产')
            : (r() > 0.6 ? '股东借款' : '经营回款');
        } else if (r() > 0.93) {
          overdue = Math.round(r() * 12);
          src = pick(REPAY_SRC, r);
        }
        out.repayment.push({
          customer_id: c.id,
          due_date: dstr(due),
          due_amt: dueAmt,
          paid_amt: overdue > 60 ? Math.round(dueAmt * 0.4 * 10) / 10 : dueAmt,
          paid_date: dstr(due + overdue * D),
          overdue_days: overdue,
          source: src,
        });
      }
    }

    /* ---------- 押品估值（每 60 天一次） ---------- */
    if (Number(c.used) > 3000 && r() > 0.45) {
      const nameBase = ['厂房', '商业广场', '写字楼', '土地使用权', '设备'];
      const cname = `${c.name.slice(0, 4)}${pick(nameBase, r)}`;
      let value = Number(c.used) * (1.3 + r() * 0.8);
      for (let k = Math.floor(days / 60); k >= 0; k--) {
        const drop = state === STATE.DECAYING ? 1 - (0.06 + r() * 0.12) : 1 + (r() - 0.45) * 0.06;
        value *= drop;
        out.collateral.push({
          customer_id: c.id,
          collateral_id: `${c.id}-CL1`,
          name: cname,
          valuation_date: dstr(today - k * 60 * D),
          value: Math.round(value),
          ltv: Math.round((Number(c.used) / Math.max(value, 1)) * 1000) / 10,
          status: state === STATE.DECAYING && k === 0 && r() > 0.7 ? '查封' : '正常',
        });
      }
    }

    /* ---------- 工商 / 司法条目 ---------- */
    const filingCnt = state === STATE.DECAYING ? 1 + Math.floor(r() * 4) : (r() > 0.75 ? 1 : 0);
    for (let k = 0; k < filingCnt; k++) {
      const f = state === STATE.DECAYING
        ? pick([FILING_TYPES[1], FILING_TYPES[3], FILING_TYPES[4], FILING_TYPES[0]], r)
        : pick(FILING_TYPES, r);
      const ageDays = Math.floor(r() * (state === STATE.DECAYING ? 90 : days));
      out.filings.push({
        customer_id: c.id,
        filing_date: dstr(today - ageDays * D),
        type: f.type,
        title: `${c.name}${f.type}记录`,
        amount: Math.round(r() * 2500),
        severity: f.sev,
      });
    }

    /* ---------- 舆情 ---------- */
    const newsCnt = state === STATE.DECAYING ? 2 + Math.floor(r() * 4) : Math.floor(r() * 3);
    for (let k = 0; k < newsCnt; k++) {
      const neg = state === STATE.DECAYING ? r() > 0.25 : r() > 0.75;
      const ageDays = Math.floor(r() * (state === STATE.DECAYING ? 60 : days));
      out.news.push({
        customer_id: c.id,
        published_at: new Date(today - ageDays * D - Math.floor(r() * 20) * 3600e3).toISOString(),
        source: pick(NEWS_SOURCES, r),
        title: neg
          ? `${c.name}被曝${pick(['拖欠货款', '涉诉', '项目停工', '高管变动', '产能闲置'], r)}`
          : `${c.name}${pick(['中标新项目', '获政府补贴', '新增产线投产', '完成融资'], r)}`,
        sentiment: neg ? -(0.3 + r() * 0.7) : (0.2 + r() * 0.7),
        relevance: 0.4 + r() * 0.6,
      });
    }
  });

  // 数值精度收一收，避免 jsonb 里全是长小数
  out.news.forEach((n) => {
    n.sentiment = Math.round(n.sentiment * 100) / 100;
    n.relevance = Math.round(n.relevance * 100) / 100;
  });

  return out;
}

export { STATE, ANCHOR_STATE };
