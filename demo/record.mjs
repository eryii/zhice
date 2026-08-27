#!/usr/bin/env node
/* 演示录制 · 采集
 *
 * 全开源链路的前半段：Playwright 起一个 Chromium 按剧本走一遍，
 * 但**不用**它自带的 recordVideo——那条路把 CDP 截屏写死成 JPEG quality 80，
 * 中文小字的边缘会糊出一圈振铃，这是画质的天花板，换编码器也救不回来。
 * 这里自己开 Page.startScreencast 取 quality 100 的帧，按帧时间戳拼成视频。
 * 顺带两个好处：起录时刻精确可知（不用反推偏移），帧率跟着界面重绘走。
 *
 *   npm run demo:record            默认 1600×900 视口 / 1920×1080 出片
 *   HEADED=1 npm run demo:record   开窗口看着它跑
 *   DEMO_SPEED=3 npm run demo:record   三倍速过一遍，改剧本时用
 *
 * 产物：demo/out/raw.webm · demo/out/captions.srt · demo/out/timeline.json
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Director } from './director.mjs';
import { perform, meta } from './script.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT = path.join(HERE, 'out');
const SITE = path.join(OUT, 'site');       // 演示专用构建，不动用户的 dist/

const PORT = Number(process.env.DEMO_PORT || 4173);
const API_PORT = Number(process.env.DEMO_API_PORT || 8787);
/* 视口即出片尺寸。Playwright 的录制滤镜是
     scale=w='min(iw,W)':h='min(ih,H)':force_original_aspect_ratio=decrease,pad=W:H:0:0:gray
   ——只会往小缩、不会往大放，尺寸对不上就在右下补一块灰边，所以这两个数必须相等。
   直接按 1920×1080 原生录：之前是 1600×900 再放大，字发虚。原生尺寸下界面元素
   相对画幅偏小，靠 click 的局部放大补回来（见 overlay.js 的 zoom）。
   要更高的母版：DEMO_W=2560 DEMO_H=1440。 */
const VIEW = { width: Number(process.env.DEMO_W || 1920), height: Number(process.env.DEMO_H || 1080) };
const VIDEO = { ...VIEW };
const DSF = Number(process.env.DEMO_DSF || 1);
const HEAD_MS = 250;                       // 片头卡之前保留的引子长度
const HEADED = !!process.env.HEADED;
const FRAMES = path.join(OUT, 'frames');

const log = (...a) => console.log(...a);
const sleep = (t) => new Promise((r) => setTimeout(r, t));

/* 按帧时间戳拼片。screencast 是可变帧率——界面不动就不发帧——
   所以用 concat 解复用器给每帧写上真实时长，再统一成 30fps CFR。 */
async function assemble(shots, out) {
  const list = path.join(FRAMES, 'frames.txt');
  const lines = [];
  for (let i = 0; i < shots.length; i += 1) {
    const next = shots[i + 1];
    const dur = next ? Math.max(0.001, next.t - shots[i].t) : 0.06;
    lines.push(`file '${shots[i].file.replace(/'/g, "'\\''")}'`, `duration ${dur.toFixed(4)}`);
  }
  lines.push(`file '${shots[shots.length - 1].file.replace(/'/g, "'\\''")}'`);
  await fs.writeFile(list, `${lines.join('\n')}\n`);

  log(`· 拼帧：${shots.length} 帧 → raw.mp4`);
  await new Promise((res, rej) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'concat', '-safe', '0', '-i', list,
      // 中间片用近无损，画质损失留到 build.mjs 那一次编码上
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12',
      '-fps_mode', 'cfr', '-r', '30', '-pix_fmt', 'yuv420p', out]);
    let err = '';
    p.stderr.on('data', (b) => { err += b; });
    p.on('exit', (c) => (c === 0 ? res() : rej(new Error(err.trim() || `拼帧失败 ${c}`))));
    p.on('error', rej);
  });
}

