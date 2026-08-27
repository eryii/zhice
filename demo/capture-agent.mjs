#!/usr/bin/env node
/* 智能体轨迹捕获：真实调用一次，存成可重放的剧本
 *
 * 用真实 LLM 跑一次 RK-01 研判，把 ReAct 轨迹（轮次、工具调用、取数理由、
 * 参数、返回）与最终分析从 Trace 里捞出来，写成 src/core/demo/trajectory.js。
 * 之后 mock 模式按这份轨迹重放——断网录制也能放出真实的决策过程。
 *
 *   node demo/capture-agent.mjs         默认 deepseek/deepseek-chat-v3-0324
 *   DEMO_LLM_MODEL=qwen/... node demo/capture-agent.mjs
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = 4173;
const OUT = path.join(ROOT, 'src', 'core', 'demo', 'trajectory.js');
const MODEL = process.env.DEMO_LLM_MODEL || 'deepseek/deepseek-chat-v3-0324';

const KEY_FILE = path.join(HERE, '.tts.env');
const KEY = (await fs.readFile(KEY_FILE, 'utf8'))
  .match(/OPENROUTER_API_KEY\s*=\s*(\S+)/)?.[1];
if (!KEY) throw new Error('demo/.tts.env 里没有 OPENROUTER_API_KEY');

const sleep = (t) => new Promise((r) => setTimeout(r, t));

const server = spawn('npx', ['vite', 'preview', '--outDir', 'demo/out/site',
  '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
  cwd: ROOT, stdio: ['ignore', 'ignore', 'pipe'],
});
await sleep(2500);

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'zh-CN' });
const base = `http://127.0.0.1:${PORT}`;

/* 一次性页面：写入真实模型配置 + real 端口 */
const setup = await context.newPage();
await setup.goto(`${base}/index.html#/dashboard`, { waitUntil: 'domcontentloaded' });
await setup.waitForTimeout(2500);
const ok = await setup.evaluate(({ model, key }) => {
  const k = 'zhice-state-v4';
  const st = JSON.parse(localStorage.getItem(k) || 'null');
  if (!st || !st.settings) return 'no-store';
  st._prodDefaults = true;
  st.settings.ports = { ...st.settings.ports, model: 'real', graph: 'mock', delivery: 'mock' };
  st.settings.datasource = 'local';
  st.role = 'zhao';
  localStorage.setItem(k, JSON.stringify(st));
  localStorage.setItem('zhice.llm', JSON.stringify({
    provider: 'openrouter', baseURL: 'https://openrouter.ai/api/v1',
    model, apiKey: key, temperature: 0.3, timeout: 180000, maxTokens: 1600,
  }));
  return 'ok';
}, { model: MODEL, key: KEY });
if (ok !== 'ok') { console.log('前置写入失败:', ok); process.exit(1); }
await setup.close();

/* 主页面：触发一次真实推送 */
const page = await context.newPage();
page.on('pageerror', (e) => console.log('pageerror:', String(e).split('\n')[0]));
await page.goto(`${base}/index.html#/scene/RK-01?tab=flow`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);

console.log(`· 模型 ${MODEL} · 触发 RK-01 真实推送（可能要等 1-3 分钟）…`);
const t0 = Date.now();
page.on('console', (m) => { const t = m.text(); if (/error|fail|失败|No such/i.test(t)) console.log('  [console]', t.slice(0, 200)); });
page.on('requestfailed', (r) => console.log('  [reqfail]', r.method(), r.url().slice(0, 90), r.failure()?.errorText));
page.on('response', (r) => { if (r.url().includes('8787')) console.log('  [resp]', r.request().method(), r.url().replace('http://127.0.0.1:8787', '').slice(0, 60), r.status()); });
page.on('pageerror', (e) => console.log('  [pageerror]', String(e).split('\n')[0]));
const pre = await page.evaluate(async () => {
  let probe = '';
  try {
    const r = await fetch('http://127.0.0.1:8787/api/health');
    probe = `health ${r.status}`;
  } catch (e) { probe = `fetch 失败: ${String(e).slice(0, 80)}`; }
  return {
    llm: localStorage.getItem('zhice.llm'),
    model: JSON.parse(localStorage.getItem('zhice-state-v4') || '{}').settings?.ports?.model,
    run0: JSON.parse(localStorage.getItem('zhice-state-v4') || '{}').runs?.[0]?.id,
    probe,
  };
});
console.log('  pre: llmSet=', !!pre.llm, 'port=', pre.model, 'run0=', pre.run0, 'probe=', pre.probe);
await page.getByRole('button', { name: '触发一次推送' }).click();
const done = page.getByRole('button', { name: /查看 Trace/ });
for (let i = 0; i < 300; i += 1) {
  await sleep(1000);
  const cnt = await done.count();
  if (cnt > 0) { console.log(`  ✓ 运行完成 @${((Date.now() - t0) / 1000).toFixed(0)}s`); break; }
  const loading = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('zhice-state-v4') || '{}');
    const r = (s.runs || [])[0];
    return r ? `${r.id} ${r.status}` : 'no-run';
  }).catch(() => '?');
  if (i % 10 === 0) console.log(`  … ${loading}`);
}

