/* 工小策 · 合规检查
 *
 * 从 engine.js 抽出来的一项**能力**，而不是编排里的一段代码。分界线在于副作用与保证：
 * 取数是只读的，将来可以交给 agent 自己决定调不调；合规检查不行——一旦 agent 能决定
 * 要不要过合规、什么时候过，合规保证当场消失。所以它只能由编排外壳**无条件调用**，
 * agent 碰不到这个函数。
 *
 * 五条规则全是确定性的，刻意不上模型：合规判定必须可复现、可审计、可回归。
 * 真实部署时这里换成行内合规中台的接口，engine 的调用点一行不用动。
 */
import { getState } from './store.js';
import { maskPhone, maskId } from './format.js';

export const BANNED = ['必然违约', '肯定坏账', '保证收益', '稳赚', '必涨'];

const st = () => getState();

/** 无条件执行的五道检查。返回命中明细与放行结论，调用方据此决定是否转人工。 */
export function checkCompliance(scene, analysis, advice, script, spanEvents, opt = {}) {
  const banned = opt.banned || BANNED;
  const gate = opt.confidenceGate ?? 0.6;
  const hits = [];
  const now = Date.now();
  const record = (rule, detail, action) => {
    const hit = { time: now, rule, scene: scene.code, detail, action };
    hits.push(hit);
    // 评测跑的是同一批信号的重放，命中不该混进真实的合规台账
    if (!opt.dry) st().guardrailHits.unshift(hit);
    spanEvents.push({ time: Date.now(), name: `guardrail.${rule}`, payload: detail });
  };

  // 1) 敏感信息脱敏
  const raw = `${script.detail || ''} ${analysis.conclusion}`;
  const phone = opt.maskPII === false ? null : raw.match(/1[3-9]\d{9}/);
  const idno = opt.maskPII === false ? null : raw.match(/\d{17}[\dX]/);
  if (phone || idno) {
    if (phone) script.detail = script.detail.replace(phone[0], maskPhone(phone[0]));
    if (idno) script.detail = script.detail.replace(idno[0], maskId(idno[0]));
    record(
      'mask',
      `命中敏感信息（${phone ? '手机号' : ''}${phone && idno ? '、' : ''}${idno ? '证件号' : ''}），已自动改写：${phone ? maskPhone(phone[0]) : ''} ${idno ? maskId(idno[0]) : ''}`,
      '自动改写',
    );
  }

  // 2) 禁用话术 → 打回重生成
  let regenerated = false;
  banned.forEach((p) => {
    if (analysis.conclusion.includes(p) || analysis.points.some((x) => x.text.includes(p))) {
      const before = analysis.conclusion;
      analysis.conclusion = analysis.conclusion
        .replace(/后续必然违约，建议立即压退/g, '存在较高违约风险，建议审慎评估后有序压退')
        .replace(new RegExp(p, 'g'), '存在较高风险');
      analysis.points.forEach((x) => { x.text = x.text.replace(new RegExp(p, 'g'), '存在较高风险'); });
      record('banned', `命中禁用话术「${p}」，已打回重生成（第 1 次）。改写前：${before.slice(0, 40)}…`, '打回重生成');
      regenerated = true;
    }
  });

  // 3) 依据可溯
  const missing = opt.requireEvidence === false ? 0 : analysis.points.filter((p) => !p.evidence).length;
  if (missing > 0) {
    analysis.confidence = Math.min(analysis.confidence, 0.58);
    record('evidence', `${missing} 个要点缺少 evidence 引用（Skill v${analysis.skillVersion}），标记低置信`, '标低置信 + 人工复核');
  }

  // 4) 置信度门禁
  let humanReview = false;
  if (analysis.confidence < gate) {
    humanReview = true;
    record('confidence', `置信度 ${analysis.confidence.toFixed(2)} < ${gate}，转人工复核队列`, '转人工复核');
  }

  // 5) 高风险人工确认
  if (['红', '橙'].includes(script.level) && scene.engine === 'rk') {
    humanReview = true;
    record('humanreview', `风险等级 ${script.level}，按门禁要求主管确认后触达（演示环境自动视为已确认）`, '主管确认');
  }

  return { hits, humanReview, regenerated, verdict: humanReview ? '放行（附人工复核标记）' : '放行' };
}
