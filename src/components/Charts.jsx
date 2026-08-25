/* 工小策 · 轻量 SVG 图表
 *
 * 自绘而非引图表库的原因：全站只需要 4 种图形，但需要它们和关系图谱、
 * 甘特图共用同一套令牌与交互习惯。规则：
 *   · 单一坐标轴，永不双轴
 *   · 分类色按固定槽位取（营销=槽1 蓝 / 风控=槽2 橙），筛选不重新配色
 *   · 线宽 2px、圆点 ≥8px、柱端 4px 圆角并贴基线、相邻柱留 2px 表面缝
 *   · ≥2 条序列必带图例；悬停必有十字线与浮层
 *   · 网格与坐标轴保持退让，数据是主角
 */
import { useRef, useState, useCallback } from 'react';
import { motion } from 'motion/react';
import { useMotionPrefs } from '../shell/MotionProvider.jsx';

/* ---------- 共享浮层 ---------- */
function Tooltip({ x, y, title, rows }) {
  if (x == null) return null;
  const style = {
    left: Math.min(x + 14, window.innerWidth - 200),
    top: Math.max(y - 12, 8),
  };
  return (
    <div className="viz-tooltip" style={style}>
      {title && <div className="tt-title">{title}</div>}
      {rows.map((r, i) => (
        <div className="tt-row" key={i}>
          {r.color && <span className="swatch" style={{ background: r.color, width: 9, height: 9, borderRadius: 2, display: 'inline-block' }} />}
          <span>{r.label}</span>
          <span className="tt-val">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

function Legend({ series }) {
  if (series.length < 2) return null; // 单序列由标题点名，不需要图例框
  return (
    <div className="viz-legend">
      {series.map((s) => (
        <span key={s.name}>
          <span className="swatch" style={{ background: s.color }} />
          {s.name}
        </span>
      ))}
    </div>
  );
}

/* ============================================================
 * 折线图 —— 随时间变化
 * ============================================================ */
export function LineChart({ series, labels, height = 190, unit = '', formatValue }) {
  const [hover, setHover] = useState(null);
  const wrapRef = useRef(null);
  const { enabled, dur } = useMotionPrefs();

  const W = 660;
  const H = height;
  const pad = { t: 12, r: 12, b: 24, l: 34 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;

  const allValues = series.flatMap((s) => s.values);
  const rawMax = Math.max(...allValues, 1);
  const max = niceCeil(rawMax);
  const n = labels.length;
  const xAt = (i) => pad.l + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw);
  const yAt = (v) => pad.t + ih - (v / max) * ih;

  const ticks = [0, max / 2, max];
  const labelEvery = Math.ceil(n / 7);

  const onMove = useCallback((e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = ((e.clientX - rect.left) / rect.width) * W;
    const idx = Math.round(((rel - pad.l) / iw) * (n - 1));
    const i = Math.max(0, Math.min(n - 1, idx));
    setHover({ i, cx: e.clientX, cy: e.clientY });
  }, [n, iw]);

  const fmt = formatValue || ((v) => `${v}${unit}`);

  return (
    <div ref={wrapRef} style={{ position: 'relative' }}>
      <svg className="viz" viewBox={`0 0 ${W} ${H}`} role="img"
        onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid-line" x1={pad.l} x2={W - pad.r} y1={yAt(t)} y2={yAt(t)} />
            <text className="axis-label" x={pad.l - 7} y={yAt(t) + 3.5} textAnchor="end">{Math.round(t)}</text>
          </g>
        ))}

        {labels.map((l, i) => (i % labelEvery === 0 || i === n - 1) && (
          <text className="axis-label" key={i} x={xAt(i)} y={H - 7} textAnchor="middle">{l}</text>
        ))}

        {hover && (
          <line className="crosshair" x1={xAt(hover.i)} x2={xAt(hover.i)} y1={pad.t} y2={pad.t + ih} />
        )}

        {series.map((s, si) => {
          const d = s.values.map((v, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`).join(' ');
          return (
            <motion.path
              key={s.name}
              className="series-line"
              d={d}
              stroke={s.color}
              initial={enabled ? { pathLength: 0, opacity: 0 } : false}
              animate={{ pathLength: 1, opacity: 1 }}
              transition={{ duration: dur(0.75), delay: si * 0.1, ease: 'easeOut' }}
            />
          );
        })}

        {hover && series.map((s) => (
          <circle key={s.name} className="series-dot" r={4.5}
            cx={xAt(hover.i)} cy={yAt(s.values[hover.i])} fill={s.color} />
        ))}
      </svg>

      <Legend series={series} />

      {hover && (
        <Tooltip x={hover.cx} y={hover.cy} title={labels[hover.i]}
          rows={series.map((s) => ({ color: s.color, label: s.name, value: fmt(s.values[hover.i]) }))} />
      )}
    </div>
  );
}

/* ============================================================
 * 柱状图 —— 比较不同类别的量
 * ============================================================ */
export function BarChart({ items, height = 190, onBarClick, formatValue }) {
  const [hover, setHover] = useState(null);
  const { enabled, dur } = useMotionPrefs();

  const W = 660;
  const H = height;
  const pad = { t: 18, r: 8, b: 28, l: 8 };
  const ih = H - pad.t - pad.b;
  const n = items.length || 1;
  const slot = (W - pad.l - pad.r) / n;
  const barW = Math.min(46, slot - 8); // 相邻柱之间留出表面缝
  const max = niceCeil(Math.max(...items.map((d) => d.value), 1));
  const fmt = formatValue || ((v) => v);

  return (
    <div style={{ position: 'relative' }}>
      <svg className="viz" viewBox={`0 0 ${W} ${H}`} role="img">
        <line className="axis-line" x1={pad.l} x2={W - pad.r} y1={pad.t + ih} y2={pad.t + ih} />
        {items.map((d, i) => {
          const h = Math.max((d.value / max) * ih, 2);
          const x = pad.l + i * slot + (slot - barW) / 2;
          const y = pad.t + ih - h;
          return (
            <g key={d.label}
              onMouseEnter={(e) => setHover({ i, cx: e.clientX, cy: e.clientY })}
              onMouseMove={(e) => setHover({ i, cx: e.clientX, cy: e.clientY })}
              onMouseLeave={() => setHover(null)}
              onClick={() => onBarClick && onBarClick(d)}
              style={{ cursor: onBarClick ? 'pointer' : 'default' }}>
              {/* 命中区比柱本身宽，好点 */}
              <rect x={pad.l + i * slot} y={pad.t} width={slot} height={ih} fill="transparent" />
              <motion.rect
                className="bar"
                x={x} width={barW} rx={4}
                fill={d.color || 'var(--series-1)'}
                opacity={hover && hover.i !== i ? 0.45 : 1}
                initial={enabled ? { y: pad.t + ih, height: 0 } : false}
                animate={{ y, height: h }}
                transition={{ duration: dur(0.55), delay: i * 0.04, ease: [0.22, 1, 0.36, 1] }}
              />
              <text className="axis-label" x={x + barW / 2} y={y - 6} textAnchor="middle"
                style={{ fill: 'var(--ink-2)', fontWeight: 600 }}>{fmt(d.value)}</text>
              <text className="axis-label" x={x + barW / 2} y={H - 9} textAnchor="middle">{d.label}</text>
            </g>
          );
        })}
      </svg>
      {hover && (
        <Tooltip x={hover.cx} y={hover.cy} title={items[hover.i].tipTitle || items[hover.i].label}
          rows={[{ color: items[hover.i].color || 'var(--series-1)', label: items[hover.i].tip || '数量', value: fmt(items[hover.i].value) }]} />
      )}
    </div>
  );
}

/* ============================================================
 * 分组横条 —— 两个版本按维度对比（评测中心）
 * ============================================================ */
export function GroupedHBar({ rows, nameA, nameB, colorA = 'var(--series-1)', colorB = 'var(--series-2)', max = 100 }) {
  const { enabled, dur } = useMotionPrefs();
  const series = nameB ? [{ name: nameA, color: colorA }, { name: nameB, color: colorB }] : [{ name: nameA, color: colorA }];

  return (
    <div>
      {rows.map((r, i) => (
        <div key={r.label} style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', fontSize: 12.5, marginBottom: 4 }}>
            <span style={{ color: 'var(--ink-2)' }}>{r.label}</span>
            <span className="num" style={{ marginLeft: 'auto', fontWeight: 600 }}>
              {r.a}
              {r.b != null && (
                <span style={{ color: r.a >= r.b ? 'var(--status-good-text)' : 'var(--status-critical)', marginLeft: 6, fontSize: 11.5 }}>
                  {r.a >= r.b ? '▲' : '▼'}{Math.abs(r.a - r.b)}
                </span>
              )}
            </span>
          </div>
          {[['a', colorA], ['b', colorB]].map(([k, color]) => r[k] != null && (
            <div key={k} style={{ height: 9, background: 'var(--surface-3)', borderRadius: 4, marginBottom: 2, overflow: 'hidden' }}>
              <motion.div
                style={{ height: '100%', background: color, borderRadius: 4 }}
                initial={enabled ? { width: 0 } : false}
                animate={{ width: `${(r[k] / max) * 100}%` }}
                transition={{ duration: dur(0.6), delay: i * 0.05, ease: [0.22, 1, 0.36, 1] }}
              />
            </div>
          ))}
        </div>
      ))}
      <Legend series={series} />
    </div>
  );
}

/* ============================================================
 * 迷你趋势线 —— 只在 KPI 里给一个形状感，不承担读数
 * ============================================================ */
export function Sparkline({ values, color = 'var(--series-1)', width = 130, height = 30 }) {
  const { enabled, dur } = useMotionPrefs();
  if (!values || values.length < 2) return null;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const x = (i) => (i / (values.length - 1)) * (width - 4) + 2;
  const y = (v) => height - 3 - ((v - min) / span) * (height - 8);
  const d = values.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area = `${d} L${x(values.length - 1)},${height} L${x(0)},${height} Z`;
  const gid = `sg-${color.replace(/[^a-z0-9]/gi, '')}`;

  return (
    <svg className="stat-spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.22" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gid})`} />
      <motion.path
        d={d} fill="none" stroke={color} strokeWidth="1.75"
        strokeLinecap="round" strokeLinejoin="round"
        initial={enabled ? { pathLength: 0 } : false}
        animate={{ pathLength: 1 }}
        transition={{ duration: dur(0.8), ease: 'easeOut' }}
      />
    </svg>
  );
}

/* ---------- 工具 ---------- */
function niceCeil(v) {
  if (v <= 5) return 5;
  const mag = 10 ** Math.floor(Math.log10(v));
  const norm = v / mag;
  const step = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  return step * mag;
}
