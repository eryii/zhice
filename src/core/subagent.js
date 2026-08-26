/* 工小策 · 子智能体
 *
 * 这是全系统第二处、也是最后一处真正的 multi-agent——orchestrator-worker。
 * 按 Anthropic 的判据，它同时满足三条里的两条硬条件：
 *
 *   并行 ✓        圈内每户的排查互相独立，没有先后依赖
 *   上下文隔离 ✓  A 户的流水、押品、舆情对判断 B 户毫无用处；
 *                 塞进同一个上下文只会互相污染（context pollution）
 *
 * 与主研判 agent 的区别在于**任务窄、工具窄、上下文短**：它只回答一个问题
 * ——「这户在风险传导下的代偿能力如何」，不产出话术也不匹配产品。
 *
 * 没有配模型时返回 null，调用方回落到确定性摘要——「断网可完整演示」这条
 * 约束在这里同样成立。
 */
import { agentLoopAvailable, toolSchemas, agentStep, dataQuery, graphQuery } from './ports.js';
import { TOOLS } from './flow.js';
import { extractJSON } from './llm.js';

/* 子智能体的输出契约比主 agent 窄得多：不要话术、不要产品、不要行动项。
   任务越窄，越不需要长上下文——这正是拆出子 agent 的理由。 */
const SUB_CONTRACT = `
只输出一个 JSON 对象，不要解释文字或代码围栏：
{
  "level": "红|橙|黄|绿 四选一，该主体自身的风险等级",
  "conclusion": "一句话结论：这户在风险传导下的代偿能力如何",
  "confidence": 0 到 1 之间的小数,
  "points": [{ "text": "判断要点", "evidence": { "field": "依据字段", "value": "取值" } }]
}
points 给 1-3 条。evidence.field 只能引用你实际取到的字段，不得杜撰。`;

const LEVELS = ['红', '橙', '黄', '绿'];

/** 并发上限：圈子可能有十几户，一次全打出去既拖垮端点也没必要 */
const CONCURRENCY = 4;

/**
 * 跑一个子智能体。
 * @param subject  被排查的客户
 * @param context  给它的背景（风险源是谁、什么关系）
 * @param tools    授权白名单
 * @param maxSteps 行动链上限
 * @param onEvent  每轮动作的回调，用于落 span
 */
export async function runSubAgent({ subject, context, tools, maxSteps = 3, onEvent }) {
  if (!agentLoopAvailable()) return null;

  const messages = [
    {
      role: 'system',
      content: `你是银行风险排查子智能体，只负责评估**单个主体**在风险传导下的代偿能力。
可以调用取数工具补充依据；依据充分后输出最终 JSON。${SUB_CONTRACT}`,
    },
    {
      role: 'user',
      content: [
        `【排查对象】${subject.name}（${subject.id}）`,
        `【背景】${context}`,
        '',
        '先判断还缺什么依据，需要就调工具；依据充分后输出 JSON。',
      ].join('\n'),
    },
  ];

  const schemas = toolSchemas(tools, TOOLS);
  let rounds = 0;
  let calls = 0;

  for (; rounds < maxSteps; rounds += 1) {
    // eslint-disable-next-line no-await-in-loop
    const step = await agentStep({ messages, tools: schemas });
    if (step.error) {
      onEvent?.({ name: 'subagent.error', payload: step.error });
      return null;
    }
    messages.push(step.raw);

    if (!step.toolCalls.length) {
      try {
        const raw = extractJSON(step.text);
        return {
          level: LEVELS.includes(raw.level) ? raw.level : '橙',
          conclusion: String(raw.conclusion || '').trim() || '未给出结论',
          confidence: Math.max(0, Math.min(1, Number(raw.confidence) || 0.6)),
          points: Array.isArray(raw.points) ? raw.points.slice(0, 3).map((p) => ({
            text: String(p.text || '').trim(),
            evidence: p.evidence?.field
              ? { field: String(p.evidence.field), value: String(p.evidence.value ?? '') }
              : null,
          })).filter((p) => p.text) : [],
          rounds: rounds + 1,
          toolCalls: calls,
        };
      } catch (e) {
        onEvent?.({ name: 'subagent.parse_failed', payload: e.message });
        return null;
      }
    }

    for (const call of step.toolCalls) {
      const tname = call.function?.name;
      if (!tools.includes(tname)) {
        messages.push({ role: 'tool', tool_call_id: call.id, content: `未授权的工具：${tname}` });
        onEvent?.({ name: 'subagent.denied', payload: `${subject.name} 第 ${rounds + 1} 轮请求未授权工具 ${tname}` });
        continue;
      }
      // eslint-disable-next-line no-await-in-loop
      const q = tname === 'graph_query'
        ? { summary: `${(await graphQuery(subject.id, null, 1)).nodes.length} 个关联主体` }
        : await dataQuery(tname, subject.id);
      calls += 1;
      messages.push({ role: 'tool', tool_call_id: call.id, content: q.summary });
      onEvent?.({ name: 'subagent.action', payload: `${subject.name} 第 ${rounds + 1} 轮 → ${tname}：${q.summary}` });
    }
  }

  onEvent?.({ name: 'subagent.exhausted', payload: `${subject.name} 用尽 ${maxSteps} 轮仍未给出结论` });
  return null;
}

