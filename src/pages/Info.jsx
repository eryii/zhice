/* 工小策 · 系统说明（隐藏页，不进导航）
 *
 * 与系统功能无关、仅用于阐释设计的内容全部集中于此：
 * 分层架构、数据加工链路、六步闭环与角色分工、页面授权矩阵、技术约束。
 * 业务页面因此不再承载解释性文字。
 */
import { useNavigate, Link } from 'react-router-dom';
import { ArrowLeftOutlined } from '@ant-design/icons';
import {
  Card, Row, Col, Table, Tag, Space, Steps, Descriptions, Anchor, Divider, Button,
} from 'antd';
import { useStore } from '../core/store.js';
import { ROLES, ROLE_NAV, SCOPE_LABEL, AGENTS } from '../core/seed.js';
import { ALL_ITEMS } from '../shell/nav.js';
import { FEATURE_CATALOG } from '../core/lake/features.js';
import { ALL_MODELS, MODEL_KIND_LABEL } from '../core/lake/modelConfig.js';
import { Logo } from '../components/Logo.jsx';
import { RoleIcon, AgentIcon, PageIcon } from '../icons.jsx';

const LOOP = [
  { no: 1, name: '感知', agent: 'filter', actor: null, surface: '无人值守 · cron',
    what: '定时调度自工小数读取模型线索，按分值降序领取，去重合并并初判紧急度。' },
  { no: 2, name: '洞察', agent: 'assess', actor: null, surface: '无人值守',
    what: '查询客户信息 与关系图谱，汇集画像、敞口、担保圈与政策条文形成上下文。' },
  { no: 3, name: '研判', agent: 'assess', actor: null, surface: '无人值守',
    what: '输出结构化结论：结论、要点、每点的 evidence 引用与置信度。' },
  { no: 4, name: '决策', agent: 'assess', actor: 'wang', surface: '桌面端 · 场景配置确认点',
    what: '生成行动建议与话术；高风险及集团业务在此暂停，由支行行长确认。' },
  { no: 5, name: '行动', agent: 'dispatch', actor: 'zhang', surface: '移动端 · 企业微信待办',
    what: '审查放行后解析收件人并选择渠道，一线在移动端接单、拜访并回填结论。' },
  { no: 6, name: '进化', agent: null, actor: 'chen', surface: '桌面端 · 评测中心',
    what: '指标回流驾驶舱；工单反馈自动沉淀为评测用例，驱动下一版本迭代。' },
];

const PIPELINE = [
  { step: 1, title: '原始事实层', sub: '工小数直接落表',
    items: ['lake_txn_daily 逐日流水', 'lake_repayment 还款记录', 'lake_collateral 押品估值',
      'lake_filings 工商司法', 'lake_news 舆情原文'],
    note: '不含线索判定结果' },
  { step: 2, title: '特征层', sub: '跨表关联 · 时间窗聚合 · 结构占比 · 同比环比',
    items: [`${FEATURE_CATALOG.length} 个特征`, '经营回款占比及其环比变化', '日均余额环比',
      '放款到账天数（用于剔除误报）'],
    note: '均需跨表计算，单表无法得出' },
  { step: 3, title: '模型层', sub: '评分卡 · 异常检测 · 图传导',
    items: ALL_MODELS.map((m) => `${m.name} v${m.version}`),
    note: '结构化数据不经由大模型' },
  { step: 4, title: '线索层', sub: '含分值与判定依据',
    items: ['lake_signals', 'score / reason_codes / 特征快照', '由筛选员按分值顺序领取'],
    note: '判定依据可回溯至具体特征' },
];

const SURFACE_TAG = { mobile: { label: '移动端', color: 'green' }, desktop: { label: '桌面端', color: 'blue' } };