const raw = await page.evaluate(() => JSON.parse(localStorage.getItem('zhice-state-v4')));

const run = raw.runs[0];
const order = raw.orders.find((o) => o.runId === run.id);
if (!run || !order) { console.log('找不到 run/order'); process.exit(1); }
const trajScene = run.scene === 'RK-01' ? 'RK-01' : (order.scene || run.scene);

const agent = run.spans.find((s) => (s.name || '').startsWith('agent.assess'));
const tools = run.spans.filter((s) => s.kind === 'tool' && s.parentSpanId === agent.spanId);

const rounds = [];
tools.forEach((t) => {
  const n = Number(t.attrs?.['轮次'] || 1);
  rounds[n - 1] = rounds[n - 1] || { ms: 0, tools: [] };
  rounds[n - 1].tools.push({
    tool: (t.name || '').replace('tool.', ''),
    from: t.attrs?.['来源'] || '—',
    why: t.attrs?.['取数理由'] || '',
    args: t.attrs?.['取数参数'] || null,
    ret: t.attrs?.['返回'] || '—',
  });
});

const traj = {
  [trajScene]: {
  meta: {
    model: MODEL, skillVer: run.skillVersion, capturedAt: new Date().toISOString(),
    rounds: rounds.length, tools: tools.length,
    tokIn: agent.attrs?.['tokens.in'] || 0, tokOut: agent.attrs?.['tokens.out'] || 0,
  },
  signal: {
    title: order.title || '',
    level: order.level || '橙',
    customer: order.customerId || null,
    customerName: ((raw.customers || []).find((c) => c.id === order.customerId) || {}).name || null,
  },
  rounds: rounds.map((r, i) => ({ n: i + 1, tools: r.tools })),
  final: {
    conclusion: order.analysis.conclusion,
    riskLevel: order.analysis.riskLevel,
    confidence: order.analysis.confidence,
    points: (order.analysis.points || []).map((p) => ({
      text: p.text,
      evidence: p.evidence ? { field: p.evidence.field, value: p.evidence.value } : null,
    })),
    advice: order.advice ? {
      actions: (order.advice.actions || []).map((a) => ({ title: a.title, owner: a.owner, priority: a.priority })),
      products: order.advice.products || [],
      script: order.advice.script || null,
    } : null,
  },
  },
};

await fs.mkdir(path.dirname(OUT), { recursive: true });
const body = `/* 演示用 · 智能体真实调用轨迹回放
 *
 * 由 demo/capture-agent.mjs 用真实模型跑一次 RK-01 捕获而来，
 * mock 端口重放这份轨迹：轮次、工具调用、取数理由、参数与返回全部
 * 来自这次真实调用，断网录制也放得出真实的决策过程。
 * 想换一条更精彩的轨迹：node demo/capture-agent.mjs 重抓一次。
 */
export const TRAJECTORY = ${JSON.stringify(traj, null, 2)};
`;
await fs.writeFile(OUT, body, 'utf8');
console.log(`\n已写入 ${path.relative(ROOT, OUT)}`);
console.log(`  轮次 ${rounds.length} · 工具调用 ${tools.length} · 结论 ${order.analysis.confidence}`);

await browser.close();
server.kill('SIGTERM');
