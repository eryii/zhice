/* 工小策 · 标识
 *
 * 两段 180° 旋转对称的弧扣在一起，中心一个共享节点：
 *   · 蓝弧（营销）向上收，橙弧（风控）向下收——两个引擎方向相反
 *   · 两弧不闭合，留出的缺口让它在小尺寸下也不糊成一个圆
 *   · 中心那一点是双方共用的客户图谱，两条弧都从它出发
 * 取色直接用系统的分类色槽位 1 / 2，和图表里的营销 / 风控完全同色。
 */

export function Logo({ size = 28, className, style }) {
  return (
    <svg
      className={className}
      style={style}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      role="img"
      aria-label="工小策"
    >
      <path
        d="M5.6 19.7A11 11 0 0 1 16 5"
        stroke="var(--series-1)"
        strokeWidth="3.5"
        strokeLinecap="round"
      />
      <path
        d="M26.4 12.3A11 11 0 0 1 16 27"
        stroke="var(--series-2)"
        strokeWidth="3.5"
        strokeLinecap="round"
      />
      <circle cx="16" cy="16" r="3.7" fill="var(--brand)" />
    </svg>
  );
}

/** 带文字的完整标识，用于顶栏 */
export function Wordmark() {
  return (
    <>
      <Logo size={26} />
      <span className="brand-name">工小策</span>
    </>
  );
}
