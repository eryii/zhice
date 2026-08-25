/* 演示录制 · 导演
 *
 * 把 Playwright 的原子操作包成"镜头语言"：说一句话、把光标挪过去、点一下、
 * 滚一段、圈出某个元素。剧本（script.mjs）只描述要拍什么，节奏和补间在这里。
 *
 * 两条约定：
 *   1. 每个动作都过 safe()。四分钟的一镜到底，不能因为一个选择器改了名就整条废掉，
 *      失败只记一条警告然后继续往下走。
 *   2. 所有 caption 同时写进 timeline，录完导出 SRT——虽然字幕已经烧在画面里了，
 *      但换语言、上传平台时还是要一份外挂字幕。
 */

const SPEED = Number(process.env.DEMO_SPEED || 1);   // >1 加快（调试用）
export const ms = (n) => Math.max(0, Math.round(n / SPEED));

/* 配音存在时的留白：字幕交叉淡入的提前量、念完之后的收尾 */
const LEAD = { say: 170, chapter: 300, title: 450 };
const TAIL = { say: 250, chapter: 400, title: 600 };

export class Director {
  constructor(page, { log = console.log, voice = null } = {}) {
    this.page = page;
    this.log = log;
    this.t0 = Date.now();
    this.timeline = [];
    this.warnings = [];
    this.cur = { x: 800, y: 500 };
    this.voice = voice;        // narrate.mjs 出的 manifest.cues，顺序与本文件的解说一一对应
    this.vi = 0;
    this.zoomed = false;
  }

  /** 取下一段配音。顺序对齐靠的是 script.mjs 里 say/chapter/titleCard 的调用次序 */
  nextVoice() {
    if (!this.voice) return null;
    const v = this.voice[this.vi];
    this.vi += 1;
    return v && v.file && v.durMs ? v : null;
  }

  /** 不受 DEMO_SPEED 影响的等待——跟着音频走的时长不能被缩放 */
  async hold(t) { await this.page.waitForTimeout(Math.max(0, Math.round(t))); }

  /* 相对录制起点的毫秒数 */
  at() { return Date.now() - this.t0; }

  async safe(what, fn) {
    try { return await fn(); } catch (e) {
      const msg = `${what} → ${String(e.message || e).split('\n')[0]}`;
      this.warnings.push(msg);
      this.log(`  ⚠︎ ${msg}`);
      return null;
    }
  }

  async js(fn, arg) {
    return this.safe('evaluate', () => this.page.evaluate(fn, arg));
  }

  async beat(t = 600) { await this.page.waitForTimeout(ms(t)); }

