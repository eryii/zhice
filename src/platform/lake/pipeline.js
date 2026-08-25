/* 工小数 · 打分作业
 *
 * 特征表 → 三类模型 → 线索候选。跑完把 KS/AUC 写回模型登记表。
 * 这一步的产出（score / reason_codes / features 快照）会一路带到工单和 Trace 上，
 * 所以工单里那句"为什么是它"是有出处的，不是大模型编的。
 */
import { scorecard, anomalyDetect, riskDiffusion, evaluate, round } from './models.js';
import { SCORECARDS, ANOMALY_MODELS, GRAPH_MODELS } from '../../core/lake/modelConfig.js';

const D = 86400e3;
const levelOf = (s) => (s >= 85 ? '红' : s >= 70 ? '橙' : s >= 55 ? '黄' : '绿');

/**
 * @param {object} input
 *   customers  客户主数据
 *   featureRows lake_features 行 [{customer_id, features, sources, label_bad}]
 *   facts      原始事实（异常检测要用逐日序列）
 *   relations  关系边（图传导要用）
 * @returns {{ leads, modelRuns }}
 */
export function runScoring({ customers, featureRows, facts, relations, now = Date.now() }) {
  const featMap = new Map(featureRows.map((r) => [r.customer_id, r]));
  const custMap = new Map(customers.map((c) => [c.id, c]));
  const leads = [];
  const modelRuns = [];

  /* ============================================================
   * 1. 评分卡
   * ============================================================ */
  Object.values(SCORECARDS).forEach((card) => {
    const scored = [];

    featureRows.forEach((row) => {
      const c = custMap.get(row.customer_id);
      if (!c) return;
      // 商机卡只看有经营活动的，劣变卡只看有用信的
      const isRisk = card.scenes.some((s) => s.startsWith('RK'));
      if (isRisk && !(Number(c.used) > 0)) return;
      if (!isRisk && !(row.features.bal_avg_30d > 0)) return;

      const out = scorecard(row.features, card);
      scored.push({ id: row.customer_id, ...out, bad: row[card.label || 'label_bad'] });
    });

    const metrics = evaluate(scored);
    modelRuns.push({
      id: card.id, name: card.name, kind: 'scorecard', version: card.version,
      scene_codes: card.scenes, config: { threshold: card.threshold, items: card.items.length },
      metrics: { ...metrics, label: card.label || 'label_bad' },
      trained_at: new Date(now).toISOString(), status: 'active',
    });

    scored
      .filter((s) => s.score >= card.threshold)
      .sort((a, b) => b.score - a.score)
      .slice(0, 60)
      .forEach((s, i) => {
        const c = custMap.get(s.id);
        const scene = card.scenes[0];
        const reasons = s.reasons.map((x) => `${x.name}：${x.binLabel}`);
        leads.push({
          id: `LEAD-${card.id.slice(0, 4).toUpperCase()}-${String(i + 1).padStart(4, '0')}`,
          source: 'model',
          scene_code: scene,
          customer_id: s.id,
          level: levelOf(s.score),
          title: buildTitle(card, c, s),
          detail: buildDetail(card, c, s),
          occurred_at: new Date(now - i * 900e3).toISOString(),
          consumed: false,
          score: s.score,
          reason_codes: reasons,
          model: card.id,
          model_version: card.version,
          features: pickFeatures(featMap.get(s.id), s.contributions),
          payload: {},
        });
      });
  });

  /* ============================================================
   * 2. 异常检测
   * ============================================================ */
  const txnByCust = new Map();
  facts.txn.forEach((t) => {
    if (!txnByCust.has(t.customer_id)) txnByCust.set(t.customer_id, []);
    txnByCust.get(t.customer_id).push(t);
  });

  Object.values(ANOMALY_MODELS).forEach((m) => {
    let hits = 0;
    let evaluated = 0;

    customers.forEach((c) => {
      const rows = (txnByCust.get(c.id) || []).slice().sort((a, b) => new Date(a.dt) - new Date(b.dt));
      if (!rows.length) return;
      evaluated++;
      const series = rows.map((t) => ({
        dt: t.dt,
        value: Number(t[m.field]) || 0,
        exclude: m.excludeBy ? !!t[m.excludeBy] : false,
      }));
      const res = anomalyDetect(series, m.opts);
      if (!res.hit) return;
      hits++;

      const scene = m.scenes[0];
      leads.push({
        id: `LEAD-${m.id.replace(/_detector$/, '').toUpperCase()}-${c.id}`,
        source: 'model',
        scene_code: scene,
        customer_id: c.id,
        level: res.z > 3 ? '橙' : '绿',
        title: `${c.name}${m.name.replace('检测', '')}：近 30 日均 ${res.recentMean} 万，环比 ${res.changePct > 0 ? '+' : ''}${res.changePct}%`,
        detail: `基线 90 日均 ${res.baselineMean} 万，近 30 日均 ${res.recentMean} 万，z=${res.z}，持续 ${res.persistDays} 天越阈；已排除放款到账干扰（命中 ${res.excludedDays} 天）。`,
        occurred_at: new Date(now - hits * 1200e3).toISOString(),
        consumed: false,
        // 饱和曲线而不是线性截断，否则 z 稍大就全挤在 99 分
        score: round(50 + 45 * (1 - Math.exp(-Math.abs(res.z) / 4)), 1),
        reason_codes: [
          `z-score ${res.z} 越阈 ${m.opts.z}`,
          `持续 ${res.persistDays} 天（要求 ≥ ${m.opts.minPersistDays}）`,
          `环比 ${res.changePct}%`,
        ],
        model: m.id,
        model_version: m.version,
        features: {
          baseline_mean: res.baselineMean,
          recent_mean: res.recentMean,
          z: res.z,
          persist_days: res.persistDays,
          excluded_days: res.excludedDays,
        },
        payload: {},
      });
    });

    modelRuns.push({
      id: m.id, name: m.name, kind: 'anomaly', version: m.version,
      scene_codes: m.scenes, config: m.opts,
      metrics: { evaluated, hits, hitRate: evaluated ? round(hits / evaluated, 4) : 0 },
      trained_at: new Date(now).toISOString(), status: 'active',
    });
  });

  /* ============================================================
   * 3. 图风险传导
   * ============================================================ */
  Object.values(GRAPH_MODELS).forEach((m) => {
    const edges = relations
      .filter((e) => m.edgeTypes.includes(e.type))
      .map((e) => ({ a: e.a, b: e.b, weight: Number(e.amount) || 1000 }));
    const nodes = Array.from(new Set(edges.flatMap((e) => [e.a, e.b])));

    // 种子 = 各主体自身风险（用劣变评分卡的分数归一化）
    const seed = {};
    nodes.forEach((id) => {
      const row = featMap.get(id);
      if (!row) return;
      const c = custMap.get(id);
      if (!c || !(Number(c.used) > 0)) return;
      const s = scorecard(row.features, SCORECARDS.rk07_decay);
      if (s.score >= 60) seed[id] = s.score / 100;
    });

    const { rank, iterations, paths } = riskDiffusion(nodes, edges, seed, m.opts);

    let hits = 0;
    Object.entries(rank)
      .filter(([id, v]) => v >= m.threshold && !seed[id]) // 自身就是风险源的不重复出线索
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .forEach(([id, v], i) => {
        const c = custMap.get(id);
        if (!c) return;
        hits++;
        const inPath = paths.filter((p) => p.via === id || p.to === id);
        const srcName = inPath.length ? (custMap.get(inPath[0].from) || {}).name : '圈内主体';
        leads.push({
          id: `LEAD-${m.id.toUpperCase()}-${id}`,
          source: 'model',
          scene_code: m.scenes[0],
          customer_id: id,
          level: v > 0.6 ? '橙' : '黄',
          title: `${c.name}处于风险担保圈，传导风险 ${round(v * 100, 1)} 分`,
          detail: `以 ${srcName} 为风险源沿担保链扩散（α=${m.opts.alpha}，${iterations} 轮收敛），${c.name} 承接的传导风险为 ${round(v * 100, 1)} 分，需核查代偿能力。`,
          occurred_at: new Date(now - i * 1500e3).toISOString(),
          consumed: false,
          score: round(v * 100, 1),
          reason_codes: [
            `传导风险 ${round(v * 100, 1)} 分（阈值 ${m.threshold * 100}）`,
            `风险源：${srcName}`,
            `圈内主体 ${nodes.length} 家`,
          ],
          model: m.id,
          model_version: m.version,
          features: { contagion_rank: v, circle_size: nodes.length, seeds: Object.keys(seed).length },
          payload: {},
        });
      });

    modelRuns.push({
      id: m.id, name: m.name, kind: 'graph', version: m.version,
      scene_codes: m.scenes,
      config: { ...m.opts, threshold: m.threshold, edgeTypes: m.edgeTypes },
      metrics: {
        nodes: nodes.length, edges: edges.length,
        seeds: Object.keys(seed).length, iterations, hits,
      },
      trained_at: new Date(now).toISOString(), status: 'active',
    });
  });

  return { leads, modelRuns };
}

/* ---------- 文案合成：只组织事实，不做判断（判断是模型给的） ---------- */
function buildTitle(card, c, s) {
  const top = s.reasons[0];
  if (card.scenes[0].startsWith('RK')) {
    return `${c.name}劣变评分 ${s.score} 分${top ? `，主因${top.name}` : ''}`;
  }
  return `${c.name}商机评分 ${s.score} 分${top ? `，${top.name}${top.binLabel}` : ''}`;
}

function buildDetail(card, c, s) {
  const lines = s.reasons.map((x) => `${x.name} ${x.binLabel}（贡献 ${x.contribution > 0 ? '+' : ''}${x.contribution}${x.source === 'federated' ? '，联邦特征' : ''}）`);
  return `${card.name} v${card.version} 打分 ${s.score}（阈值 ${card.threshold}）。主要贡献：${lines.join('；')}。`;
}

function pickFeatures(row, contributions) {
  if (!row) return {};
  const out = {};
  contributions.slice(0, 6).forEach((c) => { out[c.key] = c.raw; });
  return out;
}
