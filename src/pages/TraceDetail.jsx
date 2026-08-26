/* 工小策 · 端到端 Trace（span 甘特 + 属性 + 事件） */
import { useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { Card, Tabs, Descriptions, Tag, Button, Table, Space, Result, Tooltip } from 'antd';
import { motion } from 'motion/react';
import { useStore, store } from '../core/store.js';
import { GUARDRAIL_RULES } from '../core/seed.js';
import { fmtTime, fmtDur } from '../core/format.js';
import { PageHeader, StatusTag, EngineTag, EmptyState } from '../components/Common.jsx';
import { AgentActivity } from '../components/AgentActivity.jsx';
import { useMotionPrefs } from '../shell/MotionProvider.jsx';
import { ActionIcon } from '../icons.jsx';

const KIND_COLOR = {
  squad: 'var(--line-2)',
  agent: 'var(--series-1)',
  tool: 'var(--series-3)',
  model: 'var(--series-5)',
  delivery: 'var(--series-4)',
  guardrail: 'var(--series-2)',
  graph: 'var(--series-3)',
};

/* step 是确定性步骤，agent 是真正的智能体（合并出 assess 之后才会出现）。
   两个都留着，Trace 上一眼能看出这一段是代码跑的还是模型自己决定的。 */
const KIND_NAME = {
  step: '步骤', agent: '智能体', tool: '工具', model: '模型',
  delivery: '触达', graph: '图谱', pipeline: '流水线',
};

export default function TraceDetail() {
  const { id } = useParams();
  const state = useStore();
  const nav = useNavigate();
  const { enabled, dur } = useMotionPrefs();
  // 默认落在智能体行为：甘特图讲耗时，这一页现在最该先回答的是「模型在干什么」
  const [tab, setTab] = useState('act');

  const r = store.run(id);
  if (!r) {
    return (
      <Result
        status="404" title="Run 不存在"
        extra={<Button type="primary" onClick={() => nav('/runs')}>返回运行台账</Button>}
      />
    );
  }

  const spans = r.spans || [];
  const total = Math.max(...spans.map((s) => s.end || s.start + 50), 100);
  const orders = state.orders.filter((o) => o.runId === r.id);
  const hits = state.guardrailHits.filter(
    (h) => Math.abs(h.time - r.time) < 60e3 && h.scene === r.scene,
  );

  const renderGantt = (list) => (
    <div>
      {list.map((s, i) => {
        /* 平方根刻度：真跑一次 model.invoke 是 62 秒、工具是 11 毫秒，
           线性刻度下所有工具都被压成一根竖线，整张图读不出任何东西。
           开方后量级差异被压缩，短 span 仍可见、长 span 仍然明显最长。 */
        const scale = (v) => Math.sqrt(Math.max(v, 0) / total) * 100;
        const start = scale(s.start);
        const width = Math.max(scale((s.end || s.start + 30) - s.start), 1.2);
        const attrs = Object.entries(s.attrs || {});
        return (
          <div key={s.spanId}>
            <div className="gantt-row">
              <div className="gantt-label" title={s.name}>
                {s.parentSpanId ? '└ ' : ''}{s.name}
              </div>
              <div className="gantt-track">
                <Tooltip
                  title={(
                    <div style={{ fontSize: 12 }}>
                      <div style={{ fontWeight: 600, marginBottom: 3 }}>{s.name}</div>
                      <div>{(s.end || 0) - s.start}ms · {KIND_NAME[s.kind] || s.kind}</div>
                      {attrs.map(([k, v]) => <div key={k}>{k}：{String(v)}</div>)}
                    </div>
                  )}
                >
                  <motion.div
                    className="gantt-bar"
                    style={{ left: `${start}%`, background: KIND_COLOR[s.kind] || 'var(--series-1)' }}
                    initial={enabled ? { width: 0 } : false}
                    animate={{ width: `${width}%` }}
                    transition={{ duration: dur(0.4), delay: dur(i * 0.03), ease: [0.22, 1, 0.36, 1] }}
                  />
                </Tooltip>
              </div>
              <div className="gantt-ms">
                {(s.end || 0) - s.start}ms {s.status !== 'ok' && <ActionIcon name="warn" style={{ color: 'var(--status-serious)' }} />}
              </div>
            </div>
            {attrs.length > 0 && (
              <div className="span-attrs">
                {attrs.map(([k, v]) => (
                  <span key={k} className="span-attr">
                    <span className="span-attr-k">{k}</span>
                    <span className="span-attr-v">{String(v)}</span>
                  </span>
                ))}
              </div>
            )}
            {(s.events || []).map((e, ei) => (
              <div key={ei} style={{ margin: '0 0 6px 220px', fontSize: 11, color: 'var(--status-serious)' }}>
                <ActionIcon name="event" /> {e.name}：{String(e.payload || '')}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );

  let body;
  if (!spans.length) {
    body = (
      <EmptyState
        text="历史台账数据未保留 span 明细"
        hint="这是预置的历史数据。触发一次新推送即可看到完整 Trace。"
        action={<Button size="small" type="primary" onClick={() => nav(`/scene/${r.scene}`)}>去场景配置跑一次</Button>}
      />
    );
  } else if (tab === 'act') {
    body = <AgentActivity run={r} />;
  } else if (tab === 'guardrail') {
    body = hits.length ? (
      <Table
        size="small"
        rowKey={(h, i) => i}
        pagination={false}
        dataSource={hits}
        columns={[
          {
            title: '规则',
            dataIndex: 'rule',
            width: 130,
            render: (x) => <Tag color="orange">{(GUARDRAIL_RULES.find((g) => g.id === x) || { name: x }).name}</Tag>,
          },
          { title: '详情', dataIndex: 'detail' },
          { title: '处理', dataIndex: 'action', width: 140 },
        ]}
      />
    ) : <EmptyState text="本次推送无合规检查命中" />;
  } else if (tab === 'out') {
    body = (
      <>
        {orders.length ? (
          <Table
            size="small"
            rowKey="id"
            pagination={false}
            dataSource={orders}
            onRow={(o) => ({ onClick: () => nav(`/order/${o.id}`), style: { cursor: 'pointer' } })}
            columns={[
              { title: '工单', dataIndex: 'id', width: 130, render: (v) => <Link to={`/order/${v}`}>{v}</Link> },
              { title: '客户', dataIndex: 'customerId', render: (c) => (store.customer(c) || {}).name || '—' },
              { title: '状态', dataIndex: 'status', width: 100, render: (s) => <StatusTag status={s} /> },
            ]}
          />
        ) : <EmptyState text="本次推送未生成工单（通道型场景）" />}
        <div className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>
          触达 {r.counts.delivered} 人次 · 回执见 <Link to="/inbox">收件箱</Link>
        </div>
      </>
    );
  } else {
    /* 按类型过滤时把祖先一并带出来。工具与模型调用现在是研判智能体的子 span，
       只按 kind 过滤会把父子关系切断——「智能体」标签看不到它调了什么工具，
       「工具调用」标签看不到是谁调的，而那层父子关系恰恰是现在最该看的。 */
    const byId = new Map(spans.map((x) => [x.spanId, x]));
    const keep = new Set();
    spans.filter((x) => x.kind === tab).forEach((x) => {
      keep.add(x.spanId);
      for (let p = x.parentSpanId; p && byId.has(p); p = byId.get(p).parentSpanId) keep.add(p);
    });
    const list = tab === 'all' ? spans : spans.filter((x) => keep.has(x.spanId));
    body = list.length ? renderGantt(list) : <EmptyState text="本次推送没有这类节点" />;
  }

  return (
    <>
      <PageHeader
        icon="trace"
        title={<span>Trace · <span className="mono">{r.id}</span></span>}
        desc={`${r.scene} · ${fmtTime(r.time)}`}
        tags={(
          <Space size={0} wrap>
            <EngineTag engine={r.engine} />
            <Tag className="mono">{r.scene}</Tag>
            <Tag color="blue" className="mono">Skill v{r.skillVersion}</Tag>
            {r.degraded && <Tag color="orange" icon={<ActionIcon name="warn" />}>含降级</Tag>}
          </Space>
        )}
        extra={<Button onClick={() => nav('/runs')}>← 运行台账</Button>}
      />

      <Card size="small">
        <Descriptions size="small" column={{ xs: 1, sm: 2, lg: 4 }} colon={false}>
          <Descriptions.Item label="耗时"><b className="mono">{fmtDur(r.durMs)}</b></Descriptions.Item>
          <Descriptions.Item label="来源">
            {r.source}{r.scenario && r.scenario !== 'normal' ? ` · 剧本 ${r.scenario}` : ''}
          </Descriptions.Item>
          <Descriptions.Item label="产出">
            信号 {r.counts.signals} · 工单 {r.counts.orders} · 触达 {r.counts.delivered}
          </Descriptions.Item>
          <Descriptions.Item label="合规命中">
            {r.guardrails
              ? <b style={{ color: 'var(--status-serious)' }}>{r.guardrails} 条</b>
              : <span className="muted">0</span>}
          </Descriptions.Item>
        </Descriptions>
      </Card>

      <Card size="small" style={{ marginTop: 14 }} styles={{ body: { paddingTop: 4 } }}>
        <Tabs
          activeKey={tab}
          onChange={setTab}
          items={[
            { key: 'act', label: '智能体行为' },
            { key: 'all', label: `全部节点（${spans.length}）` },
            { key: 'step', label: '步骤' },
            { key: 'agent', label: '智能体' },
            { key: 'model', label: '模型调用' },
            { key: 'tool', label: '工具调用' },
            { key: 'guardrail', label: `合规检查（${hits.length}）` },
            { key: 'out', label: '产出与回执' },
          ]}
        />
        {body}

        {spans.length > 0 && !['guardrail', 'out', 'act'].includes(tab) && (
          <div className="viz-legend" style={{ marginTop: 12 }}>
            {Object.entries(KIND_NAME).filter(([k]) => k !== 'pipeline').map(([k, n]) => (
              <span key={k}>
                <span className="swatch" style={{ background: KIND_COLOR[k] }} />
                {n}
              </span>
            ))}
            <span style={{ marginLeft: 'auto', color: 'var(--ink-3)' }}>
              {tab === 'all' ? '切到具体类型可展开每个节点的属性与事件' : '悬停条形看完整属性'}
            </span>
          </div>
        )}
      </Card>
    </>
  );
}
