/* 工小策 · 客户列表 */
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Card, Input, Table, Tag, Space } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import { useStore, store } from '../core/store.js';
import { fmtMoney } from '../core/format.js';
import { PageHeader, EmptyState } from '../components/Common.jsx';
import { profile } from '../core/org.js';

export default function Customers() {
  const state = useStore();
  const nav = useNavigate();
  const [q, setQ] = useState('');

  const kw = q.trim();
  // 客户同样受数据范围约束：客户经理只见名下客户，支行行长见本支行
  const list = store.scopedCustomers(state.role).filter(
    (c) => !kw || c.name.includes(kw) || c.industry.includes(kw) || c.tags.some((t) => t.includes(kw)),
  );

  return (
    <>
      <PageHeader
        icon="customers"
        title="客户信息"
        extra={(
          <Input
            allowClear
            prefix={<SearchOutlined style={{ color: 'var(--ink-3)' }} />}
            placeholder="搜索客户名 / 行业 / 标签"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            style={{ width: 260 }}
          />
        )}
      />

      <Card size="small" styles={{ body: { padding: 0 } }}>
        <Table
          size="small"
          rowKey="id"
          dataSource={list}
          pagination={list.length > 14 ? { pageSize: 14, size: 'small' } : false}
          onRow={(c) => ({ onClick: () => nav(`/customer/${c.id}`), style: { cursor: 'pointer' } })}
          locale={{ emptyText: <EmptyState text={`没有匹配「${kw}」的客户`} /> }}
          columns={[
            {
              title: '客户',
              dataIndex: 'name',
              render: (n, c) => <Link to={`/customer/${c.id}`} style={{ fontWeight: 600 }}>{n}</Link>,
            },
            {
              title: '类型 / 行业',
              dataIndex: 'industry',
              width: 160,
              render: (v, c) => <span className="muted">{c.type} · {v}</span>,
            },
            { title: '评级', dataIndex: 'rating', width: 72 },
            {
              title: '归属',
              dataIndex: 'org',
              width: 130,
              render: (org, c) => (
                <div>
                  {org}
                  <div style={{ fontSize: 11, color: 'var(--ink-3)' }}>{profile(c.managerId)?.name || '待分配'}</div>
                </div>
              ),
            },
            {
              title: '用信敞口',
              dataIndex: ['exposure', 'used'],
              width: 110,
              align: 'right',
              sorter: (a, b) => a.exposure.used - b.exposure.used,
              render: (v) => (v ? <span className="num">{fmtMoney(v)}</span> : <span className="muted">—</span>),
            },
            {
              title: '标签',
              dataIndex: 'tags',
              width: 200,
              render: (tags) => (
                <Space size={[0, 4]} wrap>
                  {tags.map((t) => (
                    <Tag key={t} color={t.includes('担保圈') || t === '关注类' ? 'orange' : undefined}>{t}</Tag>
                  ))}
                </Space>
              ),
            },
          ]}
        />
      </Card>
    </>
  );
}
