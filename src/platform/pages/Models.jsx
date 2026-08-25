/* 工小数 · 特征与模型
 * 展示原始事实 → 特征 → 模型 → 线索的血缘，以及每条线索"为什么是它"。
 * 这一层是本平台产出的，工小策只按分值领走线索，不参与打分。
 */
import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Card, Table, Tag, Button, Row, Col, Statistic, Segmented, Progress,
  Descriptions, Drawer, Space, Alert, Empty, App as AntApp, Tooltip,
} from 'antd';
import { motion } from 'motion/react';
import { fetchFeatures, fetchModels, fetchLeads, fetchLakeCustomers } from '../../core/db/repo.js';
import { isConfigured } from '../../core/db/client.js';
import { FEATURE_CATALOG } from '../../core/lake/features.js';
import { MODEL_KIND_LABEL } from '../../core/lake/modelConfig.js';
import { PageHeader, EmptyState, LevelTag } from '../../components/Common.jsx';
import { GroupedHBar } from '../../components/Charts.jsx';
import { useMotionPrefs } from '../../shell/MotionProvider.jsx';

const KIND_COLOR = { scorecard: 'blue', anomaly: 'purple', graph: 'cyan' };

export default function Models({ embedded = false }) {
  const nav = useNavigate();
  const { message } = AntApp.useApp();
  const { enabled } = useMotionPrefs();

  const [tab, setTab] = useState('models');
  const [models, setModels] = useState([]);
  const [leads, setLeads] = useState([]);
  const [features, setFeatures] = useState([]);
  const [custName, setCustName] = useState({}); // 客户号 → 名称，直接读湖表，不走内存 store
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState(null);

  const remote = isConfigured();

  const load = useCallback(async () => {
    if (!isConfigured()) return;
    setLoading(true);
    try {
      const [m, l, f, c] = await Promise.all([
        fetchModels(), fetchLeads(200), fetchFeatures(), fetchLakeCustomers(),
      ]);
      setModels(m);
      setLeads(l);
      setFeatures(f);
      setCustName(Object.fromEntries(c.map((x) => [x.id, x.name])));
    } catch (e) {
      message.error(`读取失败：${e.message}`);
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => { load(); }, [load]);

  if (!remote) {
    return (
      <>
        <Card size="small">
          <EmptyState
            text="尚未连库"
            hint="特征与模型层要读 lake_features / lake_models / lake_signals，请先连接数据库并生成数据。"
            action={<Button type="primary" onClick={() => nav('/lake')}>去造数与库表</Button>}
          />
        </Card>
      </>
    );
  }

  const scorecards = models.filter((m) => m.kind === 'scorecard');
  const fedFeatures = FEATURE_CATALOG.filter((f) => f.federated);
  const sampleFeat = features[0];
  const labeled = features.filter((f) => f.label_bad != null);
  const badRate = labeled.length
    ? (labeled.filter((f) => f.label_bad).length / labeled.length) * 100 : 0;

  return (
    <>
      {!embedded && (
        <PageHeader
          icon="evals"
          title="特征与模型"
          extra={<Button loading={loading} onClick={load}>刷新</Button>}
        />
      )}

      <Row gutter={[12, 12]} style={{ marginBottom: 14 }}>
        <Col xs={12} md={6}><Card size="small"><Statistic title="特征宽表" value={features.length} suffix="户" /></Card></Col>
        <Col xs={12} md={6}><Card size="small"><Statistic title="特征项" value={FEATURE_CATALOG.length} suffix="个" /></Card></Col>
        <Col xs={12} md={6}><Card size="small"><Statistic title="在用模型" value={models.length} suffix="个" /></Card></Col>
        <Col xs={12} md={6}><Card size="small"><Statistic title="模型线索" value={leads.length} suffix="条" /></Card></Col>
      </Row>

      <Segmented
        value={tab}
        onChange={setTab}
        style={{ marginBottom: 14 }}
        options={[
          { label: `模型（${models.length}）`, value: 'models' },
          { label: `线索（${leads.length}）`, value: 'leads' },
          { label: '特征清单', value: 'features' },
        ]}
      />

      {/* ---------- 模型 ---------- */}
      {tab === 'models' && (
        <>
          <Card size="small" title="模型登记表" styles={{ body: { padding: 0 } }}>
            <Table
              size="small"
              rowKey="id"
              loading={loading}
              pagination={false}
              dataSource={models}
              locale={{ emptyText: <EmptyState text="还没有模型记录" hint="请在设置的数据湖页执行打分作业" /> }}
              columns={[
                {
                  title: '模型',
                  dataIndex: 'name',
                  render: (n, m) => (
                    <div>
                      <b>{n}</b>
                      <div style={{ fontSize: 11, color: 'var(--ink-3)' }}><code className="mono">{m.id}</code></div>
                    </div>
                  ),
                },
                {
                  title: '类型',
                  dataIndex: 'kind',
                  width: 120,
                  render: (k) => <Tag color={KIND_COLOR[k]}>{MODEL_KIND_LABEL[k] || k}</Tag>,
                },
                { title: '版本', dataIndex: 'version', width: 82, render: (v) => <span className="mono">v{v}</span> },
                {
                  title: '适用场景',
                  dataIndex: 'scene_codes',
                  width: 130,
                  render: (s) => (s || []).map((x) => <Tag key={x} className="mono">{x}</Tag>),
                },
                {
                  title: '指标',
                  dataIndex: 'metrics',
                  render: (m) => (m.ks != null
                    ? (
                      <Space size={12}>
                        <Tooltip title="Kolmogorov-Smirnov 统计量，好坏样本累计分布的最大差值">
                          <span>KS <b className="num">{m.ks}</b></span>
                        </Tooltip>
                        <span>AUC <b className="num">{m.auc}</b></span>
                        <span className="muted">样本 {m.samples} · 坏样本率 {(m.badRate * 100).toFixed(1)}%</span>
                        <Tag>{m.label === 'label_opp' ? '按转化标签评估' : '按 M2+ 标签评估'}</Tag>
                      </Space>
                    )
                    : (
                      <Space size={12} className="muted">
                        {m.evaluated != null && <span>评估 {m.evaluated} 户 · 命中 {m.hits} · 命中率 {(m.hitRate * 100).toFixed(1)}%</span>}
                        {m.nodes != null && <span>节点 {m.nodes} · 边 {m.edges} · 种子 {m.seeds} · {m.iterations} 轮收敛 · 命中 {m.hits}</span>}
                      </Space>
                    )),
                },
              ]}
            />
          </Card>

          {scorecards.length > 0 && (
            <Row gutter={[14, 14]} style={{ marginTop: 14 }}>
              {scorecards.map((m) => (
                <Col xs={24} lg={12} key={m.id}>
                  <Card size="small" title={`${m.name} · 区分度`}>
                    <GroupedHBar
                      rows={[
                        { label: 'KS（区分度）', a: Math.round(m.metrics.ks * 100) },
                        { label: 'AUC（排序能力）', a: Math.round(m.metrics.auc * 100) },
                      ]}
                      nameA={`v${m.version}`}
                    />
                    <div className="muted" style={{ fontSize: 12, marginTop: 8, lineHeight: 1.7 }}>
                      观察点为当日，表现期为未来 90 天，
                      {m.metrics.label === 'label_opp' ? '按业务转化标签评估。' : '按 M2+ 逾期标签评估。'}
                    </div>
                  </Card>
                </Col>
              ))}
            </Row>
          )}
        </>
      )}

      {/* ---------- 线索 ---------- */}
      {tab === 'leads' && (
        <Card size="small" styles={{ body: { padding: 0 } }}>
          <Table
            size="small"
            rowKey="id"
            loading={loading}
            dataSource={leads}
            pagination={{ pageSize: 15, size: 'small' }}
            onRow={(l) => ({ onClick: () => setDetail(l), style: { cursor: 'pointer' } })}
            locale={{ emptyText: <EmptyState text="还没有模型线索" hint="请在设置的数据湖页执行打分作业" /> }}
            columns={[
              {
                title: '分值',
                dataIndex: 'score',
                width: 96,
                sorter: (a, b) => a.score - b.score,
                defaultSortOrder: 'descend',
                render: (s) => (
                  <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                    <Progress
                      type="circle" size={26} percent={Math.round(s)} showInfo={false}
                      strokeColor={s >= 85 ? 'var(--status-critical)' : s >= 70 ? 'var(--status-serious)' : 'var(--series-1)'}
                    />
                    <b className="num">{s}</b>
                  </span>
                ),
              },
              { title: '等级', dataIndex: 'level', width: 70, render: (l) => <LevelTag level={l} /> },
              { title: '场景', dataIndex: 'scene_code', width: 82, render: (v) => <span className="mono">{v}</span> },
              {
                title: '客户',
                dataIndex: 'customer_id',
                width: 150,
                render: (id) => (custName[id]
                  ? <span>{custName[id]}</span>
                  : <span className="mono">{id}</span>),
              },
              { title: '线索', dataIndex: 'title', ellipsis: true },
              {
                title: '模型',
                dataIndex: 'model',
                width: 190,
                render: (m, l) => <span className="muted mono" style={{ fontSize: 11.5 }}>{m} v{l.model_version}</span>,
              },
              {
                title: '状态',
                dataIndex: 'consumed',
                width: 82,
                render: (c) => (c ? <Tag>已消费</Tag> : <Tag color="green">待推送</Tag>),
              },
            ]}
          />
        </Card>
      )}

      {/* ---------- 特征清单 ---------- */}
      {tab === 'features' && (
        <Card size="small" title="特征清单" styles={{ body: { padding: 0 } }}>
          <Table
            size="small"
            rowKey="key"
            pagination={false}
            dataSource={FEATURE_CATALOG}
            columns={[
              { title: '特征', dataIndex: 'name', width: 190 },
              { title: '字段', dataIndex: 'key', width: 230, render: (v) => <code className="mono">{v}</code> },
              {
                title: '来源表',
                dataIndex: 'from',
                width: 175,
                render: (v, r) => <Tag color={r.federated ? 'purple' : 'default'} className="mono">{v}</Tag>,
              },
              { title: '算法', dataIndex: 'how' },
              {
                title: '样本值',
                dataIndex: 'key',
                key: 'v',
                width: 100,
                align: 'right',
                render: (k) => (sampleFeat && sampleFeat.features[k] != null
                  ? <span className="num">{String(sampleFeat.features[k])}</span>
                  : <span className="muted">—</span>),
              },
            ]}
          />
          <div style={{ padding: '10px 14px', borderTop: '1px solid var(--line-1)' }} className="muted">
            样本客户 <b>{sampleFeat ? sampleFeat.customer_id : '—'}</b> · 带标签样本 {labeled.length} 户 · 坏样本率 {badRate.toFixed(1)}%
          </div>
        </Card>
      )}

      {/* ---------- 线索详情 ---------- */}
      <Drawer
        title={detail ? `线索 ${detail.id}` : ''}
        open={!!detail}
        onClose={() => setDetail(null)}
        width={520}
      >
        {detail && (
          <>
            <Descriptions size="small" column={1} bordered>
              <Descriptions.Item label="分值">
                <b className="num" style={{ fontSize: 18 }}>{detail.score}</b>
                <LevelTag level={detail.level} />
              </Descriptions.Item>
              <Descriptions.Item label="场景"><span className="mono">{detail.scene_code}</span></Descriptions.Item>
              <Descriptions.Item label="客户">
                {custName[detail.customer_id] || detail.customer_id}
              </Descriptions.Item>
              <Descriptions.Item label="模型">
                <span className="mono">{detail.model} v{detail.model_version}</span>
              </Descriptions.Item>
            </Descriptions>

            <div style={{ fontWeight: 650, margin: '18px 0 8px' }}>判定依据</div>
            {(detail.reason_codes || []).map((r, i) => (
              <div key={i} className="analysis-point" style={{ fontSize: 12.5 }}>{r}</div>
            ))}

            <div style={{ fontWeight: 650, margin: '18px 0 8px' }}>贡献特征快照</div>
            <Descriptions size="small" column={1} bordered>
              {Object.entries(detail.features || {}).map(([k, v]) => {
                const cat = FEATURE_CATALOG.find((f) => f.key === k);
                return (
                  <Descriptions.Item
                    key={k}
                    label={(
                      <span>
                        {cat ? cat.name : k}
                        {cat?.federated && <Tag color="purple" style={{ marginLeft: 5 }}>联邦</Tag>}
                      </span>
                    )}
                  >
                    <span className="num">{String(v)}</span>
                  </Descriptions.Item>
                );
              })}
            </Descriptions>

            <div style={{ fontWeight: 650, margin: '18px 0 8px' }}>原始描述</div>
            <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.8 }}>{detail.detail}</div>
          </>
        )}
      </Drawer>
    </>
  );
}
