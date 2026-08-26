/* 工小策 · 推送运行台账 */
import { useNavigate } from 'react-router-dom';
import { Card, Table, Tag } from 'antd';
import { useStore } from '../core/store.js';
import { fmtTime, fmtDur } from '../core/format.js';
import { PageHeader, EngineTag, EmptyState } from '../components/Common.jsx';
import { ActionIcon } from '../icons.jsx';

const SOURCE_LABEL = {
  cron: '定时调度',
  console: '演示控制台',
  canvas: '场景配置',
  scene: '场景配置',
  scheduler: '调度中心',
  manual: '手工触发',
  replay: '一键回放',
  wizard: '向导创建',
  'related-scan': '关联排查',
};

export default function Runs() {
  const state = useStore();
  const nav = useNavigate();
  // 按时间倒序：引擎新跑的用 unshift 插在头部，种子历史台账却是升序 push 的，
  // 直接截断会截到错的一批，必须先排序再截。
  const runs = state.runs.slice().sort((a, b) => b.time - a.time).slice(0, 120);

  return (
    <>
      <PageHeader
        icon="runs"
        title="推送运行台账"
      />
      <Card size="small" styles={{ body: { padding: 0 } }}>
        <Table
          size="small"
          rowKey="id"
          dataSource={runs}
          pagination={{ pageSize: 20, size: 'small', showSizeChanger: false }}
          onRow={(r) => ({ onClick: () => nav(`/trace/${r.id}`), style: { cursor: 'pointer' } })}
          locale={{ emptyText: <EmptyState text="暂无运行记录" /> }}
          columns={[
            { title: '时间', dataIndex: 'time', width: 112, render: (t) => <span className="mono muted">{fmtTime(t)}</span> },
            { title: 'Run ID', dataIndex: 'id', width: 106, render: (v) => <span className="mono">{v}</span> },
            {
              title: '场景',
              dataIndex: 'scene',
              width: 128,
              render: (s, r) => <span><EngineTag engine={r.engine} /><b className="mono">{s}</b></span>,
            },
            {
              title: '来源',
              dataIndex: 'source',
              width: 104,
              render: (s) => <span className="muted">{SOURCE_LABEL[s] || s}</span>,
            },
            {
              title: '状态',
              dataIndex: 'status',
              width: 92,
              // 未知状态原来一律落到「成功」——interrupted 会被显示成绿色成功，
              // 比不显示还糟。这里显式列出每种状态。
              render: (st) => {
                if (st === 'degraded') return <Tag color="orange" icon={<ActionIcon name="warn" />}>降级</Tag>;
                if (st === 'running') return <Tag color="gold">运行中</Tag>;
                if (st === 'interrupted') return <Tag color="default" icon={<ActionIcon name="warn" />}>已中断</Tag>;
                if (st === 'ok') return <Tag color="green">成功</Tag>;
                return <Tag>{st}</Tag>;
              },
            },
            {
              title: '耗时',
              dataIndex: 'durMs',
              width: 82,
              align: 'right',
              sorter: (a, b) => a.durMs - b.durMs,
              render: (v) => <span className="mono">{fmtDur(v)}</span>,
            },
            {
              title: '信号 / 工单 / 触达',
              dataIndex: 'counts',
              width: 138,
              align: 'right',
              render: (c) => <span className="mono">{c.signals} / {c.orders} / {c.delivered}</span>,
            },
            {
              title: 'Skill 版本',
              dataIndex: 'skillVersion',
              width: 96,
              render: (v) => <span className="mono muted">v{v}</span>,
            },
            {
              title: '合规命中',
              dataIndex: 'guardrails',
              width: 90,
              align: 'right',
              sorter: (a, b) => a.guardrails - b.guardrails,
              render: (g) => (g
                ? <b className="num" style={{ color: 'var(--status-serious)' }}>{g}</b>
                : <span className="muted">0</span>),
            },
          ]}
        />
      </Card>
    </>
  );
}
