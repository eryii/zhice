/* 工小策 · 移动端触点预览
 * 一线客户经理的实际接单界面：企业微信待办 + 邮件 + 信息号。
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { App as AntApp } from 'antd';
import { motion, AnimatePresence } from 'motion/react';
import { useStore, store } from '../core/store.js';
import { clock } from '../core/clock.js';
import { fmtAgo, fmtCountdown, fmtMoney } from '../core/format.js';
import { LevelTag, StatusTag } from './Common.jsx';
import { ChannelIcon, PageIcon } from '../icons.jsx';
import { useMotionPrefs } from '../shell/MotionProvider.jsx';

const ACTIVE = ['NEW', 'WORKING', 'ESCALATED'];

export function PhonePreview() {
  const state = useStore();
  const nav = useNavigate();
  const { message } = AntApp.useApp();
  const { enabled, dur } = useMotionPrefs();
  const [tab, setTab] = useState('todo');

  const role = store.role();
  const todos = store.myOrders(state.role, 'todo')
    .slice()
    .sort((a, b) => (a.slaDue || 9e15) - (b.slaDue || 9e15));
  const mails = state.inbox.filter((m) => m.to === state.role && m.channel === 'mail')
    .sort((a, b) => b.time - a.time);
  const msgs = state.inbox.filter((m) => m.to === state.role && m.channel === 'imsg')
    .sort((a, b) => b.time - a.time);

  const claim = (o) => {
    o.status = 'WORKING';
    o.timeline.push({ time: clock.now(), text: `${role.name} 在移动端认领工单` });
    store.audit(role.name, '认领工单（移动端）', o.id);
    message.success(`已认领 ${o.id}`);
  };

  const list = tab === 'todo' ? todos : tab === 'mail' ? mails : msgs;

  return (
    <div className="phone-frame">
      <div className="phone-notch" />
      <div className="phone-screen">
        <div className="phone-statusbar">
          <span>{new Date(clock.now()).toTimeString().slice(0, 5)}</span>
          <span className="phone-carrier">企业微信 · 工作台</span>
        </div>

        <div className="phone-header">
          <div className="phone-title">工小策助手</div>
          <div className="phone-sub">
            {role.name} · {todos.length} 条待办 · {mails.length + msgs.length} 条消息
          </div>
        </div>

        <div className="phone-tabs">
          {[['todo', '待办', todos.length], ['mail', '邮件', mails.length], ['imsg', '信息号', msgs.length]]
            .map(([k, label, n]) => (
              <div key={k} className={`phone-tab ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>
                {label}
                {n > 0 && <span className="phone-tab-count">{n}</span>}
              </div>
            ))}
        </div>

        <div className="phone-body">
          <AnimatePresence mode="wait">
            <motion.div
              key={tab}
              initial={enabled ? { opacity: 0, x: 12 } : false}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -12 }}
              transition={{ duration: dur(0.18) }}
            >
              {list.length === 0 && (
                <div className="phone-empty">
                  <PageIcon name="inbox" style={{ fontSize: 26, opacity: 0.35 }} />
                  <div>暂无内容</div>
                </div>
              )}

              {tab === 'todo' && todos.map((o, i) => {
                const c = store.customer(o.customerId);
                const sla = o.slaDue && ACTIVE.includes(o.status) ? fmtCountdown(o.slaDue) : null;
                return (
                  <motion.div
                    key={o.id}
                    className="phone-card"
                    initial={enabled ? { opacity: 0, y: 10 } : false}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: dur(0.22), delay: dur(Math.min(i, 8) * 0.05) }}
                    onClick={() => nav(`/order/${o.id}`)}
                  >
                    <div className="phone-card-top">
                      <span className={`phone-dot ${o.engine}`} />
                      <span className="phone-card-title">{c ? c.name : o.title}</span>
                      {sla && <span className={`phone-sla ${sla.level}`}>{sla.text}</span>}
                    </div>
                    <div className="phone-card-summary">{(o.aiSummary || '').slice(0, 52)}…</div>
                    <div className="phone-card-foot">
                      <LevelTag level={o.level} />
                      <StatusTag status={o.status} />
                      {o.value ? <span className="phone-value">{fmtMoney(o.value)}</span> : null}
                    </div>
                    {o.status === 'NEW' && (
                      <button
                        type="button"
                        className="phone-btn"
                        onClick={(e) => { e.stopPropagation(); claim(o); }}
                      >
                        认领并处理
                      </button>
                    )}
                  </motion.div>
                );
              })}

              {tab !== 'todo' && list.map((m, i) => (
                <motion.div
                  key={m.id}
                  className="phone-card"
                  initial={enabled ? { opacity: 0, y: 10 } : false}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: dur(0.22), delay: dur(Math.min(i, 8) * 0.05) }}
                  onClick={() => {
                    m.receipt = m.orderId ? 'clicked' : 'read';
                    store.save();
                    if (m.orderId) nav(`/order/${m.orderId}`);
                  }}
                >
                  <div className="phone-card-top">
                    <ChannelIcon name={m.channel} style={{ color: 'var(--ink-3)' }} />
                    <span className="phone-card-title">{m.title}</span>
                  </div>
                  <div className="phone-card-summary">{m.body}</div>
                  <div className="phone-card-foot">
                    <span className="muted" style={{ fontSize: 11 }}>{fmtAgo(m.time)}</span>
                  </div>
                </motion.div>
              ))}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
