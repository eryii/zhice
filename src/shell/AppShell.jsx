/* 工小策 · 应用外壳
 * 固定顶栏 + 可折叠侧栏 + 独立滚动的内容区。
 * 外壳不随路由重建，所以切页时只有内容区在动——这是"系统"和"网页"的手感差别。
 */
import { useState, useEffect, useRef, useCallback } from 'react';
import { Outlet, useLocation, useNavigate, Link } from 'react-router-dom';
import { motion } from 'motion/react';
import { Badge, Dropdown, Tooltip, Breadcrumb, Popover, List, Empty, Button, App as AntApp } from 'antd';
import {
  SearchOutlined, BellOutlined, SettingOutlined, MenuFoldOutlined,
  MenuUnfoldOutlined, MenuOutlined, BulbOutlined, DownOutlined,
} from '@ant-design/icons';
import { useStore, store } from '../core/store.js';
import { ROLES, SCOPE_LABEL } from '../core/seed.js';
import { clock } from '../core/clock.js';
import { on } from '../core/bus.js';
import { fmtAgo } from '../core/format.js';
import { checkEscalation } from '../core/engine.js';
import { visibleGroups, findNavItem, canAccess, DETAIL_LABEL, DETAIL_PARENT } from './nav.js';
import { CommandPalette } from './CommandPalette.jsx';
import { useMotionPrefs, pageVariants } from './MotionProvider.jsx';
import { PageIcon, RoleIcon, ActionIcon } from '../icons.jsx';
import { Logo } from '../components/Logo.jsx';