/** 按并发上限分批跑一组子智能体，返回与输入同序的结果数组（失败位置为 null） */
export async function runSubAgents(items, fn) {
  const out = new Array(items.length).fill(null);
  for (let i = 0; i < items.length; i += CONCURRENCY) {
    const slice = items.slice(i, i + CONCURRENCY);
    // eslint-disable-next-line no-await-in-loop
    const rs = await Promise.all(slice.map((it, k) => fn(it, i + k)));
    rs.forEach((r, k) => { out[i + k] = r; });
  }
  return out;
}

/* ---------- 复核子智能体（verification subagent） ----------
 *
 * Anthropic 把它单列为有效模式，理由是「验证天然只需要极少的上下文传递」——
 * 复核者不需要重走一遍取数，只需要拿到结论与依据，独立判断站不站得住。
 *
 * 关键在于**独立**：它有自己的会话，看不到主 agent 的推理过程，只看结论与依据。
 * 而且提示词让它倾向于挑毛病——一个只会点头的复核者没有价值。
 */
export async function verifyConclusion({ subject, primary, tools, maxSteps = 2, onEvent }) {
  if (!agentLoopAvailable()) return null;

  const evidenceLines = (primary.points || [])
    .map((pt) => `- ${pt.text}${pt.evidence ? `（依据 ${pt.evidence.field} = ${pt.evidence.value}）` : '（无依据）'}`)
    .join('\n');

  const messages = [
    {
      role: 'system',
      content: `你是独立复核员。有人给出了一份风险判定，你的任务是**质疑它**，而不是附和。
可以调取数工具自行核对。只输出一个 JSON：
{ "level": "红|橙|黄|绿，你自己独立判断的等级",
  "agree": true 或 false，是否认同原判定,
  "reason": "一句话说明理由；不认同时必须指出具体哪一点站不住" }`,
    },
    {
      role: 'user',
      content: [
        `【对象】${subject ? `${subject.name}（${subject.id}）` : '—'}`,
        `【原判定】等级 ${primary.riskLevel}，置信 ${primary.confidence}`,
        `【原结论】${primary.conclusion}`,
        '【原依据】',
        evidenceLines || '- （未给出依据）',
        '',
        '请独立核对后给出你的判断。',
      ].join('\n'),
    },
  ];

  const schemas = toolSchemas(tools, TOOLS);
  for (let r = 0; r < maxSteps; r += 1) {
    // eslint-disable-next-line no-await-in-loop
    const step = await agentStep({ messages, tools: schemas });
    if (step.error) { onEvent?.({ name: 'verify.error', payload: step.error }); return null; }
    messages.push(step.raw);

    if (!step.toolCalls.length) {
      try {
        const raw = extractJSON(step.text);
        return {
          level: LEVELS.includes(raw.level) ? raw.level : primary.riskLevel,
          agree: raw.agree !== false,
          reason: String(raw.reason || '').trim() || '未说明理由',
          rounds: r + 1,
        };
      } catch (e) {
        onEvent?.({ name: 'verify.parse_failed', payload: e.message });
        return null;
      }
    }

    for (const call of step.toolCalls) {
      const tname = call.function?.name;
      if (!tools.includes(tname)) {
        messages.push({ role: 'tool', tool_call_id: call.id, content: `未授权的工具：${tname}` });
        continue;
      }
      // eslint-disable-next-line no-await-in-loop
      const q = await dataQuery(tname, subject ? subject.id : null);
      messages.push({ role: 'tool', tool_call_id: call.id, content: q.summary });
      onEvent?.({ name: 'verify.action', payload: `复核第 ${r + 1} 轮 → ${tname}：${q.summary}` });
    }
  }
  return null;
}
