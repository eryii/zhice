/* 工小策 · 执行流水线编排器
 *
 * 同一个组件承担两种形态：
 *   编辑态 —— 从节点库拖入、拖拽排序、删除，实时校验约束
 *   运行态 —— 节点依次点亮、连线跑流光（推送执行期间自动切换）
 *
 * 用原生 HTML5 拖放而非引入拖拽库：流水线是线性的，只需要重排一维数组。
 */
import { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Tooltip, Tag, Alert, Space, Select, InputNumber, Switch, Card, Descriptions } from 'antd';
import { CloseOutlined, LockOutlined, PlusOutlined } from '@ant-design/icons';
import { useMotionPrefs } from '../shell/MotionProvider.jsx';
import { NODE_TYPES, AGENT_TYPES, CONTROL_TYPES, newNid, validateFlow, NODE_CONFIG, TOOLS, FED_TOOLS, cfg, hasConfig } from '../core/flow.js';
import { USERS, profile } from '../core/org.js';
import { AgentIcon, ActionIcon } from '../icons.jsx';

const STATUS_TEXT = {
  idle: '就绪', running: '运行中…', done: '完成',
  degraded: '降级', waiting: '等待确认',
};
const STATUS_COLOR = {
  running: 'var(--brand)', done: 'var(--status-good-text)',
  degraded: 'var(--status-critical)', waiting: 'var(--status-serious)',
};

function NodeIcon({ type }) {
  if (type === 'confirm') return <ActionIcon name="pause" />;
  return <AgentIcon name={type} />;
}

/* 节点配置面板：schema 驱动，加字段只改 NODE_CONFIG，不动这里 */
function Field({ spec, value, onChange }) {
  if (spec.type === 'select') {
    return (
      <Select
        size="small" style={{ width: '100%' }} value={value} onChange={onChange}
        options={spec.options.map((o) => ({ value: o, label: (spec.optionLabels || {})[o] || o }))}
      />
    );
  }
  if (spec.type === 'number') {
    return (
      <InputNumber
        size="small" value={value} onChange={(v) => onChange(v ?? spec.def)}
        min={spec.min} max={spec.max} step={spec.step}
        addonAfter={spec.unit}
      />
    );
  }
  if (spec.type === 'switch') return <Switch size="small" checked={value} onChange={onChange} />;
  if (spec.type === 'tools') {
    return (
      <Select
        size="small" mode="multiple" allowClear style={{ width: '100%' }}
        placeholder="按场景默认取数"
        value={value || undefined}
        onChange={(v) => onChange(v && v.length ? v : null)}
        options={Object.entries(TOOLS)
          .filter(([, t]) => !t.federated)
          .map(([k, t]) => ({ value: k, label: `${t.name}　${t.from}` }))}
      />
    );
  }
  if (spec.type === 'fedTools') {
    return (
      <>
        <Select
          size="small" mode="multiple" allowClear style={{ width: '100%' }}
          placeholder="不接入联邦数据"
          value={value || []}
          onChange={(v) => onChange(v || [])}
          options={FED_TOOLS.map((k) => ({ value: k, label: `${TOOLS[k].name}　${TOOLS[k].grain}` }))}
        />
        {(value || []).length > 0 && (
          <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>
            参与方仅交换建模结果，明细数据不出域；上下文中呈现为 1~5 档位，模型拿不到原值。
          </div>
        )}
      </>
    );
  }
  if (spec.type === 'tags') {
    return (
      <Select
        size="small" mode="tags" style={{ width: '100%' }} value={value} onChange={onChange}
        placeholder="回车添加"
      />
    );
  }
  if (spec.type === 'user') {
    return (
      <Select
        size="small" style={{ width: '100%' }} value={value} onChange={onChange}
        options={USERS.map((u) => ({ value: u.id, label: profile(u.id).title }))}
      />
    );
  }
  return null;
}

