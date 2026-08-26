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
import { Alert, Select, InputNumber, Switch, Card, Descriptions } from 'antd';
import { useMotionPrefs } from '../shell/MotionProvider.jsx';
import { NODE_TYPES, newNid, validateFlow, NODE_CONFIG, TOOLS, FED_TOOLS, cfg } from '../core/flow.js';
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

/* 节点实时日志。运行中是流式追加，运行完是这一轮的完整回放。 */
function NodeLog({ node, lines, step, running, bare = false }) {
  const meta = NODE_TYPES[node.type] || { name: node.type };
  const attrs = Object.entries(step?.attrs || {});
  const idle = !running && !step && !lines.length;
  return (
    <div className={`node-log${running ? ' is-running' : ''}${bare ? ' is-bare' : ''}`}>
      <div className="nl-head">
        {!bare && <span className="nl-name">{meta.name}</span>}
        {running && <span className="nl-live">进行中</span>}
        {!running && step && <span className="nl-done">完成</span>}
        {idle && <span className="nl-done">等待中</span>}
        {step?.ms != null && <span className="nl-ms">{step.ms}ms</span>}
      </div>

      {/* 确定性步骤的处理结果：筛了哪条、去重命中没有、合规查出什么、派给谁。
          这些以前只写进 span，要跳到 Trace 页才看得到。 */}
      {attrs.length > 0 && (
        <div className="nl-attrs">
          {attrs.map(([k, v]) => (
            <span key={k} className="nl-attr">
              <span className="nl-attr-k">{k}</span>
              <span className="nl-attr-v">{String(v)}</span>
            </span>
          ))}
        </div>
      )}
      {/* agent.* 事件与下面的实时日志是同一件事，日志那边更详细（带返回值），
          这里滤掉，免得同样内容在一张卡里出现两遍。 */}
      {(step?.events || [])
        .filter((e) => !(lines.length && e.name.startsWith('agent.')))
        .map((e, i) => (
          <div key={`e${i}`} className={`nl-line nl-ev${/dropped|dedup|guardrail|denied|brake|escalated/.test(e.name) ? ' warn' : ''}`}>
            {String(e.payload || '')}
          </div>
        ))}
      {lines.map((l, i) => {
        if (l.kind === 'start') {
          return (
            <div key={i} className="nl-line nl-meta">
              授权 {l.allowed.length} 个工具，最多 {l.maxSteps} 轮 · 由模型决定调哪些
            </div>
          );
        }
        if (l.kind === 'denied') {
          return (
            <div key={i} className="nl-line nl-denied">
              第 {l.round} 轮请求未授权工具 <code className="mono">{l.tool}</code> —— 已拒绝并回告模型
            </div>
          );
        }
        if (l.kind === 'verify') {
          return (
            <div key={i} className={`nl-line nl-verify${l.agree ? '' : ' bad'}`}>
              独立复核{l.agree ? '认同' : `分歧（判为 ${l.level}）`}：{l.reason}
            </div>
          );
        }
        if (l.kind === 'final') {
          return (
            <div key={i} className="nl-line nl-final">
              <b>证据充分 → {l.level} 级 · 置信 {l.confidence}</b>
              <div className="nl-ret">{l.conclusion}</div>
            </div>
          );
        }
        return (
          <div key={i} className="nl-line">
            <span className="nl-round">轮 {l.round}</span>
            <code className="mono nl-tool">{l.tool}</code>
            {l.why && <span className="nl-why">“{l.why}”</span>}
            {l.ret && <div className="nl-ret">{l.ret}</div>}
          </div>
        );
      })}
    </div>
  );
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

/* 流水线是固定的，不提供拖拽与增删——因为没有真正可调的自由度：
 * 筛选、合规、分发的顺序是硬约束（合规必须在触达之前，否则就是未经检查触达），
 * 研判是唯一的智能体节点。以前六个方块横排、四个挂锁，等于告诉用户
 * 「这儿有东西但你动不了」，是最差的表达。
 * 唯一真正可调的是「研判后要不要人工确认」，那是一个开关，不是一次拖拽。 */
export function FlowEditor({ flow, statuses = {}, logs = {}, steps = {}, onChange, editable = true, running = false, renderNodeExtra }) {
  const { enabled, dur } = useMotionPrefs();
  const [selNid, setSelNid] = useState(null);

  const check = validateFlow(flow);

  const confirmNode = flow.find((n) => n.type === 'confirm') || null;

  /* 人工确认点插在研判之后、合规之前——确认时看到的应是已经过合规改写的稿子，
     所以不能放在合规后面；也不能放在研判前面，那时还没有可确认的内容。 */
  const toggleConfirm = (on) => {
    if (!on) {
      if (confirmNode && selNid === confirmNode.nid) setSelNid(null);
      onChange(flow.filter((n) => n.type !== 'confirm'));
      return;
    }
    const next = flow.slice();
    const at = next.findIndex((n) => n.type === 'review');
    const idx = at === -1 ? Math.max(next.length - 1, 0) : at;
    next.splice(idx, 0, { nid: newNid('confirm'), type: 'confirm', config: { role: 'wang' } });
    onChange(next);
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
      <div className="pipeline-flow is-vertical">
        {flow.map((node, i) => {
          const meta = NODE_TYPES[node.type] || { name: node.type, role: '' };
          ordinal[node.type] = (ordinal[node.type] || 0) + 1;
          const nth = counts[node.type] > 1 ? ordinal[node.type] : null;
          const st = statuses[node.nid] || 'idle';
          // 固化环节：不可配置、不可点开，视觉上收窄，跟研判节点拉开层级
          const fixed = meta.kind === 'step';

          const cls = ['step-node'];
          if (fixed) cls.push('fixed');
          if (meta.kind === 'agent') cls.push('is-agent');
          if (st === 'running') cls.push('running');
          else if (st === 'done') cls.push('done');
          else if (st === 'degraded') cls.push('error');
          else if (st === 'waiting') cls.push('waiting');
          if (meta.kind === 'control') cls.push('control');
          if (selNid === node.nid) cls.push('selected');

          const prevDone = i > 0 && ['done', 'degraded'].includes(statuses[flow[i - 1].nid]);
          const flowing = prevDone && ['running', 'waiting'].includes(st);

          return (
            <div key={node.nid} className="pipeline-row">
              {i > 0 && (
                <div className="step-link">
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
                animate={st === 'running' && enabled ? { scale: [1, 1.035, 1] } : { scale: 1 }}
                transition={st === 'running'
                  ? { duration: 1.3, repeat: Infinity, ease: 'easeInOut' }
                  : { duration: dur(0.25) }}
                onClick={() => editable && !running && !fixed && setSelNid(selNid === node.nid ? null : node.nid)}
                style={{ cursor: editable && !running && !fixed ? 'pointer' : 'default' }}
              >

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

              {/* 每一步的处理内容就放在它右边，竖向排列时对齐关系最清楚。
                  跑的过程中实时追加，跑完留在原地可回看——不用跳 Trace 页。 */}
              <div className="pipeline-detail">
                {(logs[node.nid] || []).length || statuses[node.nid] || steps[node.nid]
                  ? (
                    <NodeLog
                      node={node}
                      lines={logs[node.nid] || []}
                      step={steps[node.nid]}
                      running={st === 'running'}
                      bare
                    />
                  )
                  : <div className="pipeline-idle">未开始</div>}
              </div>
            </div>
          );
        })}
      </div>

      {editable && !running && (
        <div className="flow-palette">
          <span className="flow-palette-label"><NodeIcon type="confirm" /> 人工确认</span>
          <Switch
            size="small"
            checked={!!confirmNode}
            onChange={toggleConfirm}
          />
          <span className="muted" style={{ fontSize: 12 }}>
            {confirmNode ? '研判后、合规前暂停，等待指定角色确认' : '全流程无人值守'}
          </span>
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
