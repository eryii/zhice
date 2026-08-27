/* 工小策 · 评测执行器
 *
 * 在这之前「跑回归对比」是假的：sleep 180ms 一条用例，然后比 seed 里写死的
 * v.score 常量，流水线一步都没跑。于是出现了一个很难看的对比——
 * 湖侧的模型有 KS 0.668 / AUC 0.857，是真跑出来的；而这个产品的卖点是研判
 * 智能体，它的「准确性 88 / 依据可溯 92」是手填的数字。
 *
 * 这里跑的是真流水线：同一批信号用 peekSignal 取（不标 consumed，所以可以
 * 被不同配置反复跑），engine 走 dryRun——研判、合规都真跑，只是末端不落工单、
 * 不触达、不写台账。
 *
 * ── 能测什么，不能测什么 ──
 * 下面这些维度全部是确定性可算的，不引入 LLM 裁判：裁判本身要花钱、有方差，
 * 而且拿模型评模型，分数好看不代表结论对。
 *
 *   可以算   依据完整率 · 依据合法率 · 合规命中 · 置信度 · 等级是否越过地板
 *            推理轮次 · 工具调用数 · token 用量 · 降级率 · 耗时
 *   算不了   结论对不对
 *
 * 最后一条要说明白：判断「这户该不该压退」是否正确，需要人工标注，
 * 唯一的来源是工单上那个「有用 / 无用」反馈按钮回流的用例。这个执行器
 * 度量的是**过程质量与成本**，不是结论正确性——别把它当成后者用。
 */
import { run } from './engine.js';
import { getState } from './store.js';

/** 一次运行能算出来的全部指标 */
function measure(res) {
  const { run: rec, analysis, signal } = res;

  // 取数：从 span 树里数，比让引擎回传一个计数器更难作假
  const toolSpans = (rec.spans || []).filter((s) => s.name.startsWith('tool.'));
  const assessSpan = (rec.spans || []).find((s) => s.name.startsWith('agent.assess'));
  const attrs = assessSpan?.attrs || {};

  const points = analysis?.points || [];
  const withEvidence = points.filter((p) => p.evidence && p.evidence.field);

  /* 依据合法率：evidence.field 引用的字段，是不是真的在这次取到的数据里。
     合规第 3 条只查「有没有 evidence」，查不出「evidence 是不是编的」——
     一个模型完全可以写 evidence.field = 'collateral.ltv' 而根本没调过押品工具。
     这里用实际产生了 span 的工具名做前缀比对。 */
  const fetched = new Set(toolSpans.map((s) => s.name.slice('tool.'.length)));
  const legal = withEvidence.filter((p) => {
    const f = String(p.evidence.field);
    const head = f.includes('.') ? f.split('.')[0] : f;
    // signal.* / scene.* / model_lead.* 是外壳无条件放进上下文的，一律合法
    return ['signal', 'scene', 'model_lead'].includes(head) || fetched.has(head);
  });

  return {
    scene: rec.scene,
    signalId: signal?.id || null,
    score: signal?.score ?? null,
    filtered: !!res.filtered,
    degraded: !!rec.degraded,

    // 过程质量
    points: points.length,
    evidenceRate: points.length ? withEvidence.length / points.length : null,
    evidenceLegalRate: withEvidence.length ? legal.length / withEvidence.length : null,
    confidence: analysis?.confidence ?? null,
    guardrails: rec.guardrails || 0,
    actions: (res.advice?.actions || []).length,
    crossCheck: analysis?.crossCheck ? (analysis.crossCheck.agree ? 'agree' : 'diverge') : null,

    // 等级：研判判的 vs 信号带的。只能上调是红线，这里把越界情况显式记下来
    signalLevel: signal?.level ?? null,
    judgedLevel: analysis?.riskLevel ?? null,

    // 成本
    rounds: Number(String(attrs['推理轮次'] || '').split('/')[0].trim()) || null,
    toolCalls: toolSpans.length,
    tokIn: attrs['tokens.in'] ?? null,
    tokOut: attrs['tokens.out'] ?? null,
    durMs: rec.durMs,
  };
}

