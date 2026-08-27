/* 调试：复现 RK-01 触发重放挂起 */
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = 4173;

const server = spawn('npx', ['vite', 'preview', '--outDir', 'demo/out/site',
  '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { stdio: ['ignore', 'ignore', 'pipe'] });
await new Promise((r) => setTimeout(r, 2500));

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'zh-CN' });
await context.addInitScript({ path: path.join(HERE, 'overlay.js') });

const base = `http://127.0.0.1:${PORT}`;
const setup = await context.newPage();
await setup.goto(`${base}/index.html#/dashboard`, { waitUntil: 'domcontentloaded' });
await setup.waitForTimeout(2500);
const ok = await setup.evaluate(() => {
  const k = 'zhice-state-v4';
  const st = JSON.parse(localStorage.getItem(k) || 'null');
  if (!st || !st.settings) return 'no-store';
  st._prodDefaults = true;
  st.settings.ports = { ...st.settings.ports, model: 'mock' };
  st.settings.datasource = 'local';
  st.role = 'zhao';
  const sc = (st.scenes || []).find((x) => x.code === 'RK-01');
  if (sc) delete sc.intervention;
  localStorage.setItem(k, JSON.stringify(st));
  return 'ok';
});
console.log('setup:', ok);
await setup.close();

const page = await context.newPage();
page.on('pageerror', (e) => console.log('pageerror:', String(e).split('\n')[0]));
page.on('requestfailed', (r) => console.log('  [reqfail]', r.method(), r.url().replace('http://127.0.0.1:8787', ''), r.failure()?.errorText));
page.on('response', (r) => { if (r.url().includes('8787') && r.request().method() === 'POST') console.log('  [resp]', r.url().replace('http://127.0.0.1:8787', ''), r.status()); });
page.on('console', (m) => { const t = m.text(); if (/error|Error|undefined is not/i.test(t)) console.log('  [console]', t.slice(0, 160)); });
await page.goto(`${base}/index.html#/scene/RK-01?tab=flow`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2400);

// 复位人工确认开关（对齐 record.mjs）
const sw = page.getByRole('switch');
const swOn = await sw.getAttribute('aria-checked').catch(() => null);
console.log('switch aria-checked:', swOn);
if (swOn === 'true') { await sw.click(); await page.waitForTimeout(500); console.log('已复位开关'); }

console.log('switch count:', await page.locator('.flow-palette .ant-switch').count());
await page.getByRole('button', { name: '触发一次推送' }).click();
console.log('clicked trigger');
await page.waitForTimeout(4000);
console.log('确认按钮 count:', await page.getByRole('button', { name: /确认，继续流转/ }).count());
const flowState = await page.evaluate(() => {
  const nodes = [...document.querySelectorAll('.pipeline-row')].map((n) => ({
    name: n.querySelector('.an-name')?.textContent || '?',
    status: n.querySelector('.an-status')?.textContent || '?',
    logLines: (n.querySelector('.node-log')?.textContent || '').replace(/\s+/g, ' ').slice(0, 140),
  }));
  return nodes;
});
console.log('flow:', JSON.stringify(flowState, null, 1));
const sceneState = await page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('zhice-state-v4') || '{}');
  const sc = (s.scenes || []).find((x) => x.code === 'RK-01');
  return { intervention: sc?.intervention || null };
});
console.log('RK-01 intervention:', JSON.stringify(sceneState.intervention));
for (let i = 0; i < 8; i += 1) {
  await page.waitForTimeout(1000);
  const info = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('zhice-state-v4') || '{}');
    const r = (s.runs || [])[0];
    return {
      run: r ? `${r.id} ${r.status} degraded=${r.degraded} counts=${JSON.stringify(r.counts)}` : 'no-run',
      msg: [...document.querySelectorAll('.ant-message-notice-content')].map((e) => e.textContent),
    };
  });
  console.log(`  t+${i + 1}s ${info.run} msg=${JSON.stringify(info.msg).slice(0, 120)}`);
  if (await page.getByRole('button', { name: /查看 Trace/ }).count()) { console.log('  ✓ trace button'); break; }
}
const dump = await page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('zhice-state-v4') || '{}');
  const r = (s.runs || [])[0];
  const o = (s.orders || []).find((x) => x.runId === r?.id);
  return {
    spans: (r?.spans || []).map((x) => `${x.name} ${x.status}`),
    order: o ? `${o.id} ${o.scene} ${o.status} customer=${o.customerId}` : 'NO-ORDER',
  };
});
console.log('spans:', dump.spans.join(' | '));
console.log('order:', dump.order);

await browser.close();
server.kill('SIGTERM');
process.exit(0);
