/* 工小策 · antd 主题映射
 * 把 global.css 里的设计令牌喂给 antd，保证「自有组件」和「antd 组件」同色同角同影。
 */
import { theme as antdTheme } from 'antd';

const shared = {
  borderRadius: 10,
  borderRadiusLG: 12,
  borderRadiusSM: 6,
  fontSize: 14,
  fontFamily: "system-ui, -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif",
  wireframe: false,
};

const light = {
  ...shared,
  colorPrimary: '#2a78d6',
  colorInfo: '#2a78d6',
  colorSuccess: '#0ca30c',
  colorWarning: '#eda100',
  colorError: '#d03b3b',
  colorBgBase: '#fcfcfb',
  colorBgLayout: '#f5f5f3',
  colorBgContainer: '#fcfcfb',
  colorBgElevated: '#fcfcfb',
  colorBorder: '#e1e0d9',
  colorBorderSecondary: '#ebeae4',
  colorText: '#0b0b0b',
  colorTextSecondary: '#52514e',
  colorTextTertiary: '#898781',
  colorTextQuaternary: '#a8a69f',
};

const dark = {
  ...shared,
  colorPrimary: '#3987e5',
  colorInfo: '#3987e5',
  colorSuccess: '#0ca30c',
  colorWarning: '#c98500',
  colorError: '#e66767',
  colorBgBase: '#1a1a19',
  colorBgLayout: '#0d0d0d',
  colorBgContainer: '#1a1a19',
  colorBgElevated: '#262624',
  colorBorder: '#2c2c2a',
  colorBorderSecondary: '#242422',
  colorText: '#ffffff',
  colorTextSecondary: '#c3c2b7',
  colorTextTertiary: '#898781',
  colorTextQuaternary: '#6b6a65',
};

const components = {
  Layout: { bodyBg: 'transparent', headerBg: 'transparent', siderBg: 'transparent' },
  Card: { paddingLG: 16 },
  Table: { cellPaddingBlock: 9, cellPaddingInline: 12, headerSplitColor: 'transparent' },
  Tabs: { horizontalItemPadding: '9px 0', horizontalMargin: '0 0 14px 0' },
  Descriptions: { itemPaddingBottom: 10 },
  Segmented: { itemSelectedBg: 'var(--surface-1)' },
  Statistic: { contentFontSize: 26 },
  Modal: { titleFontSize: 16 },
  Drawer: { paddingLG: 20 },
};

export function buildTheme(isDark, density) {
  const algorithm = [isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm];
  if (density === 'compact') algorithm.push(antdTheme.compactAlgorithm);
  return {
    algorithm,
    token: isDark ? dark : light,
    components,
  };
}

/** 图表用的分类色板：按固定槽位取，永不循环 */
export const SERIES = [
  'var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)',
  'var(--series-5)', 'var(--series-6)', 'var(--series-7)', 'var(--series-8)',
];

/** 双引擎的固定配色：营销＝槽位 1（蓝），风控＝槽位 2（橙）。全站一致，不随筛选变化。 */
export const ENGINE_COLOR = { mk: 'var(--series-1)', rk: 'var(--series-2)' };
export const ENGINE_NAME = { mk: '营销', rk: '风控' };