function NodeConfigPanel({ node, onChange, onClose, extra }) {
  const meta = NODE_TYPES[node.type];
  const schema = NODE_CONFIG[node.type] || {};
  return (
    <Card
      size="small"
      style={{ marginTop: 12 }}
      title={<span><AgentIcon name={node.type} /> {meta.name} · 节点配置</span>}
      extra={<a onClick={onClose}>收起</a>}
    >
      <Descriptions size="small" column={1} bordered>
        {Object.entries(schema).map(([key, spec]) => (
          <Descriptions.Item
            key={key}
            label={<span>{spec.label}{spec.hint && <div className="muted" style={{ fontSize: 11, fontWeight: 400 }}>{spec.hint}</div>}</span>}
          >
            <Field spec={spec} value={cfg(node, key)} onChange={(v) => onChange(key, v)} />
          </Descriptions.Item>
        ))}
      </Descriptions>
      {extra && <div style={{ marginTop: 14 }}>{extra}</div>}
    </Card>
  );
}

export function FlowEditor({ flow, statuses = {}, onChange, editable = true, running = false, renderNodeExtra }) {
  const { enabled, dur } = useMotionPrefs();
  const [dragIdx, setDragIdx] = useState(null);
  const [overIdx, setOverIdx] = useState(null);
  const [selNid, setSelNid] = useState(null);

  const check = validateFlow(flow);

  const move = (from, to) => {
    if (from === to || from == null || to == null) return;
    const next = flow.slice();
    const [n] = next.splice(from, 1);
    next.splice(to, 0, n);
    onChange(next);
  };

  const add = (type) => {
    const next = flow.slice();
    // 新节点插在分发员之前——分发员必须是出口
    const tail = next.findIndex((n) => n.type === 'dispatch');
    const at = tail === -1 ? next.length : tail;
    next.splice(at, 0, { nid: newNid(type), type, ...(type === 'confirm' ? { config: { role: 'wang' } } : {}) });
    onChange(next);
  };

  const remove = (nid) => {
    if (selNid === nid) setSelNid(null);
    onChange(flow.filter((n) => n.nid !== nid));
  };

  const setCfg = (nid, key, value) => onChange(flow.map(
    (n) => (n.nid === nid ? { ...n, config: { ...(n.config || {}), [key]: value } } : n),
  ));

  const selected = flow.find((n) => n.nid === selNid) || null;

  const counts = {};
  flow.forEach((n) => { counts[n.type] = (counts[n.type] || 0) + 1; });
  const ordinal = {};

  return (
    <>
      <div className="agent-flow">
        {flow.map((node, i) => {
          const meta = NODE_TYPES[node.type] || { name: node.type, role: '' };
          ordinal[node.type] = (ordinal[node.type] || 0) + 1;
          const nth = counts[node.type] > 1 ? ordinal[node.type] : null;
          const st = statuses[node.nid] || 'idle';
          const locked = meta.removable === false;

          const cls = ['agent-node'];
          if (st === 'running') cls.push('running');
          else if (st === 'done') cls.push('done');
          else if (st === 'degraded') cls.push('error');
          else if (st === 'waiting') cls.push('waiting');
          if (meta.kind === 'control') cls.push('control');
          if (dragIdx === i) cls.push('dragging');
          if (overIdx === i && dragIdx !== i) cls.push('drop-target');
          if (selNid === node.nid) cls.push('selected');

          const prevDone = i > 0 && ['done', 'degraded'].includes(statuses[flow[i - 1].nid]);
          const flowing = prevDone && ['running', 'waiting'].includes(st);

          return (
            <div key={node.nid} style={{ display: 'contents' }}>
              {i > 0 && (
                <div className="agent-link">
                  <div className="link-track">
                    <AnimatePresence>
                      {flowing && enabled && (
                        <motion.div
                          className="link-pulse"
                          initial={{ x: '-100%' }}
                          animate={{ x: '100%' }}
                          exit={{ opacity: 0 }}
                          transition={{ duration: 0.9, repeat: Infinity, ease: 'linear' }}
                        />
                      )}
                    </AnimatePresence>
                  </div>
                </div>
              )}

              <motion.div
                className={cls.join(' ')}
                layout={enabled && !running}
                draggable={editable && !running}
                onDragStart={() => setDragIdx(i)}
                onDragEnd={() => { setDragIdx(null); setOverIdx(null); }}
                onDragOver={(e) => { e.preventDefault(); setOverIdx(i); }}
                onDrop={(e) => { e.preventDefault(); move(dragIdx, i); setDragIdx(null); setOverIdx(null); }}
                animate={st === 'running' && enabled ? { scale: [1, 1.035, 1] } : { scale: 1 }}
                transition={st === 'running'
                  ? { duration: 1.3, repeat: Infinity, ease: 'easeInOut' }
                  : { duration: dur(0.25) }}
                onClick={() => editable && !running && (hasConfig(node.type) || node.type === 'analyze') && setSelNid(selNid === node.nid ? null : node.nid)}
                style={{ cursor: editable && !running ? 'pointer' : 'default' }}
              >
                {editable && !running && (
                  locked
                    ? (
                      <Tooltip title="该节点为流水线入口 / 出口 / 合规硬要求，不可删除">
                        <LockOutlined className="an-toggle" style={{ fontSize: 11, opacity: 0.4 }} />
                      </Tooltip>
                    )
                    : (
                      <Tooltip title="移除该节点">
                        <CloseOutlined
                          className="an-toggle an-remove"
                          onClick={() => remove(node.nid)}
                        />
                      </Tooltip>
                    )
                )}

                <div className="an-icon"><NodeIcon type={node.type} /></div>
                <div className="an-name">
                  {meta.name}{nth ? <span className="an-nth"> #{nth}</span> : null}
                </div>
                <div className="an-role">{meta.role}</div>
                <div className="an-status">
                  <AnimatePresence mode="wait">
                    <motion.span
                      key={st}
                      initial={enabled ? { opacity: 0, y: 4 } : false}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: dur(0.18) }}
                      style={{ display: 'inline-block', color: STATUS_COLOR[st] || 'var(--ink-3)' }}
                    >
                      {STATUS_TEXT[st]}
                    </motion.span>
                  </AnimatePresence>
                </div>
              </motion.div>
            </div>
          );
        })}
      </div>

      {editable && !running && (
        <div className="flow-palette">
          <span className="flow-palette-label"><PlusOutlined /> 添加节点</span>
          <Space size={6} wrap>
            {[...AGENT_TYPES, ...CONTROL_TYPES]
              .filter((t) => !(t.singleton && flow.some((n) => n.type === t.type)))
              .map((t) => (
                <Tooltip key={t.type} title={t.role}>
                  <button type="button" className="flow-chip" onClick={() => add(t.type)}>
                    <NodeIcon type={t.type} />
                    {t.name}
                    {t.kind === 'control' && <Tag style={{ marginLeft: 4 }}>控制</Tag>}
                  </button>
                </Tooltip>
              ))}
          </Space>
          <span className="muted" style={{ fontSize: 11.5, marginLeft: 'auto' }}>拖拽节点可调整顺序</span>
        </div>
      )}

      {editable && !running && selected && (
        <NodeConfigPanel
          node={selected}
          onChange={(k, v) => setCfg(selected.nid, k, v)}
          onClose={() => setSelNid(null)}
          extra={renderNodeExtra ? renderNodeExtra(selected) : null}
        />
      )}

      {editable && !check.ok && (
        <Alert
          type="error"
          showIcon
          style={{ marginTop: 12 }}
          message="流水线不合法，无法执行"
          description={<ul style={{ margin: 0, paddingLeft: 18 }}>{check.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
        />
      )}
      {editable && check.ok && check.warnings.length > 0 && (
        <Alert
          type="warning"
          showIcon
          style={{ marginTop: 12 }}
          message="提示"
          description={<ul style={{ margin: 0, paddingLeft: 18 }}>{check.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
        />
      )}
    </>
  );
}

export { validateFlow };