const probeDuration = (file) => new Promise((res) => {
  const p = spawn('ffprobe', ['-v', 'error', '-show_entries', 'format=duration',
    '-of', 'default=nw=1:nk=1', file]);
  let o = '';
  p.stdout.on('data', (b) => { o += b; });
  p.on('exit', () => res(Number(o.trim()) || 0));
  p.on('error', () => res(0));
});

/* ---------- 1. 演示专用构建 ----------
 * 不复用 dist/，单独构建到 demo/out/site，并且把 API 地址置空（回落到本机默认）。
 * 数据库凭据早就不进前端了，这里防的是另一件事：谁的 .env.local 把 VITE_API_BASE
 * 指到了某台内网机器上，那个主机名会印在「造数与库表」页上跟着视频发出去。
 * 演示本来就跑本地模式，不需要它。真要录连库状态：DEMO_ENV=1。
 * （Vite 的 loadEnv 里 process.env 在 .env 文件之后覆盖，所以传空串是有效的。）
 */
async function ensureBuild() {
  const keepEnv = !!process.env.DEMO_ENV;
  if (existsSync(path.join(SITE, 'index.html'))
      && existsSync(path.join(SITE, 'platform.html'))
      && !process.env.DEMO_REBUILD) {
    log('· demo/out/site 已存在，跳过构建（DEMO_REBUILD=1 强制重建）');
    return;
  }
  log(`· 构建演示站点 → demo/out/site${keepEnv ? '（保留 .env.local 的地址）' : '（用默认本机地址）'} …`);
  await new Promise((res, rej) => {
    const p = spawn('npx', ['vite', 'build', '--outDir', 'demo/out/site', '--emptyOutDir'], {
      cwd: ROOT,
      stdio: 'inherit',
      env: keepEnv ? process.env : { ...process.env, VITE_API_BASE: '' },
    });
    p.on('exit', (c) => (c === 0 ? res() : rej(new Error(`vite build 退出码 ${c}`))));
  });

  if (!keepEnv) await assertNoSecrets();
}

/* 构建完抽查一遍：.env.local 里的任何值都不该出现在要拿去录像的产物里 */
async function assertNoSecrets() {
  const envFile = path.join(ROOT, '.env.local');
  if (!existsSync(envFile)) return;
  const needles = (await fs.readFile(envFile, 'utf8'))
    .split('\n')
    .map((l) => l.split('=').slice(1).join('=').trim())
    .filter((v) => v.length > 12 && !v.startsWith('#'));
  if (!needles.length) return;

  const files = [];
  const walk = async (dir) => {
    for (const e of await fs.readdir(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) await walk(f);
      else if (/\.(js|html|css)$/.test(e.name)) files.push(f);
    }
  };
  await walk(SITE);

  for (const f of files) {
    const text = await fs.readFile(f, 'utf8');
    const hit = needles.find((n) => text.includes(n));
    if (hit) {
      throw new Error(`演示产物里出现了 .env.local 中的值（${path.relative(ROOT, f)}）。`
        + '录出来的视频会带上它，已中止。');
    }
  }
  log('  已确认产物不含 .env.local 中的连接信息');
}

/* ---------- 2. 起静态预览服务 ---------- */
async function startServer() {
  log(`· 启动 vite preview :${PORT} …`);
  // vite 默认只绑 [::1]，显式指定 IPv4，免得 Chromium 与 fetch 各自解析出不同地址
  const p = spawn('npx', ['vite', 'preview', '--outDir', 'demo/out/site',
    '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
  });
  p.stdout.on('data', () => {});
  p.stderr.on('data', (b) => process.stderr.write(`  [preview] ${b}`));

  for (let i = 0; i < 60; i += 1) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/index.html`);
      if (r.ok) { log('  服务就绪'); return p; }
    } catch { /* 还没起来 */ }
    await sleep(500);
  }
  p.kill('SIGTERM');
  throw new Error('vite preview 启动超时');
}

async function apiReady() {
  try {
    const r = await fetch(`http://127.0.0.1:${API_PORT}/api/health`);
    return r.ok;
  } catch {
    return false;
  }
}

