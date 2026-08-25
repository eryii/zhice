#!/usr/bin/env node
/* 演示录制 · 合成
 *
 * 全开源链路的后半段：ffmpeg 把 Playwright 录出来的 WebM（VP8）转成
 * 到处都能播的 H.264 MP4，顺带出一版 720p 和一张封面图。
 *
 *   node demo/build.mjs
 *   node demo/build.mjs --burn      把 captions.srt 再烧一遍（片内已有字幕，一般不用）
 *   node demo/build.mjs --gif       额外导一张 12 秒预览 GIF
 *
 * 字幕已经画在页面里录进帧了，所以默认不做叠加——这一步只负责编码与配音混流。
 *
 * ── 背景音乐 ──
 * 放一个 demo/out/music.（mp3|m4a|wav|aac）就会自动垫进去：
 * 循环铺满全片、首尾各淡入淡出、并用 sidechaincompress 让它在有人声时自动压低。
 * 解说之间那些几秒的静音是「一段段拼起来」的主要来源，垫一层底就连上了。
 *
 * ── 配音接口 ────────────────────────────────────────────────
 * 录制会写出 demo/out/timeline.json，里面每条 cue 有 start（毫秒）和 text。
 * 拿它去过任意 TTS，把音频按 cue 顺序放进 demo/out/voice/，再写一份
 * demo/out/voice/voice.json：
 *     [{ "start": 12480, "file": "01.mp3" }, ...]
 * 本文件一旦发现这个清单，就用 adelay + amix 把每段音频摆到对应时间点上，
 * 混成一条音轨随视频一起编码。没有这个文件就出无声版。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'out');
const RAW = existsSync(path.join(OUT, 'raw.mp4'))
  ? path.join(OUT, 'raw.mp4')
  : path.join(OUT, 'raw.webm');
const VOICE = path.join(OUT, 'voice');
const NAME = process.env.DEMO_NAME || '工小策-演示';

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);

const run = (args, label) => new Promise((res, rej) => {
  process.stdout.write(`· ${label} `);
  const t = Date.now();
  const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
  let err = '';
  p.stderr.on('data', (b) => { err += b; });
  p.on('exit', (c) => {
    if (c === 0) { console.log(`✓ ${((Date.now() - t) / 1000).toFixed(1)}s`); res(); }
    else { console.log('✗'); rej(new Error(err.trim() || `ffmpeg 退出码 ${c}`)); }
  });
  p.on('error', (e) => rej(new Error(`找不到 ffmpeg：${e.message}`)));
});

const probe = (file) => new Promise((res) => {
  const p = spawn('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height:format=duration', '-of', 'json', file]);
  let o = '';
  p.stdout.on('data', (b) => { o += b; });
  p.on('exit', () => { try { res(JSON.parse(o)); } catch { res(null); } });
  p.on('error', () => res(null));
});

const mmss = (ms2) => {
  const t = Math.round(ms2 / 1000);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

const mb = async (f) => `${((await fs.stat(f)).size / 1e6).toFixed(1)} MB`;

const MUSIC_EXT = ['mp3', 'm4a', 'wav', 'aac', 'ogg'];
const findMusic = () => MUSIC_EXT
  .map((e) => path.join(OUT, `music.${e}`))
  .find((f) => existsSync(f)) || null;

/** 读配音清单，拼出 ffmpeg 的输入与滤镜；没有配音就返回空 */
async function voiceTrack(durSec) {
  const manifest = path.join(VOICE, 'voice.json');
  if (!existsSync(manifest)) return null;
  const cues = JSON.parse(await fs.readFile(manifest, 'utf8'))
    .filter((c) => c && c.file && existsSync(path.join(VOICE, c.file)));
  if (!cues.length) return null;

  const music = findMusic();
  const inputs = cues.flatMap((c) => ['-i', path.join(VOICE, c.file)]);
  if (music) inputs.push('-stream_loop', '-1', '-i', music);   // 循环，够长就行

  // 每段先统一成 48k 立体声再延时，否则 amix 会因为声道布局不一致直接报错
  const chains = cues.map((c, i) => `[${i + 1}:a]aformat=sample_fmts=fltp:sample_rates=48000:`
    + `channel_layouts=stereo,adelay=${Math.round(c.start)}|${Math.round(c.start)}[v${i}]`);
  /* TTS 出来的均值在 -23dB 左右，配着视频听偏轻。整条轨统一提一档再过限幅——
     所有片段来自同一个音色同一档音量，固定增益比 loudnorm 稳：单遍 loudnorm 是动态的，
     这条轨大段是静音，容易把底噪一起抬上来。 */
  const gain = process.env.DEMO_VOICE_GAIN || '5dB';
  const parts = [...chains];
  parts.push(`${cues.map((_, i) => `[v${i}]`).join('')}`
    + `amix=inputs=${cues.length}:normalize=0:dropout_transition=0,volume=${gain}[vx]`);

  let last = '[vx]';
  if (music) {
    const bed = Number(process.env.DEMO_MUSIC_GAIN || -19);   // dB
    const fo = Math.max(0, durSec - 3.2);
    parts.push('[vx]asplit=2[vk][vs]');                       // 一路进混音，一路当侧链
    parts.push(`[${cues.length + 1}:a]aformat=sample_fmts=fltp:sample_rates=48000:`
      + `channel_layouts=stereo,atrim=0:${durSec.toFixed(2)},asetpts=N/SR/TB,`
      + `volume=${bed}dB,afade=t=in:st=0:d=2.2,afade=t=out:st=${fo.toFixed(2)}:d=3.2[bed0]`);
    // 有人声的时候把垫乐压下去，说完再抬回来
    parts.push('[bed0][vs]sidechaincompress=threshold=0.03:ratio=8:attack=15:release=420'
      + ':makeup=1[bed]');
    parts.push('[bed][vk]amix=inputs=2:normalize=0:dropout_transition=0[vm]');
    last = '[vm]';
  }
  parts.push(`${last}alimiter=limit=0.95[aout]`);

  return {
    n: cues.length,
    music,
    inputs,
    filter: parts.join(';'),
    map: ['-map', '[aout]', '-c:a', 'aac', '-b:a', '176k', '-ar', '48000'],
  };
}

