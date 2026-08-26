/* 工小策 · 设置
 *
 * 所有"这是个演示"的东西都收在这里：剧本造数、一键重置、mock 端口开关。
 * 主导航和工作页面上不再有任何演示脚手架——业务界面看起来就是业务系统。
 *
 * 「数据接入」只管连上工小数并把数据拉下来；造数、特征、模型在工小数那边，不在这里。
 */
import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { Card, Tabs, Segmented, Switch, Button, Space, Tag, Alert, Table, App as AntApp, Descriptions, Row, Col, Tooltip } from 'antd';
import { motion, AnimatePresence } from 'motion/react';
import { useStore, store, DEFAULT_SETTINGS } from '../core/store.js';
import { ROLES, ROLE_NAV, SCOPE_LABEL } from '../core/seed.js';
import { PORT_META, CHANNELS } from '../core/ports.js';
import { run } from '../core/engine.js';
import { fmtClock } from '../core/format.js';
import { ALL_ITEMS } from '../shell/nav.js';
import { PageHeader } from '../components/Common.jsx';
import { useMotionPrefs } from '../shell/MotionProvider.jsx';
import { ActionIcon, PageIcon, RoleIcon, ChannelIcon } from '../icons.jsx';
import { Logo } from '../components/Logo.jsx';
import DataAccess from './settings/DataAccess.jsx';
import { ModelConfig } from '../components/ModelConfig.jsx';
import { isLLMReady } from '../core/llm.js';
import { DatabaseOutlined } from '@ant-design/icons';

export default function Settings() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'appearance';

  return (
    <>
      <PageHeader
        icon="settings"
        title="设置"
      />
      <Card size="small" styles={{ body: { paddingTop: 4 } }}>
        <Tabs
          activeKey={tab}
          onChange={(k) => setParams({ tab: k })}
          items={[
            { key: 'appearance', label: <span><ActionIcon name="appearance" /> 外观</span>, children: <Appearance /> },
            { key: 'lake', label: <span><DatabaseOutlined /> 数据接入</span>, children: <DataAccess /> },
            { key: 'ports', label: <span><ActionIcon name="ports" /> 数据源</span>, children: <Ports /> },
            { key: 'perm', label: <span><ActionIcon name="perm" /> 权限与角色</span>, children: <Permissions /> },
            { key: 'about', label: <span><ActionIcon name="about" /> 关于</span>, children: <About /> },
          ]}
        />
      </Card>
    </>
  );
}

/* ============================================================
 * 外观
 * ============================================================ */
function Appearance() {
  const state = useStore();
  const s = state.settings;
  const { systemReduced } = useMotionPrefs();

  const Row2 = ({ title, desc, children }) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '14px 0', borderBottom: '1px solid var(--line-1)' }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13.5, fontWeight: 600 }}>{title}</div>
        <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>{desc}</div>
      </div>
      <div>{children}</div>
    </div>
  );

  return (
    <div style={{ maxWidth: 720 }}>
      <Row2 title="主题" desc="跟随系统，或固定为浅色 / 深色">
        <Segmented
          value={s.theme}
          onChange={(v) => store.setSetting('theme', v)}
          options={[
            { label: '跟随系统', value: 'system' },
            { label: '浅色', value: 'light' },
            { label: '深色', value: 'dark' },
          ]}
        />
      </Row2>

      <Row2 title="信息密度" desc="调整表格行高与页面留白">
        <Segmented
          value={s.density}
          onChange={(v) => store.setSetting('density', v)}
          options={[
            { label: '紧凑', value: 'compact' },
            { label: '标准', value: 'default' },
            { label: '宽松', value: 'loose' },
          ]}
        />
      </Row2>

      <Row2
        title="动效强度"
        desc={systemReduced
          ? '系统已启用「减弱动态效果」，此处强制关闭'
          : '关闭 / 仅状态反馈 / 含入场与流转动画'}
      >
        <Segmented
          disabled={systemReduced}
          value={systemReduced ? 'off' : s.motion}
          onChange={(v) => store.setSetting('motion', v)}
          options={[
            { label: '关闭', value: 'off' },
            { label: '克制', value: 'subtle' },
            { label: '标准', value: 'normal' },
          ]}
        />
      </Row2>

      <div style={{ marginTop: 18 }}>
        <Button onClick={() => {
          store.setSetting('theme', DEFAULT_SETTINGS.theme);
          store.setSetting('density', DEFAULT_SETTINGS.density);
          store.setSetting('motion', DEFAULT_SETTINGS.motion);
        }}>
          恢复默认外观
        </Button>
      </div>
    </div>
  );
}

