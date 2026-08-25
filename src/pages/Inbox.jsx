/* 工小策 · 员工收件箱（四渠道聚合 + 四态回执） */
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, Segmented, Badge, Tooltip, Tabs } from 'antd';
import { DesktopOutlined, MobileOutlined } from '@ant-design/icons';
import { motion } from 'motion/react';
import { useStore, store } from '../core/store.js';
import { on } from '../core/bus.js';
import { fmtAgo } from '../core/format.js';
import { CHANNELS } from '../core/ports.js';
import { ChannelIcon } from '../icons.jsx';
import { PageHeader, EmptyState } from '../components/Common.jsx';
import { OrderTable } from '../components/OrderTable.jsx';
import { useMotionPrefs } from '../shell/MotionProvider.jsx';
import { PhonePreview } from '../components/PhonePreview.jsx';

const RECEIPT_STEPS = ['sent', 'delivered', 'read', 'clicked'];
const countAllUnread = (list) => list.filter((m) => m.receipt !== 'read' && m.receipt !== 'clicked').length;
const RECEIPT_NAME = { sent: '发送', delivered: '送达', read: '已读', clicked: '已点击' };

export default function Inbox() {
  const state = useStore();
  const nav = useNavigate();
  const { enabled, dur } = useMotionPrefs();
  const [ch, setCh] = useState('all');
  const [view, setView] = useState('list');
  const [pane, setPane] = useState('orders');
  const [kind, setKind] = useState('todo');
  const [, force] = useState(0);

  // 回执是异步推进的，订阅一下让进度条实时走
  useEffect(() => on('inbox:update', () => force((v) => v + 1)), []);

  const role = store.role();
  const todo = store.myOrders(state.role, 'todo');
  const done = store.myOrders(state.role, 'done');
  const mine = state.orders.filter((o) => o.assignee === state.role);
  const orderMap = { todo, done, all: mine };
  const all = state.inbox.filter((m) => m.to === state.role);
  const msgs = (ch === 'all' ? all : all.filter((m) => m.channel === ch))
    .slice()
    .sort((a, b) => b.time - a.time);

  const countOf = (key) => all.filter(
    (m) => m.channel === key && m.receipt !== 'read' && m.receipt !== 'clicked',
  ).length;

  const open = (m) => {
    m.receipt = m.orderId ? 'clicked' : 'read';
    store.save();
    if (m.orderId) nav(`/order/${m.orderId}`);
  };

  return (
    <>
      <PageHeader
        icon="inbox"
        title="我的收件箱"
        desc={`${role.title}`}
        extra={(
          <Segmented
            value={view}
            onChange={setView}
            options={[
              { value: 'list', label: <Tooltip title="桌面端列表"><DesktopOutlined /></Tooltip> },
              { value: 'phone', label: <Tooltip title="移动端触点"><MobileOutlined /></Tooltip> },
            ]}
          />
        )}
      />

      {view === 'phone' ? (
        <Card size="small" styles={{ body: { padding: '20px 0' } }}>
          <PhonePreview />
        </Card>
      ) : (
      <Card size="small" styles={{ body: { paddingTop: 0 } }}>
      <Tabs
        activeKey={pane}
        onChange={setPane}
        items={[
          { key: 'orders', label: <span>待办工单{todo.length > 0 && <Badge count={todo.length} size="small" offset={[6, -2]} />}</span> },
          { key: 'msgs', label: <span>消息{countAllUnread(all) > 0 && <Badge count={countAllUnread(all)} size="small" offset={[6, -2]} />}</span> },
        ]}
      />

      {pane === 'orders' ? (
        <>
          <Segmented
            value={kind}
            onChange={setKind}
            style={{ marginBottom: 12 }}
            options={[
              { label: `待我处理（${todo.length}）`, value: 'todo' },
              { label: `我参与（${mine.length}）`, value: 'all' },
              { label: `我已办结（${done.length}）`, value: 'done' },
            ]}
          />
          <OrderTable
            orders={orderMap[kind]}
            valueColumn={role.line === 'rk' ? 'exposure' : 'value'}
            emptyText="当前身份没有此类工单"
            emptyHint={undefined}
          />
        </>
      ) : (
      <>
      <Segmented
        value={ch}
        onChange={setCh}
        style={{ marginBottom: 12 }}
        options={[
          { label: `全部（${all.length}）`, value: 'all' },
          ...Object.entries(CHANNELS).map(([key, c]) => ({
            value: key,
            label: (
              <Badge count={countOf(key)} size="small" offset={[6, -2]}>
                <span><ChannelIcon name={key} /> {c.name}</span>
              </Badge>
            ),
          })),
        ]}
      />

      <Card size="small" styles={{ body: { padding: 0 } }}>
        {msgs.length === 0
          ? <EmptyState text="当前身份此渠道暂无消息" hint={undefined} />
          : msgs.map((m, i) => {
            const stepIdx = RECEIPT_STEPS.indexOf(m.receipt);
            const unread = stepIdx < 2;
            const c = CHANNELS[m.channel] || { name: m.channel };
            return (
              <motion.div
                key={m.id}
                className={`inbox-item ${unread ? 'unread' : ''}`}
                onClick={() => open(m)}
                initial={enabled ? { opacity: 0, x: -6 } : false}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: dur(0.22), delay: dur(Math.min(i, 12) * 0.025) }}
              >
                <div className="ib-channel"><ChannelIcon name={m.channel} /></div>
                <div className="ib-body">
                  <div className="ib-title">
                    {m.title}
                    {unread && <Badge status="processing" style={{ marginLeft: 7 }} />}
                  </div>
                  <div className="ib-preview">{m.body}</div>
                  <div className="receipt-steps">
                    {RECEIPT_STEPS.map((s, si) => (
                      <span key={s} className={`rc ${si <= stepIdx ? 'on' : ''}`}>{RECEIPT_NAME[s]}</span>
                    ))}
                    <span style={{ marginLeft: 6, fontSize: 11, color: 'var(--ink-3)' }}>{fmtAgo(m.time)}</span>
                    {m.orderId && <span style={{ fontSize: 11, color: 'var(--brand)' }}>· 关联 {m.orderId}</span>}
                  </div>
                </div>
              </motion.div>
            );
          })}
      </Card>
      </>
      )}
      </Card>
      )}
    </>
  );
}
