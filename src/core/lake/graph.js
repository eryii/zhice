/* 图风险传导 —— 两个平台共用的算子
 *
 * 从 platform/lake/models.js 挪过来的，一个字没改。理由是它现在有两个使用方：
 * 特征工程要用它算出 contagion_rank 落成特征列，打分作业要用它出线索。
 * 重写一份的代价刚刚验证过——重启向量该归一化、传播按源节点出度归一、
 * 结果还要除以最大值，三处都写错了，算出来的 rank 是真值的四成。
 * 算子只该有一份。
 *
 * 这是**纯数学，不含业务判断**：α 与迭代上限是算子参数，
 * 「rank 越 0.25 出线索」那个阈值不在这里，它属于消费方。
 */

const round = (v, n = 2) => {
  if (v == null || Number.isNaN(v)) return null;
  const p = 10 ** n;
  return Math.round(v * p) / p;
};

/* ============================================================
 * 三、图风险传导
 *
 * r = α·r₀ + (1-α)·Wᵀ·r ，迭代到收敛。
 * r₀ 是各主体自身风险分（来自评分卡），W 是按担保金额归一化的边权重。
 * 和 PageRank 同构，区别是重启向量不是均匀分布而是"谁本来就有风险"，
 * 所以算出来的是"风险沿担保链传导后，每家实际承受多少"。
 * ============================================================ */

/**
 * @param {string[]} nodes
 * @param {Array<{a,b,weight}>} edges 无向（担保互保按双向算）
 * @param {object} seed  { customerId: 自身风险分 0~1 }
 * @param {object} opts  { alpha, iters, tol }
 */
export function riskDiffusion(nodes, edges, seed, opts = {}) {
  const { alpha = 0.35, iters = 50, tol = 1e-6 } = opts;
  const idx = new Map(nodes.map((n, i) => [n, i]));
  const n = nodes.length;
  if (!n) return { rank: {}, iterations: 0, paths: [] };

  // 出度归一化的邻接（无向图两个方向都建）
  const adj = Array.from({ length: n }, () => []);
  edges.forEach((e) => {
    const i = idx.get(e.a);
    const j = idx.get(e.b);
    if (i == null || j == null) return;
    const w = e.weight || 1;
    adj[i].push([j, w]);
    adj[j].push([i, w]);
  });
  const outSum = adj.map((lst) => lst.reduce((s, [, w]) => s + w, 0) || 1);

  const r0 = nodes.map((x) => seed[x] || 0);
  const s = r0.reduce((a, b) => a + b, 0) || 1;
  const restart = r0.map((v) => v / s);

  let r = restart.slice();
  let it = 0;
  for (; it < iters; it++) {
    const next = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      if (r[i] === 0) continue;
      adj[i].forEach(([j, w]) => { next[j] += ((1 - alpha) * r[i] * w) / outSum[i]; });
    }
    for (let i = 0; i < n; i++) next[i] += alpha * restart[i];
    const diff = next.reduce((acc, v, i) => acc + Math.abs(v - r[i]), 0);
    r = next;
    if (diff < tol) { it++; break; }
  }

  const max = Math.max(...r, 1e-9);
  const rank = {};
  nodes.forEach((x, i) => { rank[x] = round(r[i] / max, 4); });

  // 主要传导路径：从风险源出发按边权重贪心两跳，用来在工单里写"传导路径①②"
  const seeds = Object.keys(seed).filter((k) => seed[k] > 0);
  const paths = [];
  seeds.forEach((sd) => {
    const i = idx.get(sd);
    if (i == null) return;
    adj[i]
      .slice()
      .sort((x, y) => y[1] - x[1])
      .slice(0, 3)
      .forEach(([j, w]) => {
        const mid = nodes[j];
        const second = adj[j]
          .filter(([k2]) => nodes[k2] !== sd)
          .sort((x, y) => y[1] - x[1])[0];
        paths.push({
          from: sd,
          via: mid,
          to: second ? nodes[second[0]] : null,
          weight: w,
          transferred: rank[mid],
        });
      });
  });

  return { rank, iterations: it, paths: paths.sort((a, b) => b.transferred - a.transferred).slice(0, 4) };
}
