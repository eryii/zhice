/* 工小策 · 设置
 *
 * 所有"这是个演示"的东西都收在这里：剧本造数、时间旅行、一键重置、mock 端口开关。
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
import { clock } from '../core/clock.js';
import { on } from '../core/bus.js';
import { run, checkEscalation } from '../core/engine.js';
import { fmtClock, fmtTime } from '../core/format.js';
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
            { key: 'demo', label: <span><ActionIcon name="demo" /> 演示与数据</span>, children: <DemoConsole /> },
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

/* ============================================================
 * 演示与数据（原演示控制台）
 * ============================================================ */
const BEATS = [
  { key: 'rk01-high', scene: 'RK-01', scenario: 'highrisk', label: 'RK-01 舆情 · 高风险（宏远建设）', note: '走完整 6 智能体；红色风险会自动冻结该客户在途营销工单（双擎联动）' },
  { key: 'rk01-guard', scene: 'RK-01', scenario: 'guardrail', label: 'RK-01 · 触发合规检查', note: '初稿含「必然违约」与明文手机号 / 证件号，看审查员打回重写与脱敏' },
  { key: 'rk01-timeout', scene: 'RK-01', scenario: 'timeout', label: 'RK-01 · AI 超时降级', note: '模型端口责任链降级为规则模板，degraded 标记进 Trace' },
  { key: 'rk02', scene: 'RK-02', scenario: 'normal', label: 'RK-02 担保圈传导排查', note: '也可以去宏远建设的客户信息 图谱上点「查一圈」' },
  { key: 'rk07', scene: 'RK-07', scenario: 'normal', label: 'RK-07 逾期劣变（天顺纺织）' },
  { key: 'rk09', scene: 'RK-09', scenario: 'normal', label: 'RK-09 到期提醒（跳过 AI，直发邮件）', note: 'squad=[筛选员, 分发员]，流水线上分析员与建议员不会点亮' },
  { key: 'rk11', scene: 'RK-11', scenario: 'normal', label: 'RK-11 行业资讯直达（不生成工单）' },
  { key: 'mk01', scene: 'MK-01', scenario: 'normal', label: 'MK-01 新注册企业拓展（批量 2 户）' },
  { key: 'mk07', scene: 'MK-07', scenario: 'normal', label: 'MK-07 集团融资商机', note: '建议员后有人工确认点；分析里含 RK-03 集团授信风险预检结论' },
  { key: 'rk03', scene: 'RK-03', scenario: 'normal', label: 'RK-03 集团统一授信超限（星辰集团）', note: '按股权关系归并 4 家成员户，区分「已超限」与「在途申请批复后超限」' },
  { key: 'rk05', scene: 'RK-05', scenario: 'normal', label: 'RK-05 受托支付资金回流（星辰置业）', note: '红色风险，会冻结星辰置业在途的营销工单——第二个双擎联动样本' },
  { key: 'rk10', scene: 'RK-10', scenario: 'normal', label: 'RK-10 可疑交易线索（恒信商贸）', note: '合规条线：Skill 强制「疑似」措辞，是否报送留给反洗钱岗' },
  { key: 'mk02', scene: 'MK-02', scenario: 'normal', label: 'MK-02 供应链拓客（迅达精密）', note: '取数会走关系图谱，判断依据来自核心企业中核装备那一侧' },
  { key: 'mk04', scene: 'MK-04', scenario: 'normal', label: 'MK-04 代发客群零售转化（刘芳）', note: '个人客户，取数集合里没有授信敞口；派单落到零售客户经理' },
  { key: 'mk09', scene: 'MK-09', scenario: 'normal', label: 'MK-09 到期续作商机（东部电力）', note: '与 RK-09 同源信号，靠履约表现分流到营销侧' },
  { key: 'mk10', scene: 'MK-10', scenario: 'normal', label: 'MK-10 大额资金流出挽留（精工液压）', note: '异常检测模型 outflow_burst 的落点' },
];

