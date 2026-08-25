/* 工小策 · 审计流水 */
import { useState } from 'react';
import { Card, Table, Tag, Input, Select, Space, Button, App as AntApp } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import { useStore, store } from '../core/store.js';
import { fmtTime } from '../core/format.js';
import { PageHeader, EmptyState } from '../components/Common.jsx';

const HOT = ['回滚', '联动', '新增场景', '状态流转'];

export default function Audit() {
  const state = useStore();
  const { message } = AntApp.useApp();
  const [q, setQ] = useState('');
  const [who, setWho] = useState('all');

  const people = Array.from(new Set(state.audit.map((a) => a.who)));
  const kw = q.trim();
  const list = state.audit.filter(
    (a) => (who === 'all' || a.who === who)
      && (!kw || a.action.includes(kw) || a.detail.includes(kw) || a.who.includes(kw)),
  );

  const exportCsv = () => {
    const rows = [['时间', '操作人', '动作', '明细']]
      .concat(list.map((a) => [fmtTime(a.time), a.who, a.action, a.detail.replace(/,/g, '，')]));
    const blob = new Blob(['﻿' + rows.map((r) => r.join(',')).join('\n')], { type: 'text/csv' });
    const el = document.createElement('a');
    el.href = URL.createObjectURL(blob);
    el.download = 'zhice-audit.csv';
    el.click();
    URL.revokeObjectURL(el.href);
    store.audit(store.role().name, '导出审计流水', `${list.length} 条`);
    message.success('审计流水已导出');
  };

  return (
    <>
      <PageHeader
        icon="audit"
        title="审计流水"
        extra={(
          <Space>
            <Select
              value={who}
              onChange={setWho}
              style={{ width: 130 }}
              options={[{ value: 'all', label: '全部操作人' }, ...people.map((p) => ({ value: p, label: p }))]}
            />
            <Input
              allowClear
              prefix={<SearchOutlined style={{ color: 'var(--ink-3)' }} />}
              placeholder="搜索动作或明细"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              style={{ width: 220 }}
            />
            <Button onClick={exportCsv}>导出 CSV</Button>
          </Space>
        )}
      />

      <Card size="small" styles={{ body: { padding: 0 } }}>
        <Table
          size="small"
          rowKey={(a, i) => `${a.time}-${i}`}
          dataSource={list}
          pagination={{ pageSize: 20, size: 'small', showSizeChanger: false }}
          locale={{ emptyText: <EmptyState text="没有匹配的审计记录" /> }}
          columns={[
            { title: '时间', dataIndex: 'time', width: 118, render: (t) => <span className="mono muted">{fmtTime(t)}</span> },
            { title: '操作人', dataIndex: 'who', width: 92 },
            {
              title: '动作',
              dataIndex: 'action',
              width: 170,
              render: (a) => <Tag color={HOT.some((h) => a.includes(h)) ? 'orange' : undefined}>{a}</Tag>,
            },
            { title: '明细', dataIndex: 'detail' },
          ]}
        />
      </Card>
    </>
  );
}
