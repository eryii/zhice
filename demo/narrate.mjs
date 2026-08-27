#!/usr/bin/env node
/* 演示录制 · 配音
 *
 *   node demo/narrate.mjs            合成缺的、跳过已有的
 *   node demo/narrate.mjs --force    全部重合成
 *   node demo/narrate.mjs --list     只打印要念的稿子，不调接口
 *
 * 稿子不另写一份。这里把 script.mjs 拿一个「只记台词、不开浏览器」的假导演跑一遍，
 * 拿到的就是录制时会依次出现的那串解说，顺序天然对齐——不需要维护两份文案。
 *
 * 产物：demo/out/voice/<hash>.mp3 + demo/out/voice/manifest.json（含每段实际时长）
 * 录制时 record.mjs 读 manifest，让画面等配音；合成时 build.mjs 按时间点混进音轨。
 *
 * 密钥从 OPENROUTER_API_KEY 读，没有就找 demo/.tts.env（已在 .gitignore 里）。
 */
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { perform } from './script.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VOICE = path.join(HERE, 'out', 'voice');

const MODEL = process.env.DEMO_TTS_MODEL || 'qwen/qwen-audio-3.0-tts-plus';
const VOICE_ID = process.env.DEMO_TTS_VOICE || 'longanlingxin';
/* 接口不收 speed 参数（传了 400），语速偏慢，约 3.7 字/秒。
   用 ffmpeg 的 atempo 变速不变调（1.10x 保持自然舒适语速）。 */
const TEMPO = Number(process.env.DEMO_TTS_TEMPO || 1.10);
const CONCURRENCY = 4;

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);

/* ---------- 密钥 ---------- */
async function apiKey() {
  if (process.env.OPENROUTER_API_KEY) return process.env.OPENROUTER_API_KEY;
  const f = path.join(HERE, '.tts.env');
  if (existsSync(f)) {
    const m = (await fs.readFile(f, 'utf8')).match(/OPENROUTER_API_KEY\s*=\s*(\S+)/);
    if (m) return m[1];
  }
  throw new Error('没有 OPENROUTER_API_KEY。export 一个，或写进 demo/.tts.env');
}

/* ---------- 假导演：只记台词 ----------
 * perform() 里除了 say / chapter / titleCard 之外的一切（点击、滚动、等待、读页面）
 * 在这里都是空转。page 用一个吞掉所有链式调用的 Proxy 顶上。
 * 只有 then 必须是 undefined：await 一个 Proxy 时 JS 会去取 then，取到那个假函数就当它是
 * thenable 去调用，而它永远不会 resolve，整个进程就挂在那儿。catch / finally 反过来要留着，
 * 剧本里有 `page.keyboard.press(...).catch(() => {})` 这种写法。
 */
const NOOP = new Proxy(function noop() {}, {
  get: (t, k) => (k === 'then' || typeof k === 'symbol' ? undefined : NOOP),
  apply: () => NOOP,
});

class Collector {
  constructor() { this.cues = []; this.marks = []; this.page = NOOP; }

  add(kind, text, sub) {
    const clean = (x) => String(x || '').replace(/<[^>]+>/g, '').trim();
    const a = clean(text);
    const b = clean(sub);
    if (!a && !b) return;
    this.cues.push({ kind, text: a, sub: b, speak: [a, b].filter(Boolean).join('。') });
  }

  async say(text, sub) { this.marks.push({ kind: 'say', i: this.cues.length }); this.add('say', text, sub); }
  async titleCard(h, s) { this.marks.push({ kind: 'title', i: this.cues.length }); this.add('title', h, s); }
  /* 段落角标不配音，Director 那边也不取音频，两边要一致。
     但它是稿子的骨架，所以单独记一份给 --md 用。 */
  async chapter(step, total, title, sub) {
    this.marks.push({ kind: 'chapter', step, total, title, sub: sub || '' });
  }

  /* 其余全部空转 */
  async beat() {}
  async sayOff() {}
  async titleOff() {}
  async cursorOn() {}
  async cursorOff() {}
  async click() {}
  async hover() {}
  async goto() {}
  async load() {}
  async scroll() {}
  async scrollTop() {}
  async pan() {}
  async spot() {}
  async spotOff() {}
  async zoomTo() {}
  async zoomOut() {}
  async hold() {}
  async keys() {}
  async box() { return null; }
  async js() { return null; }
  async safe() { return null; }
  holdFor() { return 0; }
}

/* ---------- 工具 ---------- */
const sh = (cmd, args) => new Promise((res, rej) => {
  const p = spawn(cmd, args);
  let err = '';
  p.stderr.on('data', (b) => { err += b; });
  p.on('exit', (c) => (c === 0 ? res() : rej(new Error(err.trim() || `${cmd} 退出码 ${c}`))));
  p.on('error', rej);
});

const duration = (f) => new Promise((res) => {
  const p = spawn('ffprobe', ['-v', 'error', '-show_entries', 'format=duration',
    '-of', 'default=nw=1:nk=1', f]);
  let o = '';
  p.stdout.on('data', (b) => { o += b; });
  p.on('exit', () => res(Math.round((Number(o.trim()) || 0) * 1000)));
  p.on('error', () => res(0));
});

const h = (x) => crypto.createHash('sha1').update(x).digest('hex').slice(0, 12);
/* 两级缓存：下载按 模型|音色|文本 存，变速产物按 再加上倍速 存。
   调语速只重跑 atempo，不再重新调接口——改片长时会反复调这个参数。 */
