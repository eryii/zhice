/* 工小数 · 模型层
 *
 * 这一层的职责是「从特征算出分数和理由」，不产文字。
 * 刻意不用大模型：表格数据上的排序与异常检测，评分卡和统计方法
 * 又准、又便宜、又能对监管交代 reason code；大模型的位置在后面——
 * 解释这里给出的分与理由、组织依据、生成话术、过合规。
 *
 * 三类模型各自对应一类场景：
 *   scorecard  分箱评分卡   → 劣变评分、商机评分（银行最主流，天然可解释）
 *   anomaly    时序异常检测 → 资金异动、日均上台阶
 *   diffusion  图风险传导   → 担保圈传导（关系图上的风险扩散）
 */

/* ============================================================
 * 一、分箱评分卡
 *
 * score = Σ WOE(binned x_i) × w_i，再过 logistic 得概率。
 * WOE = ln( (坏样本占比) / (好样本占比) )，是银行评分卡的标准做法：
 * 分箱把非线性和异常值一起吃掉，权重可审计，reason code 直接由
 * |WOE × w| 排序得到——每条线索都能回答"为什么是它"。
 * ============================================================ */

/** 把数值落到分箱下标：bins 是升序切点，返回 0..bins.length */
export function binIndex(value, bins) {
  if (value == null || Number.isNaN(value)) return 0;
  let i = 0;
  while (i < bins.length && value >= bins[i]) i++;
  return i;
}

/**
 * @param {object} features   { 特征名: 数值 }
 * @param {object} card       { intercept, items: [{ key, name, bins, woe, weight, higherIsWorse }] }
 * @returns {{ score, prob, contributions, reasons }}
 */
export function scorecard(features, card) {
  let sum = card.intercept || 0;
  const contributions = [];

  card.items.forEach((it) => {
    const raw = features[it.key];
    const bi = binIndex(raw, it.bins);
    const woe = it.woe[bi] ?? 0;
    const contrib = woe * it.weight;
    sum += contrib;
    contributions.push({
      key: it.key,
      name: it.name,
      raw,
      bin: bi,
      binLabel: binLabel(it.bins, bi, it.unit),
      woe: round(woe, 3),
      weight: it.weight,
      contribution: round(contrib, 4),
      source: it.source || 'internal',
    });
  });

  const prob = 1 / (1 + Math.exp(-sum));
  // 只有推高分数的特征才配当理由——把风险往下拉的不是"命中原因"
  const reasons = contributions
    .filter((c) => c.contribution > 0.02)
    .sort((a, b) => b.contribution - a.contribution)
    .slice(0, 4);

  return {
    score: round(prob * 100, 1),
    prob: round(prob, 4),
    logit: round(sum, 4),
    contributions: contributions.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution)),
    reasons,
  };
}

function binLabel(bins, i, unit = '') {
  const u = unit || '';
  if (i === 0) return `< ${bins[0]}${u}`;
  if (i === bins.length) return `≥ ${bins[bins.length - 1]}${u}`;
  return `${bins[i - 1]} ~ ${bins[i]}${u}`;
}

/* ============================================================
 * 二、时序异常检测
 *
 * 用基线窗口的均值和标准差算 robust z-score，要求越阈值并且
 * 连续若干天成立——单点跳变多半是噪声，持续偏移才是信号。
 * 另外接受一个排除条件（比如"这段上涨是放款到账造成的"），
 * 这正是"多数据对比"才能去掉的误报。
 * ============================================================ */

/**
 * @param {Array<{dt:string, value:number, exclude?:boolean}>} series 按日期升序
 * @param {object} opts { baselineDays, recentDays, z, minPersistDays, direction }
 */
export function anomalyDetect(series, opts = {}) {
  const {
    baselineDays = 90, recentDays = 30, z: zThresh = 2.0,
    minPersistDays = 5, direction = 'up',
  } = opts;

  if (series.length < baselineDays + recentDays) {
    return { hit: false, reason: '样本不足', n: series.length };
  }

  const baseline = series.slice(-(baselineDays + recentDays), -recentDays);
  const recent = series.slice(-recentDays);

  const bVals = baseline.map((d) => d.value);
  const mean = avg(bVals);
  const sd = std(bVals, mean);
  if (sd < 1e-9) return { hit: false, reason: '基线无波动' };

  const rMean = avg(recent.map((d) => d.value));
  const zScore = (rMean - mean) / sd;

  // 连续多少天越阈
  let persist = 0;
  let maxPersist = 0;
  recent.forEach((d) => {
    const dz = (d.value - mean) / sd;
    const over = direction === 'up' ? dz > zThresh : dz < -zThresh;
    if (over) { persist++; maxPersist = Math.max(maxPersist, persist); } else persist = 0;
  });

  // 排除项：比如日均上台阶其实是放款到账造成的，不算商机
  const excludedDays = recent.filter((d) => d.exclude).length;
  const excludedRatio = excludedDays / recent.length;

  const passZ = direction === 'up' ? zScore > zThresh : zScore < -zThresh;
  const hit = passZ && maxPersist >= minPersistDays && excludedRatio < 0.3;

  return {
    hit,
    z: round(zScore, 2),
    baselineMean: round(mean, 1),
    recentMean: round(rMean, 1),
    changePct: mean === 0 ? null : round(((rMean - mean) / Math.abs(mean)) * 100, 1),
    persistDays: maxPersist,
    excludedDays,
    reason: hit ? '持续偏移越阈'
      : !passZ ? `z=${round(zScore, 2)} 未越 ${zThresh}`
        : maxPersist < minPersistDays ? `仅持续 ${maxPersist} 天，未达 ${minPersistDays} 天`
          : '偏移由放款到账造成，已排除',
  };
}

/* 三、图风险传导 —— 算子已挪到 core/lake/graph.js（特征工程也要用它）。
   这里再导出一次，既有调用方不受影响。 */
export { riskDiffusion } from '../../core/lake/graph.js';


/* ============================================================
 * 模型评估：KS 与 AUC
 * 有表现期标签才算得出来——这两个指标是银行看模型的第一眼
 * ============================================================ */
export function evaluate(scored) {
  // scored: [{ score, bad: boolean }]
  const rows = scored.filter((r) => r.bad != null).sort((a, b) => b.score - a.score);
  const P = rows.filter((r) => r.bad).length;
  const N = rows.length - P;
  if (!P || !N) return { ks: null, auc: null, samples: rows.length, badRate: null };

  let tp = 0;
  let fp = 0;
  let ks = 0;
  let auc = 0;
  let prevFpr = 0;
  let prevTpr = 0;

  rows.forEach((r) => {
    if (r.bad) tp++; else fp++;
    const tpr = tp / P;
    const fpr = fp / N;
    ks = Math.max(ks, Math.abs(tpr - fpr));
    auc += ((fpr - prevFpr) * (tpr + prevTpr)) / 2;
    prevFpr = fpr;
    prevTpr = tpr;
  });

  return {
    ks: round(ks, 4),
    auc: round(auc, 4),
    samples: rows.length,
    badRate: round(P / rows.length, 4),
  };
}

/* ---------- 小工具 ---------- */
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const std = (a, m) => (a.length ? Math.sqrt(avg(a.map((v) => (v - m) ** 2))) : 0);
const round = (v, d) => (v == null || Number.isNaN(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
export { round, avg, std };
