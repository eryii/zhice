/* 工小策 · 营销工作台（列表 / 看板双视图） */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, Segmented, Button, App as AntApp, Tag } from 'antd';
import { motion, AnimatePresence } from 'motion/react';
import { useStore, store } from '../core/store.js';
import { clock } from '../core/clock.js';
import { fmtMoney } from '../core/format.js';
import { PageHeader, EmptyState } from '../components/Common.jsx';
import { OrderTable } from '../components/OrderTable.jsx';
import { useMotionPrefs } from '../shell/MotionProvider.jsx';

const COLUMNS = [
  { key: 'NEW', label: '待跟进', color: 'var(--series-1)' },
  { key: 'WORKING', label: '跟进中', color: 'var(--status-warning)' },
  { key: 'DONE', label: '已转化 / 办结', color: 'var(--status-good)' },
  { key: 'FROZEN', label: '已冻结', color: 'var(--status-critical)' },
];

export default function Marketing() {
  const state = useStore();
  const nav = useNavigate();
  const { message } = AntApp.useApp();
  const { enabled, dur } = useMotionPrefs();
  const [view, setView] = useState('list');

  const orders = store.scopedOrders(state.role, 'mk');

  const claim = (o, e) => {
    e.stopPropagation();
    o.status = 'WORKING';
    o.timeline.push({ time: clock.now(), text: `${store.role().name} 认领工单` });
    store.audit(store.role().name, '认领工单', o.id);
    message.success(`已认领 ${o.id}`);
  };

  return (
    <>
      <PageHeader
        icon="marketing"
        title="营销工作台"
        desc={`MK-* 场景商机工单 · 共 ${orders.length} 条`}
        extra={(
          <Segmented
            value={view}
            onChange={setView}
            options={[{ label: '列表', value: 'list' }, { label: '看板', value: 'kanban' }]}
          />
        )}
      />

      <AnimatePresence mode="wait">
        <motion.div
          key={view}
          initial={enabled ? { opacity: 0, y: 6 } : false}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: dur(0.18) }}
        >
          {view === 'list' ? (
            <Card size="small" styles={{ body: { padding: 0 } }}>
              <OrderTable
                orders={orders}
                valueColumn="value"
                emptyText="暂无商机工单"
                emptyHint="去设置 → 演示与数据触发一次 MK-01 推送"
                emptyAction={<Button type="primary" size="small" onClick={() => nav('/settings?tab=demo')}>打开演示控制台</Button>}
              />
            </Card>
          ) : (
            <div style={{ display: 'flex', gap: 12, overflowX: 'auto', paddingBottom: 8, alignItems: 'flex-start' }}>
              {COLUMNS.map((col) => {
                const items = orders.filter((o) => o.status === col.key);
                return (
                  <div key={col.key} style={{
                    flex: '0 0 268px', background: 'var(--surface-2)',
                    borderRadius: 'var(--radius)', padding: 10,
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 9, fontSize: 13, fontWeight: 600 }}>
                      <span style={{ width: 7, height: 7, borderRadius: '50%', background: col.color }} />
                      {col.label}
                      <span style={{ marginLeft: 'auto', color: 'var(--ink-3)', fontWeight: 400 }}>{items.length}</span>
                    </div>
                    {items.length === 0 && (
                      <div style={{ fontSize: 12, color: 'var(--ink-3)', textAlign: 'center', padding: '18px 0' }}>空</div>
                    )}
                    <AnimatePresence>
                      {items.map((o, i) => {
                        const c = store.customer(o.customerId);
                        return (
                          <motion.div
                            key={o.id}
                            layout={enabled}
                            initial={enabled ? { opacity: 0, y: 8 } : false}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.96 }}
                            transition={{ duration: dur(0.22), delay: dur(i * 0.03) }}
                            whileHover={enabled ? { y: -2 } : undefined}
                            onClick={() => nav(`/order/${o.id}`)}
                            style={{
                              background: 'var(--surface-1)', border: '1px solid var(--line-1)',
                              borderRadius: 8, padding: '10px 11px', marginBottom: 8,
                              cursor: 'pointer', fontSize: 12.5,
                            }}
                          >
                            <div style={{ fontWeight: 600, marginBottom: 3 }}>{c ? c.name : o.title}</div>
                            <div style={{ color: 'var(--ink-3)', fontSize: 11.5, marginBottom: 4 }}>
                              <Tag style={{ marginInlineEnd: 4, fontSize: 10.5, lineHeight: '16px', padding: '0 5px' }}>{o.scene}</Tag>
                              {o.value ? fmtMoney(o.value) : ''}
                              {o.prob ? ` · ${(o.prob * 100).toFixed(0)}%` : ''}
                            </div>
                            <div style={{ color: 'var(--ink-3)', fontSize: 11.5, lineHeight: 1.5 }}>
                              {(o.aiSummary || '').slice(0, 38)}…
                            </div>
                            {col.key === 'NEW' && (
                              <Button size="small" style={{ marginTop: 7 }} onClick={(e) => claim(o, e)}>认领</Button>
                            )}
                            {col.key === 'FROZEN' && (
                              <div style={{ marginTop: 6, fontSize: 11, color: 'var(--status-critical)' }}>
                                双擎联动冻结
                              </div>
                            )}
                          </motion.div>
                        );
                      })}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </>
  );
}