/* 哪些端口的「真实」分支还没有实现——切过去只会明确报错，不会假装成功。
   图谱端口已经接上 Neo4j（server/ports.js 注入），所以不在这张表里。 */
const NOT_IMPLEMENTED = {
  delivery: '浏览器端无可调用的行内消息网关，真实分支尚未实现',
};

function Ports() {
  const state = useStore();
  const { message } = AntApp.useApp();
  const ports = state.settings.ports;

  const toggle = (key, checked) => {
    store.setSetting(`ports.${key}`, checked ? 'real' : 'mock');
    if (!checked) return;
    if (key === 'model') {
      message.info(isLLMReady() ? '模型端口已切到真实端点' : '请在下方「模型接入」填写端点与密钥');
    } else {
      message.warning(`${PORT_META[key].name} 已切到真实模式，但本演示环境未配置端点——相关功能会明确报错而不是假装成功`);
    }
  };

  return (
    <div>
      {ports.model === 'real' && !isLLMReady() && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 12 }}
          message="模型端口为真实模式，但尚未配置密钥"
          description="分析将降级为规则模板。请在下方「模型接入」填写端点与密钥。"
        />
      )}

      {Object.entries(PORT_META).map(([key, meta]) => (
        <Card key={key} size="small" style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 650, marginBottom: 3 }}>
                {meta.name}
                <code className="mono" style={{ marginLeft: 8, color: 'var(--ink-3)', fontWeight: 400 }}>
                  {meta.fn}
                </code>
              </div>
              <div className="muted" style={{ fontSize: 12.5, marginBottom: 6 }}>{meta.desc}</div>
              <div className="muted" style={{ fontSize: 11.5 }}>
                实现位置：<code className="mono">{meta.file}</code>
              </div>
            </div>
            <Space direction="vertical" align="end">
              <Tag color={ports[key] === 'mock' ? 'green' : 'orange'}>
                {ports[key] === 'mock' ? 'Mock 数据' : '真实端点'}
              </Tag>
              <Tooltip title={
                NOT_IMPLEMENTED[key]
                  ? '该端口的真实实现尚未接入'
                  : (ports[key] === 'mock' ? '切到真实模式' : '切回 Mock')
              }>
                <Switch
                  checked={ports[key] === 'real'}
                  onChange={(c) => toggle(key, c)}
                  checkedChildren="真实"
                  unCheckedChildren="Mock"
                />
              </Tooltip>
              {NOT_IMPLEMENTED[key] && (
                <span className="muted" style={{ fontSize: 11, maxWidth: 190, textAlign: 'right' }}>
                  {NOT_IMPLEMENTED[key]}
                </span>
              )}
            </Space>
          </div>
        </Card>
      ))}

      {ports.model === 'real' && <ModelConfig />}

      <Card size="small" title="触达渠道" style={{ marginTop: 4 }}>
        <Table
          size="small"
          rowKey="key"
          pagination={false}
          dataSource={Object.entries(CHANNELS).map(([key, c]) => ({ key, ...c }))}
          columns={[
            {
              title: '渠道',
              dataIndex: 'name',
              width: 128,
              render: (n, r) => (
                <span><ChannelIcon name={r.key} style={{ color: 'var(--ink-3)', marginRight: 6 }} /><b>{n}</b></span>
              ),
            },
            { title: '说明', dataIndex: 'desc' },
            {
              title: '回执',
              width: 190,
              render: () => <span className="muted" style={{ fontSize: 12 }}>发送 → 送达 → 已读 → 已点击</span>,
            },
          ]}
        />
      </Card>
    </div>
  );
}

/* ============================================================
 * 权限与角色映射
 * ============================================================ */
