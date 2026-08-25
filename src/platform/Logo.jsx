/* 工小数 · 标识
 *
 * 一个数据库柱体：三条横线是「原始事实 → 特征 → 模型」三层。
 * 刻意不用工小策那对双弧——两个系统在演示里会同屏出现，图形必须一眼分得开。
 */

export function ShuLogo({ size = 26, className, style }) {
  return (
    <svg
      className={className}
      style={style}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      role="img"
      aria-label="工小数"
    >
      <ellipse cx="16" cy="8.5" rx="10" ry="4" stroke="var(--brand)" strokeWidth="2.6" />
      <path
        d="M6 8.5v15c0 2.2 4.5 4 10 4s10-1.8 10-4v-15"
        stroke="var(--brand)"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <path
        d="M6 16c0 2.2 4.5 4 10 4s10-1.8 10-4"
        stroke="var(--brand-hover)"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

export default ShuLogo;