function DemoConsole() {
  const state = useStore();
  const nav = useNavigate();
  const { message, modal } = AntApp.useApp();
  const { enabled, dur } = useMotionPrefs();

  const [busy, setBusy] = useState(null);
  const [result, setResult] = useState(null);
  const [replaying, setReplaying] = useState(false);
  const [replayLog, setReplayLog] = useState([]);
  const [, tick] = useState(0);

  useEffect(() => {
    const t = setInterval(() => tick((v) => v + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const fire = async (b) => {
    setBusy(b.key);
    setResult(null);
    try {
      const res = await run(b.scene, { scenario: b.scenario, source: 'console', autoConfirm: true });
      setResult({ ...res.run, _orderId: res.order?.id, _label: b.label });
    } catch (e) {
      message.error(e.message);
    } finally {
      setBusy(null);
    }
  };

  const replay = async () => {
    setReplaying(true);
    setReplayLog([]);
    const say = (t) => setReplayLog((l) => [{ time: Date.now(), text: t }, ...l]);
    const seq = [['RK-01', 'highrisk'], ['RK-02', 'normal'], ['RK-09', 'normal'], ['MK-01', 'normal']];
    for (const [sc, scen] of seq) {
      say(`▶ 触发 ${sc} …`);
      // eslint-disable-next-line no-await-in-loop
      const res = await run(sc, { scenario: scen, source: 'replay', fast: true, autoConfirm: true });
      say(`${sc} 完成：工单 ${res.run.counts.orders}，触达 ${res.run.counts.delivered}`);
    }
    say('回放完成——驾驶舱、工作台、收件箱、台账均已更新');
    setReplaying(false);
    message.success('回放完成');
  };

  const reset = () => {
    modal.confirm({
      title: '一键重置演示数据',
      content: '清空浏览器内全部演示数据并恢复初始剧本，外观设置予以保留。',
      okText: '确认重置',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: () => {
        store.reset();
        nav('/dashboard');
      },
    });
  };

  const speed = clock.speed();
  const drift = clock.drift();

  return (
    <div>
      <Alert
        type="warning"
        showIcon
        style={{ marginBottom: 16 }}
        message="演示辅助功能"
        description="生产部署中线索由定时调度自数据仓库获取，本页不予提供。"
      />

      <Row gutter={[14, 14]}>
        <Col xs={24} lg={14}>
          <Card size="small" title="剧本触发" extra={<span className="hint">造数并执行一次完整推送</span>}>
            {BEATS.map((b) => (
              <div key={b.key} style={{
                display: 'flex', gap: 12, alignItems: 'flex-start',
                padding: '9px 0', borderBottom: '1px dashed var(--line-1)',
              }}>
                <Button
                  size="small"
                  loading={busy === b.key}
                  disabled={!!busy && busy !== b.key}
                  onClick={() => fire(b)}
                  style={{ flex: '0 0 auto' }}
                >
                  {b.label}
                </Button>
                {b.note && (
                  <span className="muted" style={{ fontSize: 11.5, paddingTop: 4, lineHeight: 1.5 }}>{b.note}</span>
                )}
              </div>
            ))}

            <AnimatePresence>
              {result && (
                <motion.div
                  initial={enabled ? { opacity: 0, y: 8 } : false}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: dur(0.25) }}
                  style={{
                    marginTop: 14, padding: 12,
                    border: '1px solid var(--status-good)', borderRadius: 10,
                    background: 'color-mix(in srgb, var(--status-good) 5%, transparent)',
                  }}
                >
                  <div style={{ fontSize: 13, marginBottom: 8 }}>
                    <b>{result.scene}</b> 完成 · 工单 {result.counts.orders} / 触达 {result.counts.delivered}
                    {result.guardrails > 0 && <Tag color="orange" style={{ marginLeft: 8 }}>合规命中 {result.guardrails}</Tag>}
                    {result.degraded && <Tag color="red" icon={<ActionIcon name="warn" />}>降级</Tag>}
                  </div>
                  <Space wrap>
                    <Button size="small" type="primary" onClick={() => nav(`/trace/${result.id}`)} icon={<PageIcon name="trace" />}>Trace</Button>
                    {result._orderId && <Button size="small" onClick={() => nav(`/order/${result._orderId}`)} icon={<PageIcon name="orders" />}>工单</Button>}
                    <Button size="small" onClick={() => nav(`/scene/${result.scene}`)} icon={<PageIcon name="scenes" />}>去场景配置</Button>
                    <Button size="small" onClick={() => nav('/inbox')} icon={<PageIcon name="inbox" />}>收件箱</Button>
                  </Space>
                </motion.div>
              )}
            </AnimatePresence>
          </Card>
        </Col>

        <Col xs={24} lg={10}>
          <Card size="small" title="一键回放" extra={<span className="hint">约 15 秒</span>}>
            <div className="muted" style={{ fontSize: 12.5, marginBottom: 10 }}>
              高风险舆情 → 担保圈排查 → 到期提醒 → 新企业拓展
            </div>
            <Button type="primary" icon={<ActionIcon name="replay" />} loading={replaying} onClick={replay}>开始回放</Button>
            {replayLog.length > 0 && (
              <div className="event-stream" style={{ marginTop: 12, maxHeight: 190 }}>
                {replayLog.map((l, i) => (
                  <div className="event-line" key={i}>
                    <span className="ev-time">{fmtClock(l.time)}</span>
                    <span>{l.text}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card size="small" title="虚拟时钟" style={{ marginTop: 14 }}>
            <Descriptions size="small" column={1} colon={false}>
              <Descriptions.Item label="当前虚拟时间">
                <span className="mono" style={{ fontWeight: 600 }}>{fmtTime(clock.now())}</span>
              </Descriptions.Item>
              <Descriptions.Item label="倍率">
                <span className="mono">{speed}×</span>
                {speed !== 1 && <Tag color="gold" style={{ marginLeft: 6 }}>加速中</Tag>}
              </Descriptions.Item>
              <Descriptions.Item label="偏移">
                <span className="mono">
                  {Math.abs(drift) < 60e3 ? '与真实时间同步' : `${(drift / 3600e3).toFixed(1)} 小时`}
                </span>
              </Descriptions.Item>
            </Descriptions>
            <Space wrap style={{ marginTop: 10 }}>
              <Button size="small" icon={<ActionIcon name="fastforward" />} onClick={() => {
                clock.jump(4 * 3600e3);
                const n = checkEscalation();
                message.info(`已拨快 4 小时${n ? `，${n} 条工单超时升级` : ''}`);
              }}>
                拨快 4 小时
              </Button>
              <Button size="small" icon={<ActionIcon name="fastforward" />} onClick={() => { clock.setSpeed(3600); message.info('时钟 3600×'); }}>
                3600×
              </Button>
              <Button size="small" onClick={() => { clock.reset(); message.info('时钟已复位'); }}>复位</Button>
              <Link to="/scheduler"><Button size="small" type="link">调度中心 →</Button></Link>
            </Space>
          </Card>

          <Card size="small" title="数据" style={{ marginTop: 14 }}>
            <Descriptions size="small" column={2} colon={false}>
              <Descriptions.Item label="工单">{state.orders.length}</Descriptions.Item>
              <Descriptions.Item label="推送">{state.runs.length}</Descriptions.Item>
              <Descriptions.Item label="消息">{state.inbox.length}</Descriptions.Item>
              <Descriptions.Item label="审计">{state.audit.length}</Descriptions.Item>
            </Descriptions>
            <Button danger block icon={<ActionIcon name="reset" />} style={{ marginTop: 12 }} onClick={reset}>
              一键重置演示数据（10 秒重来）
            </Button>
            <div className="muted" style={{ fontSize: 11.5, marginTop: 8, lineHeight: 1.6 }}>
              数据存于浏览器 localStorage，重置后保留外观设置。
            </div>
          </Card>
        </Col>
      </Row>
    </div>
  );
}

/* ============================================================
 * 数据源（三个端口的 mock / 真实开关）
 * ============================================================ */
/* 这两个端口留在 Mock 不是「选择用假的」，是真实现还没接——说清楚，别让人误会 */
const NOT_IMPLEMENTED = {
  graph: '当前为内存图遍历，数据取自 lake_relations；切真需接外部图数据库',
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
          description="当前每次推送的分析都会走责任链降级为规则模板，Trace 上标 degraded。请在下方「模型接入」填写端点与密钥，或把模型端口切回 Mock。"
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
          <div className="muted" style={{ fontSize: 12.5 }}>银行营销风控双擎智能体平台</div>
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