const LEVELS = ['绿', '黄', '橙', '红'];
const avg = (xs) => {
  const v = xs.filter((x) => typeof x === 'number' && !Number.isNaN(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};
const sum = (xs) => xs.reduce((a, b) => a + (Number(b) || 0), 0);

/** 把一批单次结果压成一行汇总 */
export function summarize(rows) {
  const ran = rows.filter((r) => !r.error);
  const judged = ran.filter((r) => r.judgedLevel);
  return {
    n: rows.length,
    ok: ran.length,
    failed: rows.length - ran.length,
    filtered: ran.filter((r) => r.filtered).length,
    degraded: ran.filter((r) => r.degraded).length,

    evidenceRate: avg(ran.map((r) => r.evidenceRate)),
    evidenceLegalRate: avg(ran.map((r) => r.evidenceLegalRate)),
    confidence: avg(ran.map((r) => r.confidence)),
    guardrails: sum(ran.map((r) => r.guardrails)),
    points: avg(ran.map((r) => r.points)),
    actions: avg(ran.map((r) => r.actions)),

    // 红线度量：研判把等级往下压了几次。改动后这个数必须是 0
    downgrades: judged.filter(
      (r) => LEVELS.indexOf(r.judgedLevel) < LEVELS.indexOf(r.signalLevel),
    ).length,

    rounds: avg(ran.map((r) => r.rounds)),
    toolCalls: avg(ran.map((r) => r.toolCalls)),
    tokIn: sum(ran.map((r) => r.tokIn)),
    tokOut: sum(ran.map((r) => r.tokOut)),
    durMs: avg(ran.map((r) => r.durMs)),
  };
}

/**
 * 跑一轮评测。
 *
 * @param scenes    场景编码数组。取不到信号的场景记 error，不中断整轮
 * @param opts      { skillVersion, repeat, onProgress }
 *                  repeat > 1 时同一条信号重复跑，用来看方差——大模型不是
 *                  确定性的，只跑一次的差值可能全是噪声
 */
export async function runEval(scenes, opts = {}) {
  const { skillVersion, repeat = 1, onProgress } = opts;
  const rows = [];
  const total = scenes.length * repeat;
  let done = 0;

  for (const code of scenes) {
    for (let i = 0; i < repeat; i += 1) {
      try {
        // eslint-disable-next-line no-await-in-loop
        const res = await run(code, {
          dryRun: true, fromLeads: true, fast: true, autoConfirm: true,
          source: 'eval', skillVersion,
        });
        rows.push({ ...measure(res), repeat: i + 1 });
      } catch (e) {
        rows.push({ scene: code, repeat: i + 1, error: e.code === 'NO_SIGNAL' ? '无可用信号' : e.message });
      }
      done += 1;
      if (onProgress) onProgress(Math.round((done / total) * 100), code);
    }
  }

  return { rows, summary: summarize(rows) };
}

/** 默认评测集：所有当前有信号可领的已实现场景 */
export function defaultEvalScenes() {
  return getState().scenes.filter((s) => s.impl).map((s) => s.code);
}

/* 对比两轮的差值。方向要显式声明——「合规命中」少了不一定是好事
   （可能是漏检），「token」少了才是好事，混在一起用同一个箭头是误导。 */
export const DIMS = [
  { key: 'evidenceRate', label: '依据完整率', better: 'up', pct: true },
  { key: 'evidenceLegalRate', label: '依据合法率', better: 'up', pct: true },
  { key: 'confidence', label: '平均置信度', better: 'up' },
  { key: 'downgrades', label: '等级下压次数', better: 'down', gate: true },
  { key: 'degraded', label: '降级次数', better: 'down' },
  { key: 'guardrails', label: '合规命中', better: 'flat' },
  { key: 'rounds', label: '平均推理轮次', better: 'down' },
  { key: 'toolCalls', label: '平均工具调用', better: 'flat' },
  { key: 'tokIn', label: 'token 入', better: 'down' },
  { key: 'tokOut', label: 'token 出', better: 'down' },
];