const srcOf = (text) => h(`${MODEL}|${VOICE_ID}|${text}`);
const mmss = (ms2) => {
  const t = Math.round(ms2 / 1000);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

const keyOf = (text) => h(`${MODEL}|${VOICE_ID}|${TEMPO}|${text}`);

async function synth(text, src, out, token) {
  if (!existsSync(src)) {
    const r = await fetch('https://openrouter.ai/api/v1/audio/speech', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODEL, input: text, voice: VOICE_ID, response_format: 'mp3' }),
    });
    if (!r.ok) throw new Error(`TTS ${r.status}：${(await r.text()).slice(0, 200)}`);
    await fs.writeFile(src, Buffer.from(await r.arrayBuffer()));
  }
  if (TEMPO === 1) await fs.copyFile(src, out);
  else {
    await sh('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', src,
      '-filter:a', `atempo=${TEMPO}`, '-b:a', '128k', out]);
  }
}

/* ---------- 主流程 ---------- */
async function main() {
  const c = new Collector();
  await perform(c, { celue: '', shu: '' });
  const cues = c.cues;

  if (has('--md')) {
    const out = [];
    out.push('# 工小策 · 产品介绍片 · 台词稿', '');
    out.push('改这份稿子没用——它是从 `demo/script.mjs` 里跑出来的。');
    out.push('要改台词请改 `demo/script.mjs` 里对应的 `d.say(...)` / `d.chapter(...)`，');
    out.push('或者把改好的中文发回来，我替你落进去。改完跑 `npm run demo:voice && npm run demo`。', '');
    out.push('| # | 段落 | 屏幕上出现的字 | 念出来的话 |');
    out.push('| --- | --- | --- | --- |');
    let n = 0;
    for (const m of c.marks) {
      if (m.kind === 'chapter') {
        out.push(`| — | **${String(m.step).padStart(2, '0')} / ${m.total}　${m.title}** `
          + `| ${m.sub} | *（段落角标，不配音）* |`);
        continue;
      }
      const q = c.cues[m.i];
      if (!q) continue;
      n += 1;
      const scr = [q.text, q.sub].filter(Boolean).join('<br>');
      out.push(`| ${n} | ${m.kind === 'title' ? '片头 / 片尾' : ''} | ${scr} | ${q.speak} |`);
    }
    const chars = c.cues.reduce((k, q) => k + q.speak.length, 0);
    out.push('', `共 ${c.cues.length} 句 · ${chars} 字 · 语速 ${TEMPO}× 下约 `
      + `${Math.round(chars / 3.7 / TEMPO)} 秒`);
    const f = path.join(HERE, 'out', '台词稿.md');
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, `${out.join('\n')}\n`);
    console.log(`已写出 ${f}`);
    return;
  }

  if (has('--list')) {
    cues.forEach((q, i) => console.log(`${String(i + 1).padStart(2, '0')} [${q.kind}] ${q.speak}`));
    const chars = cues.reduce((n, q) => n + q.speak.length, 0);
    console.log(`\n${cues.length} 段 · ${chars} 字 · 约 ${Math.round(chars / 3.7 / TEMPO)} 秒`);
    return;
  }

  const token = await apiKey();
  await fs.mkdir(VOICE, { recursive: true });

  const items = cues.map((q, i) => {
    const k = keyOf(q.speak);
    return {
      ...q, i, key: k, file: `${k}.mp3`,
      abs: path.join(VOICE, `${k}.mp3`),
      src: path.join(VOICE, `${srcOf(q.speak)}.src.mp3`),
    };
  });

  const todo = items.filter((it) => has('--force') || !existsSync(it.abs));
  console.log(`共 ${items.length} 段，需要处理 ${todo.length} 段`
    + `（音色 ${VOICE_ID} · 变速 ${TEMPO}×，↻ = 命中下载缓存只重新变速）\n`);

  let done = 0;
  const queue = [...todo];
  const worker = async () => {
    for (let it = queue.shift(); it; it = queue.shift()) {
      try {
        const cached = existsSync(it.src);
        await synth(it.speak, it.src, it.abs, token);
        done += 1;
        console.log(`  ${cached ? '↻' : '✓'} ${String(done).padStart(2)}/${todo.length}`
          + `  ${it.speak.slice(0, 32)}…`);
      } catch (e) {
        console.log(`  ✗ ${it.speak.slice(0, 34)}… → ${e.message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const manifest = [];
  for (const it of items) {
    const ok = existsSync(it.abs);
    manifest.push({
      i: it.i, kind: it.kind, text: it.speak,
      file: ok ? it.file : null,
      durMs: ok ? await duration(it.abs) : 0,
    });
  }
  await fs.writeFile(path.join(VOICE, 'manifest.json'),
    JSON.stringify({ model: MODEL, voice: VOICE_ID, tempo: TEMPO, cues: manifest }, null, 2));

  const total = manifest.reduce((n, m) => n + m.durMs, 0);
  const miss = manifest.filter((m) => !m.file).length;
  console.log(`\n────────────────────────────────`);
  console.log(`  语音总长 ${mmss(total)}`);
  if (miss) console.log(`  ⚠︎ ${miss} 段没合成出来，录制时这几句会退回按字数估的停留时长`);
  console.log('\n  下一步：node demo/record.mjs（画面会等配音）');
}

// 只有直接执行才跑；record.mjs / 测试里 import 它拿 Collector 时不该触发合成
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