export default function Info() {
  const state = useStore();
  const nav = useNavigate();
  const pages = ALL_ITEMS.filter((it) => it.path !== '/settings');

  const matrixColumns = [
    {
      title: '页面', dataIndex: 'label', fixed: 'left', width: 160,
      render: (label, r) => (
        <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <PageIcon name={r.icon} style={{ color: 'var(--ink-3)' }} />
          <span>
            {label}
            <div style={{ fontSize: 11, color: 'var(--ink-3)' }}>{r.group}</div>
          </span>
        </span>
      ),
    },
    ...ROLES.map((role) => ({
      title: (
        <div style={{ textAlign: 'center', lineHeight: 1.4 }}>
          <RoleIcon name={role.position} style={{ color: 'var(--ink-3)' }} />
          <div style={{ fontSize: 11.5 }}>{role.name}</div>
          <div style={{ fontSize: 10, color: 'var(--ink-3)', fontWeight: 400 }}>{role.title.split(' · ')[0]}</div>
        </div>
      ),
      dataIndex: role.id, align: 'center', width: 90,
      render: (v) => (v
        ? <span style={{ color: 'var(--status-good-text)', fontSize: 13 }}>●</span>
        : <span style={{ color: 'var(--line-2)' }}>—</span>),
    })),
  ];

  const matrixRows = pages.map((it) => {
    const row = { key: it.path, ...it };
    ROLES.forEach((r) => { row[r.id] = (ROLE_NAV[r.id] || []).includes(it.path); });
    return row;
  });

  return (
    <div className="doc-shell">
      <header className="doc-topbar">
        <span className="doc-brand">
          <Logo size={24} />
          <span className="brand-name">工小策</span>
          <span className="doc-title">系统说明</span>
        </span>
        <Button
          type="text"
          icon={<ArrowLeftOutlined />}
          onClick={() => nav(-1)}
          style={{ marginLeft: 'auto' }}
        >
          返回
        </Button>
      </header>

      <main className="doc-content">
      <Anchor
        direction="horizontal"
        style={{ marginBottom: 16 }}
        items={[
          { key: 'a1', href: '#info-arch', title: '分层架构' },
          { key: 'a2', href: '#info-pipeline', title: '数据加工链路' },
          { key: 'a3', href: '#info-loop', title: '六步闭环' },
          { key: 'a4', href: '#info-role', title: '角色与授权' },
          { key: 'a5', href: '#info-tech', title: '技术约束' },
          { key: 'a6', href: '#info-demo', title: '演示主线' },
        ]}
      />

      {/* ---------- 分层架构 ---------- */}
      <Card size="small" title="分层架构" id="info-arch" style={{ marginBottom: 14 }}>
        <Descriptions size="small" column={1} bordered>
          <Descriptions.Item label="core/">
            数据与引擎层。不引入 React，不操作 DOM，过程通过事件总线广播。
          </Descriptions.Item>
          <Descriptions.Item label="core/ports.js">
            三个外部依赖出口：<code className="mono">invokeModel / graphQuery / deliver</code>，
            可在设置中逐个切换 mock 与真实实现。
          </Descriptions.Item>
          <Descriptions.Item label="core/db/">
            第四个出口：数据源。本地 Postgres 镜像库为记录系统，内存 store 为工作集，
            写操作先落内存再按脏行 diff 批量提交。
          </Descriptions.Item>
          <Descriptions.Item label="core/lake/">
            特征目录与模型登记表——两个平台共用的声明。造数与打分的实现在工小数
            （<code className="mono">platform/lake/</code>），不在本系统。
          </Descriptions.Item>
          <Descriptions.Item label="platform/">
            工小数 · 行内数据湖与用数平台，独立入口
            <code className="mono">platform.html</code>。本系统只读它的 lake_* 表。
          </Descriptions.Item>
          <Descriptions.Item label="shell / components / pages">
            界面层。不承载业务规则。
          </Descriptions.Item>
        </Descriptions>
      </Card>

      {/* ---------- 数据加工链路 ---------- */}
      <Card size="small" title="数据加工链路" id="info-pipeline" style={{ marginBottom: 14 }}>
        <div className="lineage">
          {PIPELINE.map((s) => (
            <div className="lineage-step" key={s.step}>
              <div className="lineage-head">
                <span className="lineage-no">{s.step}</span>
                <span>
                  <div className="lineage-title">{s.title}</div>
                  <div className="lineage-sub">{s.sub}</div>
                </span>
              </div>
              <ul className="lineage-list">
                {s.items.map((x, k) => <li key={k}>{x}</li>)}
              </ul>
              <div className="lineage-note">{s.note}</div>
            </div>
          ))}
        </div>

        <Divider style={{ margin: '18px 0 12px' }} />

        <Table
          size="small"
          rowKey="id"
          pagination={false}
          dataSource={ALL_MODELS}
          columns={[
            { title: '模型', dataIndex: 'name', width: 190 },
            { title: '类型', dataIndex: 'kind', width: 120, render: (k) => <Tag>{MODEL_KIND_LABEL[k]}</Tag> },
            { title: '版本', dataIndex: 'version', width: 80, render: (v) => <span className="mono">v{v}</span> },
            {
              title: '适用场景', dataIndex: 'scenes', width: 140,
              render: (s) => (s || []).map((x) => <Tag key={x} className="mono">{x}</Tag>),
            },
            {
              title: '方法', dataIndex: 'kind',
              key: 'method',
              render: (k) => ({
                scorecard: '分箱 + WOE + 加权求和，logistic 转概率；reason code 由 |WOE × 权重| 排序得出',
                anomaly: '基线窗口 robust z-score，要求越阈且连续多日成立，并支持排除项',
                graph: 'r = α·r₀ + (1−α)·Wᵀ·r 迭代至收敛，重启向量为各主体自身风险分',
              }[k]),
            },
          ]}
        />

        <div className="muted" style={{ fontSize: 12.5, marginTop: 12, lineHeight: 1.85 }}>
          建模口径：观察点为当日，表现期为未来 90 天。风控卡按 M2+ 逾期标签评估，
          营销卡按业务转化标签评估。标签在造数阶段按隐藏状态抽样生成，不由特征反推。
          <br />
          外部特征 <code className="mono">peer_debt_level_bin</code>、
          <code className="mono">tax_invoice_yoy_bin</code> 标记为 federated，值域仅 1~5 档：
          隐私计算约束下参与方不交换明细数据，仅交换建模结果。
        </div>
      </Card>

      {/* ---------- 六步闭环 ---------- */}
      <Card size="small" title="六步闭环" id="info-loop" style={{ marginBottom: 14 }}>
        <Steps size="small" current={5} style={{ marginBottom: 18 }}
          items={LOOP.map((s) => ({ title: s.name }))} />
        <Row gutter={[12, 12]}>
          {LOOP.map((s) => {
            const actor = s.actor ? ROLES.find((r) => r.id === s.actor) : null;
            const agent = s.agent ? AGENTS.find((a) => a.id === s.agent) : null;
            return (
              <Col xs={24} md={12} xl={8} key={s.no}>
                <div className="loop-step">
                  <div>
                    <span className="loop-step-no">{s.no}</span>
                    <span className="loop-step-name">{s.name}</span>
                  </div>
                  <div className="loop-step-body">{s.what}</div>
                  <Space size={6} wrap style={{ marginTop: 10 }}>
                    {agent && (
                      <span className="loop-role"><AgentIcon name={agent.id} />{agent.name}</span>
                    )}
                    {actor
                      ? (
                        <span className="loop-role" style={{ borderColor: 'var(--brand)', color: 'var(--brand)' }}>
                          <RoleIcon name={actor.position} />{actor.name} · {actor.title.split(' · ')[0]}
                        </span>
                      )
                      : <span className="loop-role">无人值守</span>}
                  </Space>
                  <div style={{ marginTop: 8, fontSize: 11.5, color: 'var(--ink-3)' }}>触点：{s.surface}</div>
                </div>
              </Col>
            );
          })}
        </Row>
      </Card>

      {/* ---------- 角色与授权 ---------- */}
      <Card size="small" title="角色定位" id="info-role" style={{ marginBottom: 14 }}>
        <Row gutter={[12, 12]}>
          {ROLES.map((r) => {
            const isCurrent = r.id === state.role;
            return (
              <Col xs={24} md={12} xl={8} key={r.id}>
                <div
                  className="loop-step"
                  style={isCurrent ? { borderColor: 'var(--brand)', boxShadow: '0 0 0 3px var(--brand-weak)' } : undefined}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                    <RoleIcon name={r.position} style={{ fontSize: 17, color: 'var(--brand)' }} />
                    <span>
                      <div style={{ fontSize: 14, fontWeight: 650 }}>
                        {r.name}
                        {isCurrent && <Tag color="blue" style={{ marginLeft: 7 }}>当前身份</Tag>}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{r.title}</div>
                    </span>
                  </div>
                  <div className="loop-step-body">{r.duty}</div>
                  <Space size={5} wrap style={{ marginTop: 8 }}>
                    <Tag color={SURFACE_TAG[r.surface].color}>{SURFACE_TAG[r.surface].label}</Tag>
                    <Tag>{SCOPE_LABEL[r.scope]}</Tag>
                    <Tag>{(ROLE_NAV[r.id] || []).length} 个页面</Tag>
                  </Space>
                  <div style={{ marginTop: 9, fontSize: 11.5, color: 'var(--ink-3)' }}>
                    落地页 <code className="mono">{r.home}</code>
                  </div>
                </div>
              </Col>
            );
          })}
        </Row>
      </Card>

      <Card size="small" title="页面授权矩阵" style={{ marginBottom: 14 }}>
        <Table size="small" columns={matrixColumns} dataSource={matrixRows}
          pagination={false} scroll={{ x: 760 }} />
        <div className="muted" style={{ fontSize: 12, marginTop: 10 }}>
          授权粒度为页面级。切换身份时菜单、数据范围与落地页同步变更，越权访问将跳转至该角色落地页。
        </div>
      </Card>

      {/* ---------- 技术约束 ---------- */}
      <Card size="small" title="技术约束" id="info-tech" style={{ marginBottom: 14 }}>
        <Descriptions size="small" column={1} bordered>
          <Descriptions.Item label="分模块">
            引擎不操作 DOM，界面不承载业务规则，二者通过事件总线通信。
          </Descriptions.Item>
          <Descriptions.Item label="mock 可换真">
            模型调用、图谱查询、触达通道各收敛为一个函数入口，
            切换至真实模式后未配置端点将显式报错，不静默回退。
          </Descriptions.Item>
          <Descriptions.Item label="全链路留痕">
            每次推送生成一棵 span 树（<Link to="/runs">运行台账</Link> → Trace），
            每次人工动作写<Link to="/audit">审计流水</Link>。
          </Descriptions.Item>
          <Descriptions.Item label="离线可用">
            本地模式不产生网络请求；接入工小数后若领取不到线索，自动回落至内置剧本。
          </Descriptions.Item>
        </Descriptions>
      </Card>

      {/* ---------- 演示主线 ---------- */}
      <Card size="small" title="演示主线" id="info-demo">
        <ol style={{ paddingLeft: 20, lineHeight: 2, fontSize: 13, margin: 0 }}>
          <li>驾驶舱查看双引擎指标 → 设置 · 演示与数据触发 RK-01 高风险剧本</li>
          <li>场景配置 · 编排页观察五步依次点亮 → 进入 Trace 看研判这一轮调了哪些工具、为什么调</li>
          <li>切换风控专员 → 收件箱 → 工单详情：模型判定、结构化分析、依据链、一键采纳</li>
          <li>由工单进入客户信息 → 展开担保圈 → 执行关联排查，营销工单同时被冻结</li>
          <li>Skill 治理回滚 rk01 至 v2.0.0 → 重新推送 → 输出缺失依据引用并触发合规检查</li>
          <li>评测中心执行回归对比 → 场景中心通过向导新增 MK-06 并跑通</li>
          <li>切换合规审查 → 合规检查中心核查命中明细并导出审计报告</li>
          <li>切换客户经理 → 收件箱切至移动端视图，查看一线接单形态</li>
        </ol>
        <div style={{ marginTop: 14 }}>
          <a onClick={() => nav('/settings?tab=demo')} style={{ cursor: 'pointer' }}>前往演示控制台 →</a>
        </div>
      </Card>
      </main>
    </div>
  );
}