async function main() {
  if (!existsSync(RAW)) {
    console.error(`找不到 ${RAW}\n先跑：node demo/record.mjs`);
    process.exit(1);
  }

  // record.mjs 记下了头部要切掉多少（片头卡之前那段应用加载的废帧）
  let trim = 0;
  const tl = path.join(OUT, 'timeline.json');
  if (existsSync(tl)) trim = Number(JSON.parse(await fs.readFile(tl, 'utf8')).trimMs || 0) / 1000;
  const seek = trim > 0 ? ['-ss', trim.toFixed(3)] : [];

  const info = await probe(RAW);
  const dur = Number(info?.format?.duration || 0) - trim;
  const w = info?.streams?.[0]?.width;
  const h = info?.streams?.[0]?.height;
  console.log(`源片：${w}×${h} · ${mmss(dur * 1000)}`
    + `${trim ? ` · 头部切 ${trim.toFixed(2)}s` : ''} · ${await mb(RAW)}`);

  const voice = await voiceTrack(dur);
  if (!voice) console.log('配音：无（出无声版）\n');
  else {
    console.log(`配音：${voice.n} 段 · 增益 ${process.env.DEMO_VOICE_GAIN || '5dB'}`);
    console.log(voice.music
      ? `垫乐：${path.basename(voice.music)} · ${process.env.DEMO_MUSIC_GAIN || -19}dB · 人声自动压低\n`
      : '垫乐：无（放一个 demo/out/music.mp3 就会自动垫进去）\n');
  }

  /* 录制端已经是原生 1080p（或更高），这里不再重采样——放大只会把 JPEG 帧的糊放得更明显。
     源片比 1080p 大时才缩，缩用 lanczos。 */
  const up = (w && w > 1920) ? 'scale=1920:-2:flags=lanczos' : 'null';
  const srt = path.join(OUT, 'captions.srt').replace(/'/g, "\\'");
  const vchain = has('--burn')
    ? `${up},subtitles='${srt}':force_style='FontName=PingFang SC,FontSize=21,`
      + 'PrimaryColour=&H00FFFFFF,BorderStyle=1,Outline=1,Shadow=1,MarginV=44\''
    : up;

  // Playwright 的 WebM 是可变帧率，统一成 30fps CFR，否则有些播放器进度条会跳
  const enc = ['-fps_mode', 'cfr', '-r', '30', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'];
  const audio = voice ? voice.map : ['-an'];

  const mp4 = path.join(OUT, `${NAME}.mp4`);
  await run([
    ...seek, '-i', RAW, ...(voice ? voice.inputs : []),
    ...(voice
      ? ['-filter_complex', `[0:v]${vchain === 'null' ? 'copy' : vchain}[vout];${voice.filter}`,
        '-map', '[vout]']
      : [...(vchain === 'null' ? [] : ['-vf', vchain]), '-map', '0:v']),
    // CRF 18 + 大 GOP：屏幕录制大片面积静止，码率主要花在文字边缘上
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-profile:v', 'high', '-level', '4.2',
    '-x264-params', 'aq-mode=3:aq-strength=0.8',
    ...enc, ...audio, mp4,
  ], `1080p H.264 → ${NAME}.mp4`);

  const small = path.join(OUT, `${NAME}-720p.mp4`);
  await run([
    '-i', mp4, '-vf', 'scale=1280:-2:flags=lanczos',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '24', ...enc,
    ...(voice ? ['-c:a', 'aac', '-b:a', '128k'] : ['-an']), small,
  ], `720p 轻量版 → ${NAME}-720p.mp4`);

  const poster = path.join(OUT, 'poster.jpg');
  await run(['-ss', String(trim + Math.min(6, dur / 2)), '-i', RAW, '-frames:v', '1',
    ...(up === 'null' ? [] : ['-vf', up]), '-q:v', '2', poster], '封面帧 → poster.jpg');

  if (has('--gif')) {
    const pal = path.join(OUT, 'palette.png');
    const gif = path.join(OUT, `${NAME}.gif`);
    const seg = ['-ss', String(trim + 10), '-t', '12', '-i', RAW];
    await run([...seg, '-vf', 'fps=12,scale=900:-1:flags=lanczos,palettegen=stats_mode=diff', pal],
      'GIF 调色板');
    await run([...seg, '-i', pal,
      '-lavfi', 'fps=12,scale=900:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3',
      gif], `预览 GIF → ${NAME}.gif`);
    await fs.rm(pal, { force: true });
  }

  console.log('\n────────────────────────────────');
  for (const f of (await fs.readdir(OUT)).sort()) {
    if (f.startsWith('raw.') || f === 'site' || f === 'voice' || f === 'frames'
      || f.startsWith('.')) continue;
    console.log(`  ${f.padEnd(28)} ${await mb(path.join(OUT, f))}`);
  }
  console.log(`\n  open "${mp4}"`);
}

main().catch((e) => { console.error(`\n${e.message}`); process.exit(1); });