export function AppShell() {
  const state = useStore();
  const location = useLocation();
  const nav = useNavigate();
  const { message, notification } = AntApp.useApp();
  const { enabled, dur } = useMotionPrefs();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [cmdkOpen, setCmdkOpen] = useState(false);
  const contentRef = useRef(null);

  const role = store.role();
  const groups = visibleGroups(state.role);

  /* ---------- 越权访问：直接退回该角色的落地页 ---------- */
  useEffect(() => {
    if (location.pathname === '/') return;
    if (!canAccess(state.role, location.pathname)) {
      message.warning(`${role.name}（${role.title}）没有这个页面的权限，已退回工作首页`);
      nav(role.home, { replace: true });
    }
  }, [location.pathname, state.role, role, nav, message]);

  /* ---------- 落盘与写库失败：必须看得见，静默失败会让整场演示的改动悄悄丢掉 ---------- */
  useEffect(() => {
    const offs = [
      on('store:save-failed', () => notification.error({
        key: 'save-failed',
        message: '本地存储写入失败',
        description: '浏览器存储配额可能已满，本次改动未能落盘。建议到设置 → 演示与数据重置演示数据，或在工小数里用较小的数据规模重新造数。',
        duration: 0,
      })),
      on('repo:error', (d) => notification.warning({
        key: `repo-${d.what}`,
        message: `数据库写入失败 · ${d.what}`,
        description: d.message,
        duration: 6,
      })),
    ];
    return () => offs.forEach((f) => f());
  }, [notification]);

  /* ---------- ⌘K ---------- */
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdkOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    setMobileOpen(false);
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [location.pathname]);

  /* ---------- 引擎事件 → 全局提示 ---------- */
  useEffect(() => {
    const offs = [
      on('linkage:brake', (d) => {
        const c = store.customer(d.customer);
        notification.warning({
          message: '双擎联动 · 营销刹车',
          description: `${c ? c.name : d.customer} 红色风险命中，已自动冻结在途营销工单 ${d.count} 条。`,
          placement: 'bottomRight',
          duration: 6,
        });
      }),
      on('sla:escalated', (d) => {
        notification.error({
          message: 'SLA 超时升级',
          description: `${d.count} 条风险工单超时未处置，已自动升级至主管并推送督办。`,
          placement: 'bottomRight',
          duration: 6,
        });
      }),
      on('state:reset', () => message.success('演示数据已重置')),
    ];
    return () => offs.forEach((f) => f());
  }, [notification, message]);

  useEffect(() => {
    const t = setInterval(() => {
      if (clock.speed() > 1) checkEscalation();
    }, 4000);
    return () => clearInterval(t);
  }, []);

  const switchRole = useCallback((id) => {
    store.setRole(id);
    const r = ROLES.find((x) => x.id === id);
    message.success(`已切换身份：${r.name}（${r.title}）——视图与权限已按该角色重建`);
    // 换了人就换工作首页，而不是停在上一个人的页面上
    nav(r.home);
  }, [nav, message]);

  const toggleTheme = () => {
    const cur = state.settings.theme;
    const isDark = cur === 'dark' || (cur === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    store.setSetting('theme', isDark ? 'light' : 'dark');
  };

  const unread = state.inbox
    .filter((m) => m.to === state.role && m.receipt !== 'read' && m.receipt !== 'clicked')
    .sort((a, b) => b.time - a.time);

  const notifyContent = (
    <div style={{ width: 320, maxHeight: 380, overflowY: 'auto' }}>
      {unread.length === 0
        ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有未读消息" style={{ padding: '18px 0' }} />
        : (
          <List
            size="small"
            dataSource={unread.slice(0, 8)}
            renderItem={(m) => (
              <List.Item
                style={{ cursor: 'pointer', padding: '9px 6px' }}
                onClick={() => nav(m.orderId ? `/order/${m.orderId}` : '/inbox')}
              >
                <List.Item.Meta
                  title={<span style={{ fontSize: 13 }}>{m.title}</span>}
                  description={<span style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{fmtAgo(m.time)}</span>}
                />
              </List.Item>
            )}
          />
        )}
      <div style={{ borderTop: '1px solid var(--line-1)', paddingTop: 8, marginTop: 4, textAlign: 'center' }}>
        <Button type="link" size="small" onClick={() => nav('/inbox')}>查看全部收件箱 →</Button>
      </div>
    </div>
  );

  const crumbs = buildCrumbs(location.pathname);
  const speed = clock.speed();
  const drift = clock.drift();
  const clockAbnormal = speed !== 1 || Math.abs(drift) > 60e3;

  return (
    <div className="app-shell">
      <header className="topbar">
        <Button
          type="text"
          className="mobile-only"
          icon={<MenuOutlined />}
          onClick={() => setMobileOpen((v) => !v)}
        />
        <Link to={role.home} className="brand">
          <Logo size={26} />
          <span className="brand-name">工小策</span>
          <span className="brand-sub">营销风控双擎智能体平台</span>
        </Link>

        <Button
          type="text"
          size="small"
          icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
          onClick={() => setCollapsed((v) => !v)}
          style={{ marginLeft: 4 }}
          className="collapse-btn"
        />

        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}>
          {clockAbnormal && (
            <Tooltip title="虚拟时钟已偏离真实时间——SLA 倒计时与超时升级都按它走。可在设置 → 演示与数据中复位。">
              <span className="demo-badge" onClick={() => nav('/settings?tab=demo')} style={{ cursor: 'pointer' }}>
                <ActionIcon name="fastforward" />
                {speed !== 1 ? `${speed}× 加速` : '时间旅行中'}
              </span>
            </Tooltip>
          )}

          <Tooltip title="全局搜索 ⌘K">
            <Button type="text" icon={<SearchOutlined />} onClick={() => setCmdkOpen(true)} />
          </Tooltip>

          <Popover content={notifyContent} trigger="click" placement="bottomRight" title="通知">
            <Badge count={unread.length} size="small" offset={[-2, 3]}>
              <Button type="text" icon={<BellOutlined />} />
            </Badge>
          </Popover>

          <Tooltip title="切换深浅主题">
            <Button type="text" icon={<BulbOutlined />} onClick={toggleTheme} />
          </Tooltip>

          <Tooltip title="设置">
            <Button type="text" icon={<SettingOutlined />} onClick={() => nav('/settings')} />
          </Tooltip>

          <Dropdown
            trigger={['click']}
            menu={{
              selectedKeys: [state.role],
              onClick: ({ key }) => switchRole(key),
              style: { maxWidth: 320 },
              items: [
                {
                  key: 'hdr',
                  disabled: true,
                  label: <span style={{ fontSize: 11, color: 'var(--ink-3)' }}>切换身份 · 菜单、数据范围、落地页随之重建</span>,
                },
                { type: 'divider' },
                ...ROLES.map((r) => ({
                  key: r.id,
                  label: (
                    <div style={{ minWidth: 240, padding: '2px 0' }}>
                      <span style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13, lineHeight: 1.35 }}>
                          {r.name}
                          <span style={{ color: 'var(--ink-3)', fontWeight: 400 }}> · {r.title}</span>
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--ink-3)', lineHeight: 1.5, whiteSpace: 'normal' }}>
                          {r.surface === 'mobile' ? '手机待办' : '桌面端'} · 数据范围 {SCOPE_LABEL[r.scope]}
                        </div>
                      </span>
                    </div>
                  ),
                })),
              ],
            }}
          >
            <div className="role-chip">
              <RoleIcon name={role.position} style={{ fontSize: 15, color: 'var(--brand)' }} />
              <span style={{ fontSize: 12.5, lineHeight: 1.25 }}>
                <div style={{ fontWeight: 600 }}>{role.name}</div>
                <div style={{ fontSize: 10.5, color: 'var(--ink-3)' }}>{role.title.split(' · ')[0]}</div>
              </span>
              <DownOutlined style={{ fontSize: 9, color: 'var(--ink-3)' }} />
            </div>
          </Dropdown>
        </div>
      </header>

      <div className="shell-body">
        <nav className={`sidebar ${collapsed ? 'collapsed' : ''} ${mobileOpen ? 'mobile-open' : ''}`}>
          {groups.map((g) => (
            <div key={g.group}>
              <div className="nav-group-title">{collapsed ? '···' : g.title}</div>
              {g.items.map((it) => {
                const active = location.pathname === it.path
                  || DETAIL_PARENT[`/${location.pathname.split('/')[1]}`] === it.path;
                const count = it.badge ? it.badge() : 0;
                const node = (
                  <div
                    key={it.path}
                    className={`nav-item ${active ? 'active' : ''}`}
                    onClick={() => nav(it.path)}
                  >
                    {active && (
                      <motion.span
                        layoutId={enabled ? 'nav-indicator' : undefined}
                        className="nav-indicator"
                        style={{ top: 7, bottom: 7 }}
                        transition={{ duration: dur(0.28), ease: [0.22, 1, 0.36, 1] }}
                      />
                    )}
                    <span className="nav-icon"><PageIcon name={it.icon} /></span>
                    {!collapsed && <span className="nav-label">{it.label}</span>}
                    {!collapsed && count > 0 && <Badge count={count} size="small" />}
                    {collapsed && count > 0 && <Badge dot style={{ position: 'absolute', top: 7, right: 12 }} />}
                  </div>
                );
                return collapsed
                  ? <Tooltip key={it.path} title={it.label} placement="right">{node}</Tooltip>
                  : node;
              })}
            </div>
          ))}

          <div style={{ marginTop: 14 }}>
            <div className="nav-group-title">{collapsed ? '···' : '系统'}</div>
            <div
              className={`nav-item ${location.pathname === '/settings' ? 'active' : ''}`}
              onClick={() => nav('/settings')}
            >
              <span className="nav-icon"><PageIcon name="settings" /></span>
              {!collapsed && <span className="nav-label">设置</span>}
            </div>
          </div>
        </nav>

        {mobileOpen && <div className="sidebar-scrim" onClick={() => setMobileOpen(false)} />}

        <main className="content" ref={contentRef}>
          <div className="content-inner">
            {crumbs.length > 1 && (
              <Breadcrumb
                style={{ marginBottom: 10, fontSize: 12.5 }}
                items={crumbs.map((c, i) => ({
                  title: c.to && i < crumbs.length - 1
                    ? <Link to={c.to}>{c.label}</Link>
                    : <span style={{ color: 'var(--ink-3)' }}>{c.label}</span>,
                }))}
              />
            )}
            <motion.div
              key={location.pathname}
              initial={enabled ? pageVariants.initial : false}
              animate={pageVariants.animate}
              transition={{ duration: dur(0.24), ease: [0.22, 1, 0.36, 1] }}
            >
              <Outlet />
            </motion.div>
          </div>
        </main>
      </div>

      <CommandPalette open={cmdkOpen} onClose={() => setCmdkOpen(false)} />
    </div>
  );
}

function buildCrumbs(pathname) {
  const seg = pathname.split('/').filter(Boolean);
  if (!seg.length) return [];
  const item = findNavItem(pathname);
  if (!item) return [];
  if (!item.isDetail) return [{ label: item.group }, { label: item.label }];
  return [
    { label: item.group },
    { label: item.label, to: item.path },
    { label: `${DETAIL_LABEL[item.detailBase] || '详情'} · ${decodeURIComponent(seg[1] || '')}` },
  ];
}
