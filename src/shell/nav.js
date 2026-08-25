/* 工小策 · 导航与路由元数据
 * 侧栏、面包屑、命令面板、权限矩阵四处共用这一份声明。
 * 授权粒度是"页面"而不是"分组"——分组只是显示时的归类。
 */
import { store } from '../core/store.js';
import { ROLE_NAV, DETAIL_PARENT } from '../core/seed.js';

export const NAV_GROUPS = [
  {
    group: 'home',
    title: '总览',
    items: [
      { path: '/dashboard', icon: 'dashboard', label: '驾驶舱', desc: '营销与风控两条线的全局指标' },
    ],
  },
  {
    group: 'work',
    title: '工作台',
    items: [
      { path: '/marketing', icon: 'marketing', label: '营销工作台', desc: 'MK-* 商机工单，列表 / 看板双视图' },
      { path: '/risk', icon: 'risk', label: '风控工作台', desc: 'RK-* 风险工单，按 SLA 倒计时排序' },
    ],
  },
  {
    group: 'mine',
    title: '我的',
    items: [
      { path: '/inbox', icon: 'inbox', label: '我的收件箱', desc: '待办工单与四渠道消息', badge: () => store.myOrders(store.state.role, 'todo').length + store.unreadCount(store.state.role) },
    ],
  },
  {
    group: 'cust',
    title: '客户',
    items: [
      { path: '/customers', icon: 'customers', label: '客户信息', desc: '营销与风控共用的同一张关系图谱' },
    ],
  },
  {
    group: 'ops',
    title: '运营',
    items: [
      { path: '/scenes', icon: 'scenes', label: '场景中心', desc: '22 类场景树与零代码新增向导' },
      { path: '/scheduler', icon: 'scheduler', label: '调度中心', desc: '每场景一条 cron 预告与手动触发' },
      { path: '/guardrails', icon: 'guardrails', label: '合规检查', desc: '规则、命中明细与趋势' },
    ],
  },
  {
    group: 'sys',
    title: '运维',
    items: [
      { path: '/runs', icon: 'runs', label: '运行台账', desc: '一次推送一行，点进去看 Trace' },
      { path: '/audit', icon: 'audit', label: '审计流水', desc: '全量操作留痕' },
    ],
  },
];

export const SETTINGS_ROUTE = {
  path: '/settings', icon: 'settings', label: '设置', desc: '外观、数据源、演示控制台与权限矩阵',
};

/** 所有页面（含设置），扁平一份 */
export const ALL_ITEMS = NAV_GROUPS
  .flatMap((g) => g.items.map((it) => ({ ...it, group: g.title, groupKey: g.group })))
  .concat([{ ...SETTINGS_ROUTE, group: '系统', groupKey: 'sys' }]);

/* 设置与系统说明对所有角色开放：前者是本机偏好，后者是文档，均非业务数据。
   /info 不出现在导航中，仅可通过地址栏或「设置 → 关于」进入。 */
const ALWAYS_ALLOWED = ['/settings', '/info'];

export function canAccess(roleId, pathname) {
  const base = `/${pathname.split('/')[1]}`;
  if (ALWAYS_ALLOWED.includes(base)) return true;
  const allowed = ROLE_NAV[roleId] || [];
  const target = DETAIL_PARENT[base] || base;
  return allowed.includes(target);
}

/** 当前角色可见的分组（分组内一项都看不到就整组不出现）*/
export function visibleGroups(roleId) {
  const allowed = ROLE_NAV[roleId] || [];
  return NAV_GROUPS
    .map((g) => ({
      ...g,
      items: g.items.filter((it) => allowed.includes(it.path) || ALWAYS_ALLOWED.includes(it.path)),
    }))
    .filter((g) => g.items.length > 0);
}

/** 命令面板只检索当前角色能去的页面 */
export function searchableItems(roleId) {
  return ALL_ITEMS.filter((it) => canAccess(roleId, it.path));
}

export function findNavItem(pathname) {
  const exact = ALL_ITEMS.find((it) => it.path === pathname);
  if (exact) return exact;
  const base = `/${pathname.split('/')[1]}`;
  const parent = DETAIL_PARENT[base];
  if (parent) {
    const p = ALL_ITEMS.find((it) => it.path === parent);
    if (p) return { ...p, isDetail: true, detailBase: base };
  }
  return null;
}

export const DETAIL_LABEL = {
  '/order': '工单详情',
  '/customer': '客户信息',
  '/trace': '端到端 Trace',
  '/scene': '场景配置',
};

export { DETAIL_PARENT };
