/* 工小策 · 合规检查中心 */
import { useMemo } from 'react';
import { Card, Table, Tag, Button, Row, Col, App as AntApp } from 'antd';
import { useStore, store } from '../core/store.js';
import { GUARDRAIL_RULES } from '../core/seed.js';
import { clock } from '../core/clock.js';
import { fmtTime } from '../core/format.js';
import { PageHeader, EmptyState } from '../components/Common.jsx';
import { BarChart, LineChart } from '../components/Charts.jsx';

function dayLabels(n) {
  const out = [];
  for (let d = n - 1; d >= 0; d--) {
    const t = new Date(clock.now() - d * 86400e3);
    out.push(`${t.getMonth() + 1}/${t.getDate()}`);
  }
  return out;
}

export default function Guardrails() {
  const state = useStore();
  const { message } = AntApp.useApp();
  const hits = state.guardrailHits;

  const byRule = useMemo(() => {
    const agg = {};
    hits.forEach((h) => { agg[h.rule] = (agg[h.rule] || 0) + 1; });
    return agg;
  }, [hits]);

  const trend = useMemo(() => {
    const now = clock.now();
    const arr = new Array(14).fill(0);
    hits.forEach((h) => {
      const d = Math.floor((now - h.time) / 86400e3);
      if (d >= 0 && d < 14) arr[14 - 1 - d] += 1;
    });
    return arr;
  }, [hits]);

  const distItems = GUARDRAIL_RULES
    .filter((r) => byRule[r.id])
    .map((r) => ({
      label: r.name.length > 5 ? r.name.slice(0, 4) : r.name,
      value: byRule[r.id],
      color: 'var(--series-2)',
      tipTitle: r.name,
      tip: '命中次数',
    }));

  const exportAudit = () => {
    const blob = new Blob(
      [JSON.stringify({ exportedAt: new Date().toISOString(), rules: GUARDRAIL_RULES, hits }, null, 2)],
      { type: 'application/json' },
    );
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'zhice-guardrail-audit.json';
    a.click();
    URL.revokeObjectURL(a.href);
    store.audit(store.role().name, '导出合规审计报告', `${hits.length} 条命中`);
    message.success('审计报告已导出');
  };

  return (
    <>
      <PageHeader
        icon="guardrails"
        title="合规检查中心"
        extra={<Button onClick={exportAudit}>导出审计报告 (JSON)</Button>}
      />

      <Row gutter={[14, 14]}>
        <Col xs={24} lg={14}>
          <Card size="small" title="检查规则（声明式策略）">
            <Table
              size="small"
              rowKey="id"
              pagination={false}
              dataSource={GUARDRAIL_RULES}
              columns={[
                { title: '规则', dataIndex: 'name', width: 130, render: (v) => <b>{v}</b> },
                { title: '说明', dataIndex: 'desc', ellipsis: true },
                { title: '命中后', dataIndex: 'action', width: 150 },
                {
                  title: '14d 命中',
                  dataIndex: 'id',
                  width: 88,
                  align: 'right',
                  render: (id) => (byRule[id]
                    ? <b className="num" style={{ color: 'var(--status-serious)' }}>{byRule[id]}</b>
                    : <span className="muted">0</span>),
                },
              ]}
            />
          </Card>
        </Col>
        <Col xs={24} lg={10}>
          <Card size="small" title="命中分布">
            {distItems.length
              ? <BarChart items={distItems} height={200} />
              : <EmptyState text="暂无命中记录" hint={undefined} />}
          </Card>
        </Col>
      </Row>

      <Card size="small" title="近 14 天命中趋势" style={{ marginTop: 14 }}>
        <LineChart
          labels={dayLabels(14)}
          series={[{ name: '命中次数', color: 'var(--series-2)', values: trend }]}
          unit=" 次"
        />
      </Card>

      <Card size="small" title={`命中明细（${hits.length}）`} style={{ marginTop: 14 }}>
        <Table
          size="small"
          rowKey={(h, i) => `${h.time}-${i}`}
          dataSource={hits.slice(0, 60)}
          pagination={hits.length > 15 ? { pageSize: 15, size: 'small' } : false}
          locale={{
            emptyText: <EmptyState
              text="暂无命中记录"
              hint={undefined}
            />,
          }}
          columns={[
            { title: '时间', dataIndex: 'time', width: 118, render: (t) => <span className="mono muted">{fmtTime(t)}</span> },
            {
              title: '规则',
              dataIndex: 'rule',
              width: 130,
              render: (r) => <Tag color="orange">{(GUARDRAIL_RULES.find((x) => x.id === r) || { name: r }).name}</Tag>,
            },
            { title: '场景', dataIndex: 'scene', width: 82 },
            { title: '详情', dataIndex: 'detail', ellipsis: true },
            { title: '处理', dataIndex: 'action', width: 140 },
          ]}
        />
      </Card>

    </>
  );
}