function Permissions() {
  const state = useStore();
  const nav = useNavigate();
  const pages = ALL_ITEMS.filter((it) => it.path !== '/settings' && it.path !== '/journey');

  const columns = [
    {
      title: '角色',
      dataIndex: 'name',
      fixed: 'left',
      width: 206,
      render: (_, r) => (
        <span style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          <RoleIcon name={r.position} style={{ marginTop: 3, color: 'var(--ink-3)' }} />
          <span>
            <b>{r.name}</b>
            <div className="muted" style={{ fontSize: 11.5 }}>{r.title}</div>
          </span>
        </span>
      ),
    },
    {
      title: '触点',
      dataIndex: 'surface',
      width: 92,
      align: 'center',
      render: (v) => <Tag color={v === 'mobile' ? 'green' : 'blue'}>{v === 'mobile' ? '手机' : '桌面端'}</Tag>,
    },
    {
      title: '数据范围',
      dataIndex: 'scope',
      width: 108,
      align: 'center',
      render: (v) => <Tag>{SCOPE_LABEL[v]}</Tag>,
    },
    {
      title: '落地页',
      dataIndex: 'home',
      width: 108,
      render: (v) => <code className="mono">{v}</code>,
    },
    ...pages.map((it) => ({
      title: (
        <div style={{ textAlign: 'center', lineHeight: 1.35 }}>
          <PageIcon name={it.icon} style={{ color: 'var(--ink-3)' }} />
          <div style={{ fontSize: 11, fontWeight: 400 }}>{it.label}</div>
        </div>
      ),
      dataIndex: it.path,
      align: 'center',
      width: 86,
      render: (v) => (v
        ? <span style={{ color: 'var(--status-good-text)', fontSize: 13 }}>●</span>
        : <span style={{ color: 'var(--line-2)' }}>—</span>),
    })),
  ];

  const rows = ROLES.map((r) => {
    const allowed = ROLE_NAV[r.id] || [];
    const row = { key: r.id, ...r };
    pages.forEach((it) => { row[it.path] = allowed.includes(it.path); });
    return row;
  });

  return (
    <div>

      <Table
        size="small"
        columns={columns}
        dataSource={rows}
        pagination={false}
        scroll={{ x: 1400 }}
        rowClassName={(r) => (r.id === state.role ? 'ant-table-row-selected' : '')}
      />

      <Space style={{ marginTop: 14 }} wrap>
        <span className="muted" style={{ fontSize: 12.5 }}>
          当前身份：<b>{store.role().name}</b> · {store.role().title}
        </span>
        <Button size="small" icon={<PageIcon name="journey" />} onClick={() => nav('/journey')}>
          看流程闭环
        </Button>
      </Space>
    </div>
  );
}

/* ============================================================
 * 关于
 * ============================================================ */
function About() {
  return (
    <div style={{ maxWidth: 640 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <Logo size={40} />
        <div>
          <div style={{ fontSize: 17, fontWeight: 700, letterSpacing: 1 }}>工小策</div>
          <div className="muted" style={{ fontSize: 12.5 }}>银行营销风控智能体平台</div>
        </div>
      </div>

      <Descriptions size="small" column={1} bordered>
        <Descriptions.Item label="版本">v4.0.0</Descriptions.Item>
        <Descriptions.Item label="技术栈">React 18 · Ant Design 5 · Vite 6</Descriptions.Item>
        <Descriptions.Item label="数据">浏览器 localStorage，无后端</Descriptions.Item>
        <Descriptions.Item label="模型端口">
          <code className="mono">core/ports.js · invokeModel()</code>
        </Descriptions.Item>
        <Descriptions.Item label="图谱端口">
          <code className="mono">core/ports.js · graphQuery()</code>
        </Descriptions.Item>
        <Descriptions.Item label="触达端口">
          <code className="mono">core/ports.js · deliver()</code>
        </Descriptions.Item>
        <Descriptions.Item label="系统说明">
          <Link to="/info">架构、数据链路、角色授权与演示主线</Link>
        </Descriptions.Item>
      </Descriptions>
    </div>
  );
}
