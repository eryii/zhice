/* 工小策 · 通用零件：页头、指标块、数字滚动、状态标签、空态 */
import { useEffect, useRef, useState } from 'react';
import { motion, useMotionValue, useSpring, useInView } from 'motion/react';
import { Tag, Empty, Tooltip } from 'antd';
import { useMotionPrefs } from '../shell/MotionProvider.jsx';
import { Sparkline } from './Charts.jsx';
import { ORDER_STATUS, LEVEL_COLOR } from '../core/store.js';
import { ENGINE_NAME } from '../theme.js';
import { PageIcon, ENGINE_ICON } from '../icons.jsx';

/* ---------- 页头 ---------- */
export function PageHeader({ icon, title, desc, tags, extra, children }) {
  return (
    <div className="page-head">
      <div className="page-head-row">
        <div style={{ minWidth: 0, display: 'flex', gap: 10 }}>
          {icon && (
            <span className="page-icon">
              <PageIcon name={icon} />
            </span>
          )}
          <div style={{ minWidth: 0 }}>
            <h1 className="page-title">
              {title}
              {tags && <span style={{ marginLeft: 10, fontWeight: 400, verticalAlign: 'middle' }}>{tags}</span>}
            </h1>
            {desc && <div className="page-desc">{desc}</div>}
          </div>
        </div>
        {extra && <div className="page-head-actions">{extra}</div>}
      </div>
      {children}
    </div>
  );
}

/* ---------- 数字滚动 ---------- */
export function CountUp({ value, decimals = 0, duration = 0.9 }) {
  const { enabled, dur } = useMotionPrefs();
  const ref = useRef(null);
  const inView = useInView(ref, { once: true, margin: '-40px' });
  const mv = useMotionValue(0);
  const spring = useSpring(mv, { duration: dur(duration) * 1000, bounce: 0 });
  const [shown, setShown] = useState(enabled ? 0 : value);

  useEffect(() => {
    if (!enabled) { setShown(value); return undefined; }
    if (inView) mv.set(value);
    return spring.on('change', (v) => setShown(v));
  }, [inView, value, enabled, mv, spring]);

  const n = Number.isFinite(shown) ? shown : 0;
  return <span ref={ref} className="num">{n.toFixed(decimals)}</span>;
}

/* ---------- 指标块 ---------- */
export function StatTile({
  label, value, unit, decimals = 0, delta, deltaUnit = '%', invert,
  spark, color = 'var(--series-1)', hint, onClick, basis = '较上周',
}) {
  const good = delta == null ? null : (invert ? delta <= 0 : delta >= 0);
  return (
    <motion.div
      className="stat-tile"
      onClick={onClick}
      style={{ cursor: onClick ? 'pointer' : 'default' }}
      whileHover={onClick ? { y: -2 } : undefined}
      transition={{ duration: 0.16 }}
    >
      <div className="stat-label">
        {label}
        {hint && <Tooltip title={hint}><span style={{ cursor: 'help', opacity: 0.55 }}>ⓘ</span></Tooltip>}
      </div>
      <div className="stat-value">
        {typeof value === 'number' ? <CountUp value={value} decimals={decimals} /> : value}
        {unit && <span className="stat-unit">{unit}</span>}
      </div>
      {delta != null && (
        <div className={`stat-foot ${good ? 'up' : 'down'}`}>
          <span>{delta >= 0 ? '▲' : '▼'} {Math.abs(delta)}{deltaUnit}</span>
          <span className="stat-basis">{basis}</span>
        </div>
      )}
      {spark && <Sparkline values={spark} color={color} />}
    </motion.div>
  );
}

/* ---------- 状态标签 ---------- */
export const StatusTag = ({ status }) => {
  const m = ORDER_STATUS[status] || { label: status, color: 'default' };
  return <Tag color={m.color} style={{ marginInlineEnd: 4 }}>{m.label}</Tag>;
};

export const LevelTag = ({ level }) => (
  <Tag color={LEVEL_COLOR[level] || 'default'} style={{ marginInlineEnd: 4 }}>{level}级</Tag>
);

export const EngineTag = ({ engine }) => {
  const I = ENGINE_ICON[engine];
  return (
    <Tag color={engine === 'mk' ? 'blue' : 'orange'} icon={I ? <I /> : null} style={{ marginInlineEnd: 4 }}>
      {ENGINE_NAME[engine]}
    </Tag>
  );
};

export const SlaText = ({ sla }) =>
  (sla ? <span className={`sla-text ${sla.level}`}>{sla.text}</span> : <span className="muted">—</span>);

/* ---------- 空态 ---------- */
export function EmptyState({ text = '暂无数据', hint, action }) {
  return (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      description={
        <div>
          <div style={{ color: 'var(--ink-2)' }}>{text}</div>
          {hint && <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 4 }}>{hint}</div>}
        </div>
      }
      style={{ padding: '28px 0' }}
    >
      {action}
    </Empty>
  );
}

/* ---------- 置信度条 ---------- */
export function ConfidenceBar({ value }) {
  const { enabled, dur } = useMotionPrefs();
  const pct = Math.round(value * 100);
  const color = value < 0.6 ? 'var(--status-serious)' : 'var(--series-1)';
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
      <span className="conf-bar">
        <motion.i
          style={{ background: color }}
          initial={enabled ? { width: 0 } : false}
          animate={{ width: `${pct}%` }}
          transition={{ duration: dur(0.7), ease: [0.22, 1, 0.36, 1] }}
        />
      </span>
      <span className="num" style={{ fontSize: 12.5, fontWeight: 600 }}>{pct}%</span>
    </span>
  );
}

/* ---------- 分组小标题 ---------- */
export const SubTitle = ({ children, hint }) => (
  <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 10 }}>
    <span style={{ fontSize: 13.5, fontWeight: 650 }}>{children}</span>
    {hint && <span className="hint">{hint}</span>}
  </div>
);