/* ---------- 2b. 起本机 API 服务 ----------
 * 工小数页面和工小策新推送都需要本机 API。已存在就复用；不存在才由录制脚本拉起，
 * 录完只关闭自己拉起的这一份。
 */
async function startApiServer() {
  if (process.env.DEMO_NO_API) {
    log('· DEMO_NO_API=1，跳过本机 API 自启动');
    return null;
  }
  if (await apiReady()) {
    log(`· 本机 API 已就绪 :${API_PORT}`);
    return null;
  }

  log(`· 启动本机 API :${API_PORT} …`);
  const p = spawn('node', ['server/index.js'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      PORT: String(API_PORT),
      SCHEDULER: process.env.SCHEDULER || 'off',
      WEB_ORIGIN: process.env.WEB_ORIGIN
        || `http://127.0.0.1:${PORT},http://localhost:${PORT}`,
    },
  });
  p.stdout.on('data', (b) => {
    const s = String(b);
    if (/ERROR|WARN/.test(s)) process.stderr.write(`  [api] ${s}`);
  });
  p.stderr.on('data', (b) => process.stderr.write(`  [api] ${b}`));

  for (let i = 0; i < 90; i += 1) {
    if (await apiReady()) { log('  API 服务就绪'); return p; }
    if (p.exitCode != null) break;
    await sleep(500);
  }
  try { p.kill('SIGTERM'); } catch { /* 已退出 */ }
  throw new Error('本机 API 启动超时。请确认 docker compose 里的 Postgres 与 Neo4j 已健康。');
}