  /* ---------- 目标解析 ---------- */
  loc(t) {
    const p = this.page;
    if (!t) return null;
    if (typeof t !== 'string') {
      if (t.css) return p.locator(t.css).first();
      if (t.role) return p.getByRole(t.role, { name: t.name, exact: !!t.exact }).first();
      if (t.text) return p.getByText(t.text, { exact: !!t.exact }).first();
      if (t.nth != null && t.each) return p.locator(t.each).nth(t.nth);
      return null;
    }
    return /^[.#[]|^[a-z]+[.#[>\s]|^(main|nav|header|table|tbody|tr|canvas|svg)\b/.test(t)
      ? p.locator(t).first()
      : p.getByText(t, { exact: false }).first();
  }

  /* ---------- 解说 ---------- */
  /* 中文字幕的舒适阅读速度约 5 字 / 秒，起停各留一拍。
     观众还要同时看界面，所以宁可慢——上一版全片 4 分钟，实测跟不上。 */
  holdFor(...parts) {
    const n = parts.filter(Boolean).join('').replace(/<[^>]+>/g, '').length;
    return Math.min(9500, Math.max(3000, 1600 + n * 200));
  }

  /** during：跟这句解说同时进行的动作（滚动、放大、翻页）。
   *  说完之前动作就做完了就补齐剩下的时间，超了就顺延——片长紧的时候全靠它省。 */
  async say(text, sub, { hold, during } = {}) {
    const start = this.at();
    const v = this.nextVoice();
    await this.js(() => window.__demo.sectionOff());
    await this.js(([t, s]) => window.__demo.caption(t, s), [text || '', sub || '']);
    const audioAt = this.at() + LEAD.say;
    this.log(`  ▸ ${text}${v ? ` （${(v.durMs / 1000).toFixed(1)}s）` : ''}`);

    const total = v ? LEAD.say + v.durMs + TAIL.say : ms(LEAD.say + (hold || this.holdFor(text, sub)));
    const from = this.at();
    if (during) await during();
    const left = total - (this.at() - from);
    if (left > 0) await this.hold(left);

    this.timeline.push({
      start, end: this.at(),
      text: [text, sub ? sub.replace(/<[^>]+>/g, '') : ''].filter(Boolean).join('\n'),
      audio: v ? { file: v.file, start: audioAt } : null,
    });
  }

  async sayOff(hold = 400) {
    await this.js(() => window.__demo.captionOff());
    if (hold) await this.beat(hold);
  }

  /** 一段流程一张转场页。step/total 决定卡片底部那排刻度点亮到第几格 */
  /* 转场页不占配音——标题就写在卡上，念一遍是浪费片长 */
  async chapter(step, total, title, sub, hold = 900) {
    const start = this.at();
    const no = `${String(step).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;
    await this.js(() => window.__demo.captionOff());
    await this.zoomOut();
    await this.beat(200);
    await this.js(([n, t, s, i, k]) => window.__demo.chapter(n, t, s, i, k),
      [no, title, sub || '', step, total]);
    this.log(`\n━━ ${no}  ${title}`);
    await this.beat(hold);
    await this.js(() => window.__demo.chapterOff());
    await this.beat(380);
    this.timeline.push({ start, end: this.at(), text: [title, sub].filter(Boolean).join('\n') });
  }

  async titleCard(h, s, foot, hold = 4200) {
    const start = this.at();
    const v = this.nextVoice();
    await this.js(([a, b, c]) => window.__demo.title(a, b, c), [h, s, foot || '']);
    const audioAt = this.at() + LEAD.title;
    if (v) await this.hold(LEAD.title + v.durMs + TAIL.title);
    else await this.beat(hold);
    this.timeline.push({
      start, end: this.at(), text: [h, s].filter(Boolean).join('\n'),
      audio: v ? { file: v.file, start: audioAt } : null,
    });
  }

  async titleOff(hold = 500) {
    await this.js(() => window.__demo.titleOff());
    await this.beat(hold);
  }

  async keys(list, hold = 1100) {
    await this.js((l) => window.__demo.keys(l), list);
    await this.beat(hold);
    await this.js(() => window.__demo.keys(null));
  }

  /* ---------- 光标 ---------- */
  async cursorOn() {
    await this.js(([x, y]) => { window.__demo.cursorAt(x, y); window.__demo.cursorOn(); },
      [this.cur.x, this.cur.y]);
    await this.page.mouse.move(this.cur.x, this.cur.y);
  }

  async cursorOff() { await this.js(() => window.__demo.cursorOff()); }

  /** 缓动着把光标挪过去，同时发真实 mousemove——hover 态才会亮 */
  async moveTo(x, y, dur = 520) {
    const steps = Math.max(6, Math.round(ms(dur) / 16));
    const { x: sx, y: sy } = this.cur;
    for (let i = 1; i <= steps; i += 1) {
      const p = i / steps;
      const e = p < 0.5 ? 2 * p * p : 1 - ((-2 * p + 2) ** 2) / 2;   // easeInOutQuad
      const nx = sx + (x - sx) * e;
      const ny = sy + (y - sy) * e;
      await this.page.mouse.move(nx, ny);
      await this.page.evaluate(([a, b]) => window.__demo.cursorAt(a, b), [nx, ny]).catch(() => {});
      await this.page.waitForTimeout(14);
    }
    this.cur = { x, y };
  }

  async box(target) {
    const l = this.loc(target);
    if (!l) return null;
    try {
      await l.waitFor({ state: 'visible', timeout: 4000 });
      return await l.boundingBox();
    } catch { return null; }
  }

  /** 挪过去 → 涟漪 → 真点。target 解析不到就抛给 safe() 记一条警告 */
  async click(target, { dur = 620, settle = 1300, offset, zoom = 0, zoomHold = 0 } = {}) {
    return this.safe(`click ${JSON.stringify(target)}`, async () => {
      await this.zoomOut();
      const l = this.loc(target);
      await l.scrollIntoViewIfNeeded({ timeout: 4000 }).catch(() => {});
      const b = await l.boundingBox();
      if (!b) throw new Error('元素不可见');
      const x = b.x + (offset ? offset[0] : b.width / 2);
      const y = b.y + (offset ? offset[1] : b.height / 2);
      await this.moveTo(x, y, dur);
      await this.beat(180);
      await this.page.evaluate(([a, bb]) => window.__demo.ripple(a, bb), [x, y]).catch(() => {});
      await this.page.mouse.click(x, y);
      await this.beat(settle);
      // 点完就把这一块推近，密集的中后台界面在短片里靠这个才读得清
      if (zoom) {
        await this.page.evaluate(([a, b2, sc]) => window.__demo.zoom(a, b2, sc, 800, sc + 0.05, 7000),
          [x, y, zoom]);
        this.zoomed = true;
        await this.hold(800 + zoomHold);
      }
      return true;
    });
  }

  async hover(target, { dur = 560, hold = 1000 } = {}) {
    return this.safe(`hover ${JSON.stringify(target)}`, async () => {
      await this.zoomOut();
      const b = await this.box(target);
      if (!b) throw new Error('元素不可见');
      await this.moveTo(b.x + b.width / 2, b.y + b.height / 2, dur);
      await this.beat(hold);
    });
  }

  /* ---------- 局部放大 ----------
   * 放大期间 boundingBox() 给的还是布局坐标，跟屏幕上的位置对不上，
   * 所以任何要按坐标操作的动作（点击、悬停、圈选、滚动）都会先自动复原。
   */
  async zoomTo(target, { scale = 1.6, dur = 800, hold = 0, at } = {}) {
    await this.zoomOut();
    return this.safe(`zoom ${JSON.stringify(target || at)}`, async () => {
      let x; let y;
      if (at && !target) { [x, y] = at; } else if (at) { [x, y] = at; } else {
        const b = await this.box(target);
        if (!b) throw new Error('元素不可见');
        x = b.x + b.width / 2;
        y = b.y + b.height / 2;
      }
      await this.page.evaluate(([a, b2, s, d, dt, dd]) => window.__demo.zoom(a, b2, s, d, dt, dd),
        [x, y, scale, dur, scale + 0.05, 7000]);
      this.zoomed = true;
      await this.hold(dur + hold);
    });
  }

  async zoomOut(hold = 0) {
    if (!this.zoomed) return;
    this.zoomed = false;
    await this.js(() => window.__demo.unzoom());
    await this.hold(470 + hold);
  }

  /* ---------- 聚光 ---------- */
  async spot(target, { pad = 8, hold = 0 } = {}) {
    return this.safe(`spot ${JSON.stringify(target)}`, async () => {
      await this.zoomOut();
      const l = this.loc(target);
      await l.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
      const b = await l.boundingBox();
      if (!b) throw new Error('元素不可见');
      await this.page.evaluate(
        ([r, p]) => window.__demo.spot(r, p),
        [{ x: b.x, y: b.y, width: b.width, height: b.height }, pad],
      );
      if (hold) await this.beat(hold);
    });
  }

  async spotOff(hold = 0) {
    await this.js(() => window.__demo.spotOff());
    if (hold) await this.beat(hold);
  }

  /* ---------- 滚动 ---------- */
  async scroll(dy, { hold = 1500 } = {}) {
    await this.zoomOut();
    await this.js((d) => window.__demo.scrollBy(d), dy);
    await this.beat(hold);
  }

  async scrollTop(hold = 1000) {
    await this.js(() => window.__demo.scrollTo(0));
    await this.beat(hold);
  }

  /** 从顶到底走一遍，用于"整页浏览"这种镜头 */
  async pan({ step = 330, pause = 1100, max = 8 } = {}) {
    const info = await this.js(() => window.__demo.scrollInfo());
    if (!info || info.max < 60) { await this.beat(pause); return; }
    const n = Math.min(max, Math.ceil(info.max / step));
    for (let i = 0; i < n; i += 1) {
      await this.js((d) => window.__demo.scrollBy(d), step);
      await this.beat(pause);
    }
  }

  /* ---------- 导航 ---------- */
  /* 瞬间换页在成片里就是一个跳切。淡出→换→淡入，才连得上。 */
  async goto(hash, { settle = 1600, cross = true } = {}) {
    await this.zoomOut();
    await this.safe(`goto ${hash}`, async () => {
      if (cross) {
        await this.js((d) => window.__demo.fade(0, d), 190);
        await this.hold(200);
      }
      await this.page.evaluate((h) => { window.location.hash = h; }, hash);
      await this.hold(180);
      if (cross) await this.js((d) => window.__demo.fade(1, d), 300);
      await this.page.waitForTimeout(ms(settle));
    });
  }

  /** 换入口（工小策 ⇄ 工小数）要真的重载，叠加层靠 initScript 自动回来 */
  async load(url, { settle = 2400 } = {}) {
    await this.safe(`load ${url}`, async () => {
      await this.js((d) => window.__demo.fade(0, d), 190);
      await this.hold(210);
      await this.page.goto(url, { waitUntil: 'domcontentloaded' });
      await this.page.waitForTimeout(ms(settle));
      await this.cursorOn();
    });
  }

  /* 把整条时间轴平移，用于对齐视频起点与字幕零点的差值 */
  shift(ms2) {
    if (!ms2) return;
    this.timeline = this.timeline.map((c) => ({
      ...c,
      start: c.start + ms2,
      end: c.end + ms2,
      audio: c.audio ? { ...c.audio, start: c.audio.start + ms2 } : null,
    }));
  }

  /* ---------- 字幕导出 ---------- */
  srt() {
    const pad = (n, w = 2) => String(n).padStart(w, '0');
    const stamp = (t) => {
      const h = Math.floor(t / 3600000);
      const m = Math.floor(t / 60000) % 60;
      const s = Math.floor(t / 1000) % 60;
      return `${pad(h)}:${pad(m)}:${pad(s)},${pad(t % 1000, 3)}`;
    };
    return this.timeline
      .filter((c) => c.text && c.end > c.start)
      .map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.text}\n`)
      .join('\n');
  }
}
