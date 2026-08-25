/* 工小数 · 应用外壳
 *
 * 行内数据湖与用数平台，是工小策之外的**另一套系统**：
 * 它负责造数、建特征、跑模型、对外供数；工小策只是它的一个消费方。
 * 外壳刻意用同一套 CSS 令牌但另一套品牌色（钢蓝），演示时两个标签页并排不会看串。
 */
import { useState, useEffect } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { Button, Tooltip, Tag } from 'antd';
import {
  BulbOutlined, DatabaseOutlined, ExperimentOutlined, NodeIndexOutlined,
  ApiOutlined, ExportOutlined, MenuFoldOutlined, MenuUnfoldOutlined,
} from '@ant-design/icons';
import { store, useSettings } from '../core/store.js';
import { ping } from '../core/db/client.js';
import { ShuLogo } from './Logo.jsx';

export const PLATFORM_NAV = [
  {
    title: '数据湖',
    items: [
      { path: '/lake', icon: <DatabaseOutlined />, label: '造数与库表', desc: '连接、生成、行数统计' },
      { path: '/llmgen', icon: <ExperimentOutlined />, label: 'LLM 造数', desc: '按业务语义补行' },
    ],
  },
  {
    title: '用数',
    items: [
      { path: '/models', icon: <NodeIndexOutlined />, label: '特征与模型', desc: '血缘、评分卡与线索' },
      { path: '/supply', icon: <ApiOutlined />, label: '对外供数', desc: '消费方与线索存量' },
    ],
  },
];

export function PlatformShell() {
  const settings = useSettings();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);

  /* 顶栏这个徽标是「库到底连不连得上」，不是「填没填地址」——地址一直有默认值。
     所以真去 ping 一下，并且隔一会儿再看：服务中途起来或挂掉都要能反映出来。 */
  const [connected, setConnected] = useState(null);
  useEffect(() => {
    let alive = true;
    const check = () => ping().then((r) => { if (alive) setConnected(!!r.ok); });
    check();
    const t = setInterval(check, 20e3);
    return () => { alive = false; clearInterval(t); };
  }, []);

  const toggleTheme = () => {
    const next = settings.theme === 'dark' ? 'light' : 'dark';
    store.setSetting('theme', next);
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <Link to="/lake" className="brand">
          <ShuLogo size={26} />
          <span className="brand-name">工小数</span>
          <span className="brand-sub">行内数据湖与用数平台</span>
        </Link>

        <Button
          type="text"
          size="small"
          icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
          onClick={() => setCollapsed((v) => !v)}
          style={{ marginLeft: 4 }}
          className="collapse-btn"
        />

        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
          <Tag color={connected ? 'green' : connected === null ? 'default' : 'red'} style={{ marginInlineEnd: 0 }}>
            {connected === null ? '检测中' : connected ? '已连库' : '未连库'}
          </Tag>

          <Tooltip title="工小策是本平台的消费方，在另一个标签页打开">
            <Button
              size="small"
              icon={<ExportOutlined />}
              href="./index.html"
              target="_blank"
              rel="noreferrer"
            >
              工小策
            </Button>
          </Tooltip>

          <Tooltip title="切换深浅主题">
            <Button type="text" icon={<BulbOutlined />} onClick={toggleTheme} />
          </Tooltip>
        </div>
      </header>

      <div className="shell-body">
        <nav className={`sidebar${collapsed ? ' collapsed' : ''}`}>
          {PLATFORM_NAV.map((g) => (
            <div key={g.title}>
              <div className="nav-group-title">{g.title}</div>
              {g.items.map((it) => (
                <NavLink
                  key={it.path}
                  to={it.path}
                  className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
                  title={collapsed ? it.label : it.desc}
                >
                  <span className="nav-icon">{it.icon}</span>
                  <span className="nav-label">{it.label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <main className="content" key={location.pathname}>
          <div className="content-inner">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}

export default PlatformShell;
