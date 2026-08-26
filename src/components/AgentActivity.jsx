/* 工小策 · 智能体行为可视化
 *
 * 甘特图回答的是「哪一步花了多久」，回答不了「模型在想什么、为什么调这个工具」。
 * 而现在系统里唯一的智能体（研判）和它派出的子智能体，价值全在后一个问题上。
 *
 * 这个组件把 span 树重新组织成**决策轨迹**：按 ReAct 轮次分组，每一轮列出
 * 模型调了哪些工具、为什么调（取数理由是模型自己写的）、拿回了什么，
 * 最后一轮是它判断证据充分、输出结论。
 *
 * 数据全部来自已有的 span：agent 类 span 的 attrs 与 events，
 * 加上挂在它下面的 tool / model 子 span。不需要引擎再多存任何东西。
 */
import { Tag, Tooltip, Empty } from 'antd';
import { motion } from 'motion/react';
import { useMotionPrefs } from '../shell/MotionProvider.jsx';
import { ActionIcon } from '../icons.jsx';

/** 从事件里取出「第 N 轮」——引擎写的是 `第 1 轮 → tool（理由）` */
const roundOf = (span) => Number(span.attrs?.['轮次']) || 1;

/** 一个智能体 span 及其子节点，重组成按轮次分组的决策轨迹 */
function buildRounds(agentSpan, spans) {
  const children = spans.filter((s) => s.parentSpanId === agentSpan.spanId);
  const tools = children.filter((s) => s.kind === 'tool' && !s.name.startsWith('skill.'));
  const model = children.find((s) => s.kind === 'model');
  const denied = (agentSpan.events || []).filter((e) => e.name.endsWith('denied'));

  const byRound = new Map();
  tools.forEach((t) => {
    const r = roundOf(t);
    if (!byRound.has(r)) byRound.set(r, []);
    byRound.get(r).push(t);
  });
  // 被拒绝的调用也按轮次归位——它同样是模型的一次决策，而且是最该被看见的一次
  denied.forEach((e) => {
    const m = /第\s*(\d+)\s*轮/.exec(e.payload || '');
    const r = m ? Number(m[1]) : 1;
    if (!byRound.has(r)) byRound.set(r, []);
    byRound.get(r).push({ denied: true, payload: e.payload });
  });

  return {
    rounds: [...byRound.entries()].sort((a, b) => a[0] - b[0]),
    model,
    isReact: agentSpan.attrs?.['决策方式'] === 'ReAct 循环',
  };
}

function ToolRow({ item, i, enabled, dur }) {
  if (item.denied) {
    return (
      <div className="aa-tool aa-denied">
        <ActionIcon name="warn" />
        <div className="aa-tool-body">
          <div className="aa-tool-name">调用被拒绝</div>
          <div className="aa-tool-why">{item.payload}</div>
        </div>
      </div>
    );
  }
  const name = item.name.replace(/^tool\./, '');
  const why = item.attrs?.['取数理由'];
  const ret = item.attrs?.['返回'];
  return (
    <motion.div
      className="aa-tool"
      initial={enabled ? { opacity: 0, x: -6 } : false}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: dur(0.22), delay: dur(i * 0.05) }}
    >
      <span className="aa-dot" />
      <div className="aa-tool-body">
        <div className="aa-tool-name">
          <code className="mono">{name}</code>
          <span className="aa-ms">{(item.end || 0) - item.start}ms</span>
          {item.status !== 'ok' && <Tag color="orange" style={{ marginLeft: 6 }}>降级</Tag>}
        </div>
        {why && why !== '—' && <div className="aa-tool-why">“{why}”</div>}
        {ret && <div className="aa-tool-ret">{ret}</div>}
      </div>
    </motion.div>
  );
}

export function AgentActivity({ run }) {
  const { enabled, dur } = useMotionPrefs();
  const spans = run?.spans || [];
  const agents = spans.filter((s) => s.kind === 'agent');

  if (!agents.length) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="本次推送没有智能体参与——五步流水线里只有研判是智能体，其余是确定性步骤"
      />
    );
  }

  return (
    <div className="agent-activity">
      {agents.map((a) => {
        const { rounds, model, isReact } = buildRounds(a, spans);
        const label = a.name.replace(/^(agent|subagent)\.\w+\s·\s/, '');
        const isSub = a.name.startsWith('subagent.');
        const whitelist = a.attrs?.['授权白名单'];
        return (
          <div key={a.spanId} className={`aa-card${isSub ? ' aa-sub' : ''}`}>
            <div className="aa-head">
              <span className="aa-badge">{isSub ? '子智能体' : '智能体'}</span>
              <span className="aa-title">{label}</span>
              <span className="aa-meta">
                {isReact
                  ? `${a.attrs['推理轮次']} · 工具调用 ${a.attrs['工具调用']}`
                  : (a.attrs?.['等级'] ? `判定 ${a.attrs['等级']} · 置信 ${a.attrs['置信度']}` : '按白名单全量取数')}
              </span>
            </div>

            {whitelist && (
              <div className="aa-whitelist">
                <Tooltip title="模型只能从这份清单里挑，挑清单外的会被拒绝并回告模型（tool-call restriction）">
                  <span className="aa-wl-label">授权白名单</span>
                </Tooltip>
                {whitelist.split('、').map((t) => <code key={t} className="mono aa-wl">{t}</code>)}
              </div>
            )}

            {rounds.length === 0 && !isReact && (
              <div className="aa-note">未启用 ReAct（未配模型），按白名单全量遍历取数</div>
            )}

            {rounds.map(([n, items]) => (
              <div key={n} className="aa-round">
                <div className="aa-round-n">第 {n} 轮</div>
                <div className="aa-round-body">
                  {items.map((it, i) => (
                    <ToolRow key={it.spanId || `d${i}`} item={it} i={i} enabled={enabled} dur={dur} />
                  ))}
                </div>
              </div>
            ))}

            <div className="aa-round aa-final">
              <div className="aa-round-n">收尾</div>
              <div className="aa-round-body">
                <div className="aa-tool">
                  <span className="aa-dot aa-dot-final" />
                  <div className="aa-tool-body">
                    <div className="aa-tool-name">
                      判断证据充分，输出结论
                      {model && <span className="aa-ms">{(model.end || 0) - model.start}ms</span>}
                    </div>
                    {a.attrs?.['结论'] && <div className="aa-tool-ret">{a.attrs['结论']}</div>}
                    {a.attrs?.['独立复核'] && (
                      <div className={`aa-verify${String(a.attrs['独立复核']).startsWith('分歧') ? ' bad' : ''}`}>
                        独立复核：{a.attrs['独立复核']}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
