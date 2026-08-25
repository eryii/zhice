/* 工小策 · 客户关系图谱
 *
 * 布局用确定性的同心环而不是力导向：演示场合每次打开位置必须一致，
 * 讲"担保圈A 这五家"时手指指的位置不能变。入场动画从中心展开，
 * 边先长出来再落节点，读起来就是"从这个客户出发查一圈"。
 */
import { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { useMotionPrefs } from '../shell/MotionProvider.jsx';
import { store } from '../core/store.js';
import { graphQuery } from '../core/ports.js';
import { fmtMoney } from '../core/format.js';

export const EDGE_STYLE = {
  guarantee: { color: 'var(--series-2)', name: '担保' },
  equity: { color: 'var(--series-1)', name: '股权' },
  supply: { color: 'var(--series-3)', name: '供应链' },
  txn: { color: 'var(--series-4)', name: '交易' },
  person: { color: 'var(--series-5)', name: '人员' },
};

/* 边标签落点：在几个候选位置里挑一个离所有节点名字最远的。
 * 不这么做的话，竖直的边会把标签正好压在中心节点的名字上，
 * 而向上的边又会压到外圈节点的名字——单一的固定偏移量顾此失彼。 */
function labelSpot(e, pa, pb, nameAnchors) {
  const dx = pb[0] - pa[0];
  const dy = pb[1] - pa[1];
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;

  const candidates = [];
  [0.5, 0.36, 0.64].forEach((t) => {
    [10, -10].forEach((off) => {
      candidates.push([pa[0] + dx * t + nx * off, pa[1] + dy * t + ny * off]);
    });
  });

  let best = candidates[0];
  let bestScore = -Infinity;
  candidates.forEach((c) => {
    // 文字是横向铺开的，横向重叠比纵向更致命，所以给 x 方向的距离降权
    const score = Math.min(...nameAnchors.map(
      ([ax, ay]) => Math.hypot((c[0] - ax) * 0.45, c[1] - ay),
    ));
    if (score > bestScore) { bestScore = score; best = c; }
  });
  return best;
}

export function RelationGraph({ centerId, depth = 1, types = null, onSelect, height = 420, highlight = [] }) {
  const [hover, setHover] = useState(null);
  const { enabled, dur } = useMotionPrefs();

  // 图谱查询是端口调用，接上图库后就是一次网络往返，只能异步取。
  // types 是调用方每次渲染新建的数组，直接进依赖会无限重取，所以按内容比。
  const typeKey = types ? types.join(',') : '';
  const [graph, setGraph] = useState({ nodes: [centerId], edges: [] });
  useEffect(() => {
    let alive = true;
    graphQuery(centerId, typeKey ? typeKey.split(',') : null, depth)
      .then((g) => { if (alive) setGraph(g); })
      .catch(() => { if (alive) setGraph({ nodes: [centerId], edges: [] }); });
    return () => { alive = false; };
  }, [centerId, typeKey, depth]);
  const { nodes, edges } = graph;
  const W = 660;
  const H = height;
  const cx = W / 2;
  const cy = H / 2;

  // 分环：直连的一圈，二度的一圈
  const direct = new Set();
  edges.forEach((e) => {
    if (e.a === centerId) direct.add(e.b);
    if (e.b === centerId) direct.add(e.a);
  });
  const ring1 = [];
  const ring2 = [];
  nodes.forEach((n) => {
    if (n === centerId) return;
    (direct.has(n) ? ring1 : ring2).push(n);
  });

  const pos = { [centerId]: [cx, cy] };
  ring1.forEach((n, i) => {
    const ang = (i / Math.max(ring1.length, 1)) * Math.PI * 2 - Math.PI / 2;
    pos[n] = [cx + Math.cos(ang) * 138, cy + Math.sin(ang) * 108];
  });
  ring2.forEach((n, i) => {
    const ang = (i / Math.max(ring2.length, 1)) * Math.PI * 2 - Math.PI / 3;
    pos[n] = [cx + Math.cos(ang) * 258, cy + Math.sin(ang) * 176];
  });

  const isDim = (id) => hover && hover !== id && !isNeighbor(hover, id);
  function isNeighbor(a, b) {
    return edges.some((e) => (e.a === a && e.b === b) || (e.b === a && e.a === b));
  }

  // 每个节点的名字都画在圆下方，这些位置是边标签必须避开的"已占用区"
  const nameAnchors = nodes
    .filter((n) => pos[n])
    .map((n) => [pos[n][0], pos[n][1] + (n === centerId ? 27 : 19) + 15]);

  return (
    <div style={{ position: 'relative' }}>
      <svg className="graph-canvas" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="客户关系图谱">
        {/* 边 */}
        {edges.map((e, i) => {
          const pa = pos[e.a];
          const pb = pos[e.b];
          if (!pa || !pb) return null;
          const st = EDGE_STYLE[e.type] || { color: 'var(--line-2)', name: '关联' };
          const dim = hover && hover !== e.a && hover !== e.b;
          const [mx, my] = labelSpot(e, pa, pb, nameAnchors);
          return (
            <g key={`${e.a}-${e.b}-${e.type}`}>
              <motion.line
                className="graph-edge"
                x1={pa[0]} y1={pa[1]} x2={pb[0]} y2={pb[1]}
                stroke={st.color}
                strokeWidth={e.mutual ? 2.5 : 1.5}
                strokeOpacity={dim ? 0.18 : 0.8}
                initial={enabled ? { pathLength: 0, opacity: 0 } : false}
                animate={{ pathLength: 1, opacity: 1 }}
                transition={{ duration: dur(0.5), delay: dur(i * 0.03), ease: 'easeOut' }}
              />
              <text className="graph-edge-label" x={mx} y={my - 5} textAnchor="middle"
                opacity={dim ? 0.2 : 1}>{e.label}</text>
            </g>
          );
        })}

        {/* 节点 */}
        {nodes.map((id, i) => {
          const c = store.customer(id);
          if (!c || !pos[id]) return null;
          const [x, y] = pos[id];
          const isCenter = id === centerId;
          const risky = c.tags.includes('关注类')
            || store.ordersOf(id).some((o) => o.engine === 'rk' && ['NEW', 'WORKING', 'ESCALATED'].includes(o.status));
          const flagged = highlight.includes(id);
          const r = isCenter ? 27 : 19;
          const fill = isCenter ? 'var(--brand)' : risky ? 'var(--status-critical)' : 'var(--surface-1)';
          const stroke = isCenter ? 'var(--brand)' : risky ? 'var(--status-critical)' : 'var(--line-2)';
          const name = c.name.length > 9 ? `${c.name.slice(0, 9)}…` : c.name;

          return (
            <motion.g
              key={id}
              className="graph-node"
              opacity={isDim(id) ? 0.25 : 1}
              onMouseEnter={() => setHover(id)}
              onMouseLeave={() => setHover(null)}
              onClick={() => onSelect && onSelect(id)}
              initial={enabled ? { scale: 0, opacity: 0 } : false}
              animate={{ scale: 1, opacity: isDim(id) ? 0.25 : 1 }}
              transition={{ duration: dur(0.45), delay: dur(0.15 + i * 0.045), ease: [0.22, 1, 0.36, 1] }}
              style={{ transformOrigin: `${x}px ${y}px` }}
            >
              {flagged && (
                <motion.circle
                  cx={x} cy={y} r={r + 6}
                  fill="none" stroke="var(--status-warning)" strokeWidth="2"
                  animate={enabled ? { opacity: [0.9, 0.25, 0.9], r: [r + 5, r + 9, r + 5] } : { opacity: 0.7 }}
                  transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
                />
              )}
              <circle cx={x} cy={y} r={r} fill={fill} stroke={stroke} strokeWidth="2" />
              <text x={x} y={y + 4} textAnchor="middle"
                style={{ fontSize: isCenter ? 13 : 11, fill: (isCenter || risky) ? '#fff' : 'var(--ink-2)', fontWeight: 600 }}>
                {c.type === '个人' ? '个人' : c.name.slice(0, 2)}
              </text>
              <text className="node-name" x={x} y={y + r + 15} textAnchor="middle">{name}</text>
            </motion.g>
          );
        })}
      </svg>

      <div className="viz-legend">
        {Object.entries(EDGE_STYLE)
          .filter(([k]) => !types || types.includes(k))
          .map(([k, v]) => (
            <span key={k}>
              <span className="swatch" style={{ background: v.color }} />
              {v.name}
            </span>
          ))}
        <span style={{ marginLeft: 'auto', color: 'var(--ink-3)' }}>
          共 {nodes.length} 个主体（{depth} 度）
        </span>
      </div>

      {hover && (() => {
        const c = store.customer(hover);
        if (!c) return null;
        return (
          <div style={{
            position: 'absolute', left: 12, bottom: 42,
            background: 'var(--surface-1)', border: '1px solid var(--line-2)',
            borderRadius: 8, padding: '8px 11px', fontSize: 12,
            boxShadow: 'var(--shadow-2)', pointerEvents: 'none', maxWidth: 260,
          }}>
            <div style={{ fontWeight: 650, marginBottom: 2 }}>{c.name}</div>
            <div className="muted">
              {c.type} · {c.industry} · 评级 {c.rating}
              <br />
              用信 {fmtMoney(c.exposure.used)} · 对外担保 {fmtMoney(c.exposure.guarantee)}
            </div>
          </div>
        );
      })()}
    </div>
  );
}
