/* 工小策 · 全局搜索 / 命令面板（⌘K）
 *
 * 一个中后台系统和一块看板的区别之一：你能直接搜到任何一个对象。
 * 这里同时检索页面、客户、工单、场景与 Skill，并挂了几条常用动作。
 */
import { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import { useStore, store } from '../core/store.js';
import { searchableItems, canAccess } from './nav.js';
import { useMotionPrefs } from './MotionProvider.jsx';
import { PageIcon, ActionIcon, ENGINE_ICON } from '../icons.jsx';

export function CommandPalette({ open, onClose }) {
  const state = useStore();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef(null);
  const { enabled } = useMotionPrefs();

  useEffect(() => {
    if (open) {
      setQ('');
      setActive(0);
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  const groups = useMemo(() => {
    const kw = q.trim().toLowerCase();
    const match = (...fields) => !kw || fields.some((f) => String(f || '').toLowerCase().includes(kw));
    const out = [];

    const pages = searchableItems(state.role).filter((p) => match(p.label, p.desc, p.path));
    if (pages.length) {
      out.push({
        title: '页面',
        items: pages.slice(0, 6).map((p) => ({
          key: p.path, icon: <PageIcon name={p.icon} />, label: p.label, sub: p.group, to: p.path,
        })),
      });
    }

    if (kw) {
      const may = (path) => canAccess(state.role, path);
      const custs = may('/customers') ? state.customers.filter((c) => match(c.name, c.industry, c.id)) : [];
      if (custs.length) {
        out.push({
          title: '客户',
          items: custs.slice(0, 5).map((c) => ({
            key: c.id, icon: <PageIcon name="customers" />, label: c.name, sub: `${c.industry} · ${c.rating}`, to: `/customer/${c.id}`,
          })),
        });
      }

      const orders = may('/inbox') ? state.orders.filter((o) => match(o.id, o.title, o.scene, o.aiSummary)) : [];
      if (orders.length) {
        out.push({
          title: '工单',
          items: orders.slice(0, 5).map((o) => ({
            key: o.id, icon: o.engine === 'mk' ? <ENGINE_ICON.mk /> : <ENGINE_ICON.rk />, label: `${o.id} ${o.title}`, sub: o.scene, to: `/order/${o.id}`,
          })),
        });
      }

      const scenes = may('/scenes') ? state.scenes.filter((s) => match(s.code, s.name, s.signal)) : [];
      if (scenes.length) {
        out.push({
          title: '场景',
          items: scenes.slice(0, 5).map((s) => ({
            key: s.code, icon: <PageIcon name="scenes" />, label: `${s.code} ${s.name}`, sub: s.impl ? '已实现' : '可扩展', to: `/scene/${s.code}`,
          })),
        });
      }

      const skills = may('/scenes') ? state.skills.filter((k) => match(k.id, k.scene)) : [];
      if (skills.length) {
        out.push({
          title: 'Skill',
          items: skills.slice(0, 4).map((k) => ({
            key: k.id, icon: <PageIcon name="skills" />, label: `${k.id} v${k.active}`, sub: `${k.scene} · Skill（编排 → 分析员）`, to: `/scene/${k.scene}?tab=flow`,
          })),
        });
      }
    }

    const actions = [
      { key: 'a-settings', icon: <PageIcon name="settings" />, label: '打开设置', sub: '外观 / 数据源 / 演示', to: '/settings' },
      { key: 'a-demo', icon: <ActionIcon name="demo" />, label: '打开演示控制台', sub: '设置 → 演示与数据', to: '/settings?tab=demo' },
      { key: 'a-theme', icon: <ActionIcon name="appearance" />, label: '切换深浅主题', sub: '外观', run: () => {
        const cur = store.state.settings.theme;
        const isDark = cur === 'dark' || (cur === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
        store.setSetting('theme', isDark ? 'light' : 'dark');
      } },
    ].filter((a) => match(a.label, a.sub));
    if (actions.length) out.push({ title: '动作', items: actions });

    return out;
  }, [q, state]);

  const flat = groups.flatMap((g) => g.items);

  useEffect(() => { setActive(0); }, [q]);

  const runItem = (it) => {
    onClose();
    if (it.run) it.run();
    else if (it.to) nav(it.to);
  };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, flat.length - 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    if (e.key === 'Enter' && flat[active]) { e.preventDefault(); runItem(flat[active]); }
    if (e.key === 'Escape') onClose();
  };

  let idx = -1;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="cmdk-mask"
          onClick={(e) => e.target === e.currentTarget && onClose()}
          initial={enabled ? { opacity: 0 } : false}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
        >
          <motion.div
            className="cmdk-panel"
            initial={enabled ? { opacity: 0, y: -12, scale: 0.98 } : false}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          >
            <input
              ref={inputRef}
              className="cmdk-input"
              placeholder="搜索页面、客户、工单、场景、Skill…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={onKeyDown}
            />
            <div className="cmdk-list">
              {flat.length === 0 && (
                <div style={{ padding: '26px 0', textAlign: 'center', color: 'var(--ink-3)', fontSize: 13 }}>
                  没有匹配「{q}」的结果
                </div>
              )}
              {groups.map((g) => (
                <div key={g.title}>
                  <div className="cmdk-section">{g.title}</div>
                  {g.items.map((it) => {
                    idx += 1;
                    const my = idx;
                    return (
                      <div
                        key={it.key}
                        className={`cmdk-item ${my === active ? 'active' : ''}`}
                        onMouseEnter={() => setActive(my)}
                        onClick={() => runItem(it)}
                      >
                        <span className="ci-icon">{it.icon}</span>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.label}</span>
                        <span className="ci-sub">{it.sub}</span>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="cmdk-foot">
              <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
              <span><kbd>↵</kbd> 打开</span>
              <span><kbd>esc</kbd> 关闭</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