/* ---------- 3. 录 ---------- */
async function main() {
  await fs.mkdir(OUT, { recursive: true });
  await ensureBuild();
  const apiServer = await startApiServer();
  const server = await startServer();
  const stop = () => {
    try { server.kill('SIGTERM'); } catch { /* 已退出 */ }
    if (apiServer) {
      try { apiServer.kill('SIGTERM'); } catch { /* 已退出 */ }
    }
  };
  process.on('SIGINT', () => { stop(); process.exit(130); });

  const base = `http://127.0.0.1:${PORT}`;
  const ctxUrls = { celue: `${base}/index.html#/dashboard`, shu: `${base}/platform.html#/lake` };

  log(`· 启动 Chromium（${VIEW.width}×${VIEW.height} 原生录制）`);
  const browser = await chromium.launch({
    headless: !HEADED,
    args: ['--force-color-profile=srgb', '--font-render-hinting=none',
      '--disable-features=IsolateOrigins', '--hide-scrollbars'],
  });

  const context = await browser.newContext({
    viewport: VIEW,
    deviceScaleFactor: DSF,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    colorScheme: 'light',
  });

  // 叠加层要在页面脚本之前注入，且跨导航常驻
  await context.addInitScript({ path: path.join(HERE, 'overlay.js') });

  /* 先用一个一次性页面把本机偏好写好，再开真正要录的那一页。
     系统默认 ports.model = 'real'：没配密钥时每一次模型调用都会降级成规则模板，
     整段「AI 分析」录出来全是降级横幅。演示本来就跑离线形态，切 mock 才是
     README 里写的那条「断网可完整演示」的路径。想录默认形态：DEMO_PORTS=real。
     注意 store.load() 里有一次性迁移会把 mock 改回 real，所以要同时打上 _prodDefaults。 */
  if (process.env.DEMO_PORTS !== 'real') {
    const setup = await context.newPage();
    await setup.goto(ctxUrls.celue, { waitUntil: 'domcontentloaded' });
    await setup.waitForTimeout(2500);
    const ok = await setup.evaluate(() => {
      const k = 'zhice-state-v4';
      const st = JSON.parse(localStorage.getItem(k) || 'null');
      if (!st || !st.settings) return false;
      st._prodDefaults = true;              // 挡住 load() 里 mock → real 的迁移
      st.settings.ports = { ...st.settings.ports, model: 'mock' };
      st.settings.datasource = 'local';
      st.role = 'zhao';                     // 系统管理员：场景中心与审计流水都在他的菜单里
      /* 上次录制可能在 RK-01 上开了「研判后人工确认」并同步回服务端，
         不复位的话第一个触发镜头会卡在确认弹窗上，剧本就走偏了 */
      const sc = (st.scenes || []).find((x) => x.code === 'RK-01');
      if (sc) delete sc.intervention;
      localStorage.setItem(k, JSON.stringify(st));
      return true;
    });
    log(`· 演示前置：模型端口 → mock，登入身份 → 赵刚${ok ? '' : '（写入失败，将按默认形态录）'}`);
    const sv = setup.video();
    await setup.close();
    await sv?.delete().catch(() => {});     // 这一页的录像不要
  }

  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(`  ⚠︎ page error: ${String(e).split('\n')[0]}`));

  /* 有配音就让画面等配音：每段解说停留 = 音频时长 + 前后留白 */
  let voice = null;
  const manifest = path.join(OUT, 'voice', 'manifest.json');
  if (existsSync(manifest) && !process.env.DEMO_NOVOICE) {
    const m = JSON.parse(await fs.readFile(manifest, 'utf8'));
    voice = m.cues;
    const have = voice.filter((v) => v.file).length;
    log(`· 配音：${have}/${voice.length} 段（${m.voice} · ${m.tempo}×），画面按音频时长停留`);
    // 大面积缺音时停留时长会退回按字数估，片长和节奏都不是最终形态，别当成品
    if (have < voice.length * 0.8) {
      log(`  ⚠︎ 缺 ${voice.length - have} 段。这一版的停留时长是估出来的，`
        + '配音补齐后需要重录（node demo/narrate.mjs 会告诉你为什么没合成出来）');
    }
  }

  const d = new Director(page, { log, voice });

  await page.goto(ctxUrls.celue, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);           // 让 React 挂载 + 首屏动画走完

  // 界面上属于「这是个演示」的入口不该出现在成片里
  await page.evaluate(() => window.__demo.hideChrome(['演示控制台'])).catch(() => {});

  /* 上一次录制会在 RK-01 上打开「研判后人工确认」并同步回服务端，
     不从界面复位的话，第一次触发会卡在确认弹窗，剧本就走偏了。
     服务端水合会延后落地并覆盖本地状态，所以先等它落地、再从界面把开关
     点回「关」（这一步会同步回服务端），并复读确认它不再回跳。 */
  await page.evaluate(() => { window.location.hash = '#/scene/RK-01?tab=flow'; });
  await page.waitForTimeout(2600);
  for (let i = 0; i < 3; i += 1) {
    const sw = page.getByRole('switch');
    const on = await sw.getAttribute('aria-checked').catch(() => null);
    if (on !== 'true') break;
    await sw.click();
    await page.waitForTimeout(900);
  }
  const finalSw = await page.getByRole('switch').getAttribute('aria-checked').catch(() => null);
  if (finalSw === 'true') log('  ⚠︎ RK-01 人工确认开关仍为开，第一次触发会停在确认弹窗');
  else log('· 已复位 RK-01 的「人工确认」开关（上次录制的残留）');
  await page.evaluate(() => { window.location.hash = '#/dashboard'; });
  await page.waitForTimeout(900);

  /* ---------- 自己接管截屏 ---------- */
  await fs.rm(FRAMES, { recursive: true, force: true });
  await fs.mkdir(FRAMES, { recursive: true });
  const client = await context.newCDPSession(page);
  const shots = [];               // { file, t }  t 是帧交换时刻（秒）
  let pending = 0;
  let n = 0;
  client.on('Page.screencastFrame', (f) => {
    // 必须先回执，晚了浏览器就不再发帧了；落盘异步排在后面
    client.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    const file = path.join(FRAMES, `f${String(n++).padStart(6, '0')}.jpg`);
    shots.push({ file, t: f.metadata.timestamp });
    pending += 1;
    fs.writeFile(file, Buffer.from(f.data, 'base64')).finally(() => { pending -= 1; });
  });
  await client.send('Page.startScreencast', {
    format: 'jpeg', quality: 100, maxWidth: VIDEO.width, maxHeight: VIDEO.height, everyNthFrame: 1,
  });
  await page.waitForTimeout(300);
  d.t0 = Date.now();                        // 字幕时间轴的零点

  let failed = null;
  try {
    await perform(d, ctxUrls);
  } catch (e) {
    failed = e;
    console.error('\n剧本中断：', e.message);
  }
  await page.waitForTimeout(600);

  const dur = d.at();
  await client.send('Page.stopScreencast').catch(() => {});
  await page.waitForTimeout(400);
  while (pending > 0) await sleep(60);      // 等最后几帧落完盘
  await context.close();
  await browser.close();
  stop();

  if (shots.length < 10) throw new Error(`只收到 ${shots.length} 帧，截屏没跑起来`);
  const raw = path.join(OUT, 'raw.mp4');
  const t0s = shots[0].t;
  await assemble(shots, raw);
  await fs.rm(FRAMES, { recursive: true, force: true });
  await fs.rm(path.join(OUT, 'raw.webm'), { force: true });

  /* 视频从 newPage() 就开始录，而字幕的零点是首屏稳定之后——两者差着一两秒。
     烧在画面里的字幕不受影响，但外挂 SRT 和拿去对配音的 timeline 必须补上这段。
     用成片时长反推最准：offset = 视频总长 − 最后一次打点。 */
  const videoMs = Math.round((await probeDuration(raw)) * 1000);
  // 起录时刻是已知的（第一帧的时间戳），不用再从片长反推
  const offset = Math.max(0, Math.round(d.t0 - t0s * 1000));
  /* 视频从 newPage() 起录，片头卡出现之前那一两秒是应用在加载，成片里是废帧。
     把它切掉，只留 250ms 让画面站住；剩下的时间轴按切完之后重新对齐。 */
  const trim = Math.max(0, offset - HEAD_MS);
  d.shift(offset - trim);

  /* 给 build.mjs 的混音清单：每段音频摆在哪一毫秒 */
  const track = d.timeline.filter((c) => c.audio)
    .map((c) => ({ start: c.audio.start, file: c.audio.file }));
  if (track.length) {
    await fs.writeFile(path.join(OUT, 'voice', 'voice.json'), JSON.stringify(track, null, 2));
  }

  await fs.writeFile(path.join(OUT, 'captions.srt'), d.srt(), 'utf8');
  await fs.writeFile(
    path.join(OUT, 'timeline.json'),
    JSON.stringify({
      meta, durationMs: videoMs - trim, offsetMs: offset, trimMs: trim,
      view: VIEW, video: VIDEO, cues: d.timeline,
    }, null, 2),
    'utf8',
  );

  const { size } = await fs.stat(raw);
  const finalMs = videoMs - trim;
  const sec = Math.round(finalMs / 1000);
  const mmss = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  log('\n────────────────────────────────');
  log(`  raw.mp4       ${(size / 1e6).toFixed(1)} MB · ${shots.length} 帧 · 成片约 ${mmss}`);
  log(`  captions.srt  ${d.timeline.length} 条字幕`);
  if (track.length) log(`  voice.json    ${track.length} 段配音已排好时间点`);
  if (d.warnings.length) {
    log(`\n  ${d.warnings.length} 处步骤被跳过：`);
    d.warnings.forEach((w) => log(`   · ${w}`));
  }
  log('\n  下一步：node demo/build.mjs');
  if (failed) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });
