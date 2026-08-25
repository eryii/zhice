/* 工小策 · 工单表格
 * 三个工作台共用一套列定义，保证同一条工单在哪都长一个样。
 */
import { Link, useNavigate } from 'react-router-dom';
import { Table, Space } from 'antd';
import { store } from '../core/store.js';
import { fmtMoney, fmtCountdown } from '../core/format.js';
import { StatusTag, LevelTag, SlaText, EmptyState } from './Common.jsx';

const ACTIVE = ['NEW', 'WORKING', 'ESCALATED'];

export function orderColumns({ valueColumn = 'value' } = {}) {
  return [
    {
      title: '工单 / 场景',
      dataIndex: 'id',
      width: 148,
      render: (id, o) => (
        <div>
          <Link to={`/order/${id}`} style={{ fontWeight: 600 }}>{id}</Link>
          <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{o.scene}</div>
        </div>
      ),
    },
    {
      title: '客户',
      dataIndex: 'customerId',
      width: 150,
      render: (cid) => {
        const c = store.customer(cid);
        return c ? <Link to={`/customer/${c.id}`}>{c.name}</Link> : <span className="muted">—</span>;
      },
    },
    {
      title: 'AI 摘要',
      dataIndex: 'aiSummary',
      ellipsis: true,
      render: (s) => <span style={{ color: 'var(--ink-2)' }}>{s}</span>,
    },
    {
      title: '等级 / 状态',
      dataIndex: 'status',
      width: 150,
      render: (st, o) => (
        <Space size={0} wrap>
          <LevelTag level={o.level} />
          <StatusTag status={st} />
        </Space>
      ),
    },
    {
      title: 'SLA',
      dataIndex: 'slaDue',
      width: 92,
      sorter: (a, b) => (a.slaDue || 9e15) - (b.slaDue || 9e15),
      render: (due, o) => <SlaText sla={due && ACTIVE.includes(o.status) ? fmtCountdown(due) : null} />,
    },
    valueColumn === 'value'
      ? {
        title: '预估价值',
        dataIndex: 'value',
        width: 118,
        align: 'right',
        sorter: (a, b) => (a.value || 0) - (b.value || 0),
        render: (v, o) => (v
          ? (
            <div>
              <div className="num" style={{ fontWeight: 600 }}>{fmtMoney(v)}</div>
              {o.prob && <div style={{ fontSize: 11, color: 'var(--ink-3)' }}>成功率 {(o.prob * 100).toFixed(0)}%</div>}
            </div>
          )
          : <span className="muted">—</span>),
      }
      : {
        title: '客户敞口',
        dataIndex: 'customerId',
        key: 'exposure',
        width: 108,
        align: 'right',
        render: (cid) => {
          const c = store.customer(cid);
          return c && c.exposure.used
            ? <span className="num">{fmtMoney(c.exposure.used)}</span>
            : <span className="muted">—</span>;
        },
      },
  ];
}

export function OrderTable({ orders, valueColumn, emptyText, emptyHint, emptyAction, ...rest }) {
  const nav = useNavigate();
  return (
    <Table
      size="small"
      rowKey="id"
      dataSource={orders}
      columns={orderColumns({ valueColumn })}
      pagination={orders.length > 12 ? { pageSize: 12, size: 'small', showSizeChanger: false } : false}
      onRow={(o) => ({
        onClick: (e) => {
          if (e.target.closest('a,button')) return;
          nav(`/order/${o.id}`);
        },
        style: { cursor: 'pointer' },
      })}
      locale={{ emptyText: <EmptyState text={emptyText || '暂无工单'} hint={emptyHint} action={emptyAction} /> }}
      {...rest}
    />
  );
}
