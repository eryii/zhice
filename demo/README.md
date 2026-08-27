# 演示录制

用开源工具把这套系统自动走一遍并录成视频。全程无人值守，改一行剧本就能重录。

| 环节 | 工具 | 许可 | 作用 |
| --- | --- | --- | --- |
| 驱动 + 采集 | [Playwright](https://playwright.dev) | Apache-2.0 | 起 Chromium、按剧本操作、注入叠加层；不使用 `recordVideo` |
| 出画面 | Chromium | BSD | 通过 DevTools `Page.startScreencast` 取 JPEG quality 100 帧 |
| 编码 + 合成 | [FFmpeg](https://ffmpeg.org) | LGPL/GPL | 按帧时间戳拼片、H.264 编码、出 720p 与封面、混配音 |
| 字幕与转场 | 本目录的 `overlay.js` | — | 画在页面里，跟着一起被录进帧 |
| 配音 | OpenRouter TTS（`qwen/qwen-audio-3.0-tts-plus`） | 服务 | 按解说稿逐句合成，画面等音频 |

字幕**不是**后期叠上去的。`overlay.js` 由 Playwright 在页面脚本之前注入，
解说、转场页、光标、聚光圈都是页面里的真实 DOM——录进去的帧就是最终帧，
不存在字幕和画面对不齐的问题，也不需要校准录制起点的偏移。

## 跑

```bash
npm run demo:voice     # 合成配音（改了解说词才需要重跑，会跳过没变的句子）
npm run demo           # 录制 + 合成
```

`npm run demo` 等价于 `npm run demo:record && npm run demo:build`。产物在 `demo/out/`：
录制时会先探测 `127.0.0.1:8787`，如果本机 API 没起，会自动拉起
`node server/index.js`（`SCHEDULER=off`），录完只关闭自己拉起的进程。

```
工小策-演示.mp4        1920×1080 H.264，交付用
工小策-演示-720p.mp4   轻量版，发群 / 邮件用
poster.jpg             封面帧
captions.srt           外挂字幕（片内已烧好，这份是给平台和翻译用的）
timeline.json          每句解说的起止毫秒（已对齐视频起点）—— 配音就是拿它对时间
raw.webm               Playwright 原始录像，重新合成时不用再录
voice/                 逐句配音 mp3 + manifest.json（稿子与时长）+ voice.json（混音时间点）
```

## 改

| 想改什么 | 改哪里 |
| --- | --- |
| 片长 | `script.mjs`。当前是 1:40 内的工小策全链路版，覆盖驾驶舱、双工作台、场景治理、四段流水线执行、工单、客户联动、合规、审计、一线权限与命令面板（不涉及工小数） |
| 解说词、镜头顺序、停留时长 | `script.mjs`——只有这一个文件是"内容" |
| 字幕样式、转场页配色、光标 | `overlay.js` 顶部的 CSS |
| 语速节奏 | `director.mjs` 的 `holdFor()`，按字数算停留，不写死 |
| 输出尺寸、码率、封面时间点 | `build.mjs` |

常用开关：

```bash
DEMO_SPEED=6 npm run demo:record   # 六倍速过一遍，改剧本时验选择器用（CSS 过渡不跟着缩，转场页会糊，别拿这版出片）
HEADED=1 npm run demo:record       # 开窗口看着它跑
DEMO_REBUILD=1 npm run demo:record # 强制重建演示站点
DEMO_PORTS=real npm run demo:record # 按系统默认的 real 端口录（见下）
DEMO_W=1920 DEMO_H=1080 ...        # 换录制尺寸
node demo/build.mjs --gif          # 额外导一张预览 GIF
node demo/build.mjs --burn         # 把 captions.srt 再烧一遍（片内已有字幕，一般不用）
```

## 口径

片子按产品讲，不出现技术栈、不出现「演示 / 模拟 / 本地数据」这类字眼。
界面上属于演示脚手架的入口（如「演示控制台」）由 `record.mjs` 在录制前经
`__demo.hideChrome()` 摘掉——挂的是 MutationObserver，路由切换后照样生效。

## 四个不显然的地方

**录制尺寸必须等于视口尺寸。** Playwright 的录制滤镜是
`scale=w='min(iw,W)':h='min(ih,H)':force_original_aspect_ratio=decrease,pad=W:H:0:0:gray`
——只往小缩、不往大放，尺寸对不上就在右下角补一块灰边。
现在按 1920×1080 原生录、`build.mjs` 不再重采样：早先是 1600×900 放大到 1080p，字发虚。
原生尺寸下界面元素相对画幅偏小，靠局部放大补回来。要更高的母版：`DEMO_W=2560 DEMO_H=1440`。

**局部放大不能加 `will-change: transform`。** 加了 Chromium 会把 `#root` 按原尺寸栅格化
再 GPU 拉伸，放大之后字是糊的；不加它会在过渡结束后按新比例重新栅格化，文字才是清的。
缩放期间元素的屏幕位置和 `boundingBox()` 对不上，所以 `director` 在下一次点击 / 滚动 /
圈选之前一定会先复原。

**演示站点单独构建，不复用 `dist/`。** 数据库凭据已经不进前端了，但 `dist/` 是带着
`.env.local` 编出来的，谁要是把 `VITE_API_BASE` 指到某台内网机器，那个主机名会印在
工小数的「造数与库表」页上跟着视频发出去。`record.mjs` 因此单独构建到 `demo/out/site`
并把它置空（回落到本机默认地址），构建完还会扫一遍产物做二次确认。
真要录连库状态：`DEMO_ENV=1`。

**录之前会把模型端口切成 mock。** 系统默认 `ports.model = 'real'`，
干净浏览器里没有 API key，于是每一次模型调用都走 `!isLLMReady()` 那条分支降级成规则模板——
整段「AI 分析」录出来全是黄色降级横幅，置信度 50%，正好把要讲的东西讲反了。
mock 端口才是 README 里那条「断网可完整演示」的路径，`buildAnalysis()` 出的是完整的
结论 / 要点 / 依据 / 置信度。所以 `record.mjs` 会先开一个一次性页面把这个偏好写进
localStorage 再开始录（顺带打上 `_prodDefaults`，否则 `store.load()` 的一次性迁移会把它改回 real）。
想录默认形态：`DEMO_PORTS=real`。

RK-01 的「AI 超时降级」剧本不受影响——那条走的是 `simulate: 'timeout'`，mock 端口照样会降级，
降级本身是个功能，想拍它随时可以加进剧本。

## 配音

```bash
node demo/narrate.mjs --list    # 只打印要念的稿子，不调接口，不花钱
node demo/narrate.mjs           # 合成缺的、跳过已有的
node demo/narrate.mjs --force   # 全部重合成
```

**稿子不另写一份。** `narrate.mjs` 把 `script.mjs` 拿一个「只记台词、不开浏览器」的假导演
跑一遍，收到的就是录制时会依次出现的那串解说——顺序天然对齐，改剧本不用同步改配音稿。
每句按 `模型 + 音色 + 变速 + 文本` 做哈希当文件名，所以改一句只重合成那一句。

**画面等配音，不是配音追画面。** `record.mjs` 读 `voice/manifest.json` 里每段的实际时长，
让对应那句字幕停留 `前置留白 + 音频时长 + 收尾留白`。这样不需要事后拉伸对齐，
录完直接就是同步的。`build.mjs` 再用 `adelay + amix` 把每段摆到记录下来的毫秒上。

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `OPENROUTER_API_KEY` | 读 `demo/.tts.env` | 密钥。`.tts.env` 在 `.gitignore` 里 |
| `DEMO_TTS_VOICE` | `longanlingxin` | 音色 |
| `DEMO_TTS_MODEL` | `qwen/qwen-audio-3.0-tts-plus` | 换模型即换供应商 |
| `DEMO_TTS_TEMPO` | `1.38` | 接口不收 `speed`（传了 400），变速用 ffmpeg 的 `atempo` 做，变速不变调 |
| `DEMO_NOVOICE=1` | — | 录一版无声的，停留时长退回按字数估 |

**换别家 TTS** 只要改 `narrate.mjs` 里的 `synth()`——一个函数，进去是文本出来是 mp3，
其余（收稿、哈希缓存、变速、测时长、排时间点、混音）都不用动。
