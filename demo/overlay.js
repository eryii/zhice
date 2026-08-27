/* 演示录制 · 页面内叠加层
 *
 * 这个文件由 Playwright 的 addInitScript 注入，在页面任何脚本之前执行，
 * 因此它跨路由、跨刷新都存在。所有可见的"解说"元素都画在页面里而不是
 * 后期用 ffmpeg 叠加——录进去的帧就是最终帧，字幕与画面天然同步，
 * 不需要校准录制起点的偏移。
 *
 * 视觉约定：
 *   · 字幕不压在画面上：把 #root 的高度收掉一条，字幕放进下面那条带里。
 *     这是布局变化不是缩放，界面照样是原生分辨率，而且一个像素的内容都不会被遮住。
 *   · 段落标记走字幕带里的角标，不做全屏转场——98 秒的片子里六次全屏停顿就是六个断口。
 *     全屏红只留给片头和片尾。
 *   · 进度不做常驻横条，只在转场页上以分段刻度出现
 *
 * 层挂在 documentElement 上（不是 body），React 重挂载 #root 时不会波及。
 */
(() => {
  if (window.__demo) return;

  const NS = '__demo';
  const Z = 2147483600;
  const BAND = 140;          // 字幕带高度：从画面里让出来的，不是盖上去的
  const FONT = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const MONO = '"SF Mono", ui-monospace, "JetBrains Mono", Menlo, monospace';

  /* 工行红：主色 #A80D15，两端各压深一档做纵深 */
  const RED = `
    radial-gradient(96% 70% at 18% 12%, rgba(255,255,255,.15), transparent 58%),
    radial-gradient(70% 60% at 88% 92%, rgba(0,0,0,.30), transparent 62%),
    linear-gradient(152deg, #97101A 0%, #A80D15 34%, #7C070F 68%, #4E0308 100%)`;

  const CSS = `
.${NS}-layer{position:fixed;inset:0;pointer-events:none;z-index:${Z};font-family:${FONT};
  -webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility;contain:layout style}
.${NS}-layer *{box-sizing:border-box}

/* ---------- 悬浮半透明磨砂胶囊字幕（方案 1） ---------- */
.${NS}-cap{position:fixed;left:50%;bottom:28px;transform:translate(-50%,12px);
  display:flex;flex-direction:column;align-items:center;justify-content:center;
  max-width:1420px;min-width:380px;
  padding:13px 34px;
  background:rgba(20,10,14,0.85);
  backdrop-filter:blur(24px) saturate(180%);
  -webkit-backdrop-filter:blur(24px) saturate(180%);
  border:1px solid rgba(255,214,186,0.30);
  border-radius:18px;
  box-shadow:0 16px 44px rgba(0,0,0,0.55),0 0 0 1px rgba(168,13,21,0.40) inset;
  opacity:0;pointer-events:none;
  transition:opacity .35s ease,transform .4s cubic-bezier(.22,1,.36,1)}
.${NS}-cap.has-content{opacity:1;transform:translate(-50%,0)}
.${NS}-cap-body{opacity:0;transition:opacity .28s ease;text-align:center;
  display:flex;flex-direction:column;align-items:center}
.${NS}-cap-t{font-size:24px;line-height:1.4;font-weight:500;color:#ffffff;
  letter-spacing:.02em;text-shadow:0 2px 8px rgba(0,0,0,0.6)}

/* 段落角标：悬浮胶囊内居中对齐 */
.${NS}-sec{display:none;align-items:center;gap:14px;
  opacity:0;transform:translateY(6px);
  transition:opacity .35s ease,transform .4s cubic-bezier(.22,1,.36,1)}
.${NS}-sec.on{display:flex;opacity:1;transform:none}
.${NS}-sec-n{font-family:${MONO};font-size:12px;letter-spacing:.2em;
  color:#FFD6BA;background:rgba(168,13,21,0.75);padding:3px 10px;border-radius:6px;
  font-weight:600;white-space:nowrap}
.${NS}-sec-t{font-size:25px;font-weight:600;letter-spacing:.06em;color:#ffffff;
  text-shadow:0 2px 8px rgba(0,0,0,0.6)}
.${NS}-sec-s{font-size:15px;font-weight:300;color:rgba(251,247,245,0.85);letter-spacing:.02em}

/* 胶囊上沿进度条 */
.${NS}-prog{position:absolute;left:18px;right:18px;top:0;height:2px;width:0%;
  background:linear-gradient(90deg,#E8626C,#FFD6BA);
  box-shadow:0 0 10px rgba(255,150,140,0.6);
  border-radius:999px;
  transition:width .9s cubic-bezier(.22,1,.36,1)}
.${NS}-cap-s{margin-top:6px;font-size:15px;line-height:1.4;color:rgba(255,214,186,0.92);
  font-weight:400}
.${NS}-cap-s code{font-family:${MONO};font-size:14px;padding:1px 6px;border-radius:4px;
  background:rgba(255,255,255,0.14);color:#ffd6c2}

/* ---------- 转场页 ---------- */
.${NS}-chap{position:absolute;inset:0;display:flex;flex-direction:column;
  align-items:center;justify-content:center;color:#fff;
  background:${RED};opacity:0;transition:opacity .62s ease}
.${NS}-chap.on{opacity:1}
/* 极细的斜向纹理，纯色大平面在视频压缩下会起色带 */
.${NS}-chap::before{content:'';position:absolute;inset:0;opacity:.30;
  background:repeating-linear-gradient(122deg,rgba(255,255,255,.05) 0 1px,transparent 1px 5px)}
.${NS}-chap::after{content:'';position:absolute;inset:0;
  background:radial-gradient(120% 96% at 50% 50%,transparent 42%,rgba(38,2,6,.46) 100%)}
.${NS}-chap-in{position:relative;z-index:1;display:flex;flex-direction:column;align-items:center;
  transform:scale(.985);transition:transform 1.5s cubic-bezier(.22,1,.36,1)}
.${NS}-chap.on .${NS}-chap-in{transform:scale(1)}

.${NS}-chap-n{font-family:${MONO};font-size:12.5px;letter-spacing:.42em;
  color:rgba(255,255,255,.60);margin-bottom:26px;padding-left:.42em;
  opacity:0;transform:translateY(9px);transition:all .6s cubic-bezier(.22,1,.36,1) .12s}
.${NS}-chap-t{font-size:64px;line-height:1.2;font-weight:700;letter-spacing:.045em;
  opacity:0;transform:translateY(15px);transition:all .68s cubic-bezier(.22,1,.36,1) .2s}
.${NS}-chap-s{margin-top:22px;font-size:19px;font-weight:300;line-height:1.8;
  color:rgba(255,255,255,.80);max-width:820px;text-align:center;letter-spacing:.03em;
  opacity:0;transform:translateY(15px);transition:all .68s cubic-bezier(.22,1,.36,1) .3s}
.${NS}-chap.on .${NS}-chap-n,.${NS}-chap.on .${NS}-chap-t,
.${NS}-chap.on .${NS}-chap-s{opacity:1;transform:none}

/* 进度不做常驻横条，只在转场页上以分段刻度出现 */
.${NS}-chap-rule{width:0;height:1px;margin-top:46px;
  background:linear-gradient(90deg,transparent,rgba(255,255,255,.30),transparent);
  transition:width 1.2s cubic-bezier(.22,1,.36,1) .42s}
.${NS}-chap.on .${NS}-chap-rule{width:360px}
.${NS}-steps{display:flex;gap:7px;margin-top:26px;opacity:0;
  transition:opacity .7s ease .58s}
.${NS}-chap.on .${NS}-steps{opacity:1}
.${NS}-steps i{width:26px;height:2px;border-radius:1px;background:rgba(255,255,255,.24)}
.${NS}-steps i.d{background:rgba(255,255,255,.52)}
.${NS}-steps i.c{background:#fff;box-shadow:0 0 10px rgba(255,255,255,.55)}

/* ---------- 流程图：给没见过这套系统的人先看懂链路 ---------- */
.${NS}-dia{position:absolute;left:0;right:0;top:0;bottom:0;
  display:flex;flex-direction:column;align-items:center;justify-content:center;
  color:#fff;background:${RED};opacity:0;transition:opacity .62s ease}
.${NS}-dia.on{opacity:1}
.${NS}-dia::before{content:'';position:absolute;inset:0;opacity:.28;
  background:repeating-linear-gradient(122deg,rgba(255,255,255,.05) 0 1px,transparent 1px 5px)}
.${NS}-dia-in{position:relative;z-index:1;display:flex;flex-direction:column;align-items:center}
.${NS}-dia-h{font-size:38px;font-weight:600;letter-spacing:.09em;margin-bottom:14px;
  opacity:0;transform:translateY(12px);transition:all .6s cubic-bezier(.22,1,.36,1) .05s}
.${NS}-dia-hr{width:0;height:1px;margin-bottom:46px;
  background:linear-gradient(90deg,transparent,rgba(255,255,255,.34),transparent);
  transition:width 1s cubic-bezier(.22,1,.36,1) .2s}
.${NS}-dia.on .${NS}-dia-h{opacity:1;transform:none}
.${NS}-dia.on .${NS}-dia-hr{width:420px}
.${NS}-dia-row{display:flex;align-items:center;gap:0}
.${NS}-node{min-width:196px;padding:24px 26px;border-radius:15px;text-align:center;
  background:rgba(255,255,255,.10);border:1px solid rgba(255,255,255,.22);
  backdrop-filter:blur(6px);
  opacity:0;transform:translateY(14px);transition:all .55s cubic-bezier(.22,1,.36,1)}
.${NS}-node b{display:block;font-size:23px;font-weight:600;letter-spacing:.05em}
.${NS}-node span{display:block;margin-top:7px;font-size:13.5px;font-weight:300;
  color:rgba(255,255,255,.66);letter-spacing:.02em}
.${NS}-node.hi{background:rgba(255,255,255,.94);border-color:#fff}
.${NS}-node.hi b{color:#8E0B12}
.${NS}-node.hi span{color:rgba(90,10,16,.72)}
.${NS}-arw{width:56px;height:2px;margin:0 4px;background:rgba(255,255,255,.42);position:relative;
  opacity:0;transition:opacity .4s ease}
.${NS}-arw::after{content:'';position:absolute;right:-1px;top:-4px;
  border-left:9px solid rgba(255,255,255,.6);border-top:5px solid transparent;
  border-bottom:5px solid transparent}
.${NS}-steps6{display:flex;gap:10px;margin-top:34px}
.${NS}-steps6 i{font-style:normal;font-size:15px;letter-spacing:.06em;
  padding:10px 17px;border-radius:999px;
  background:rgba(255,255,255,.09);border:1px solid rgba(255,255,255,.20);
  color:rgba(255,255,255,.90);
  opacity:0;transform:translateY(9px);transition:all .45s cubic-bezier(.22,1,.36,1)}
.${NS}-dia-cap{margin-top:30px;font-size:14px;letter-spacing:.22em;
  color:rgba(255,255,255,.45);font-family:${MONO};
  opacity:0;transition:opacity .6s ease}
.${NS}-dia.on .${NS}-dia-cap{opacity:1;transition-delay:1.5s}
.${NS}-dia.on .${NS}-node,.${NS}-dia.on .${NS}-arw,
.${NS}-dia.on .${NS}-steps6 i{opacity:1;transform:none}

/* ---------- 片头 / 片尾 ---------- */
.${NS}-title{position:absolute;inset:0;display:flex;flex-direction:column;
  align-items:center;justify-content:center;color:#fff;
  background:${RED};opacity:0;transition:opacity .75s ease}
.${NS}-title.on{opacity:1}
.${NS}-title::before{content:'';position:absolute;inset:0;opacity:.30;
  background:repeating-linear-gradient(122deg,rgba(255,255,255,.05) 0 1px,transparent 1px 5px)}
.${NS}-title::after{content:'';position:absolute;inset:0;
  background:radial-gradient(120% 96% at 50% 46%,transparent 38%,rgba(38,2,6,.5) 100%)}
.${NS}-title-in{position:relative;z-index:1;display:flex;flex-direction:column;align-items:center}
.${NS}-title-logo{opacity:0;transform:scale(.88);line-height:0;
  filter:drop-shadow(0 10px 30px rgba(0,0,0,.28));
  transition:all .9s cubic-bezier(.22,1,.36,1) .1s}
.${NS}-title-logo svg{border-radius:29px}
.${NS}-title-h{margin-top:30px;font-size:66px;font-weight:700;letter-spacing:.14em;padding-left:.14em;
  opacity:0;transform:translateY(18px);transition:all .8s cubic-bezier(.22,1,.36,1) .26s}
.${NS}-title-rule{width:0;height:1px;margin:26px 0 24px;
  background:linear-gradient(90deg,transparent,rgba(255,255,255,.55),transparent);
  transition:width 1.1s cubic-bezier(.22,1,.36,1) .5s}
.${NS}-title.on .${NS}-title-rule{width:420px}
.${NS}-title-s{font-size:21px;font-weight:300;letter-spacing:.13em;color:rgba(255,255,255,.82);
  opacity:0;transform:translateY(18px);transition:all .8s cubic-bezier(.22,1,.36,1) .4s}
.${NS}-title-f{position:absolute;z-index:1;bottom:64px;left:0;right:0;text-align:center;
  font-family:${MONO};font-size:12.5px;letter-spacing:.16em;line-height:2.1;
  color:rgba(255,255,255,.44);opacity:0;transition:opacity .8s ease .68s}
.${NS}-title.on .${NS}-title-logo,.${NS}-title.on .${NS}-title-h,
.${NS}-title.on .${NS}-title-s{opacity:1;transform:none}
.${NS}-title.on .${NS}-title-f{opacity:1}

/* ---------- 光标 ---------- */
.${NS}-cur{position:absolute;top:0;left:0;width:26px;height:26px;opacity:0;
  transform:translate(-3px,-2px);transition:opacity .3s ease;will-change:transform}
.${NS}-cur.on{opacity:1}
.${NS}-cur svg{filter:drop-shadow(0 2px 5px rgba(0,0,0,.45))}
.${NS}-ring{position:absolute;top:0;left:0;width:14px;height:14px;margin:-7px 0 0 -7px;
  border-radius:50%;border:2px solid rgba(168,13,21,.9);opacity:0;pointer-events:none}
@keyframes ${NS}-ripple{0%{opacity:.95;transform:scale(.35)}100%{opacity:0;transform:scale(3.6)}}
.${NS}-ring.go{animation:${NS}-ripple .62s cubic-bezier(.22,1,.36,1) forwards}

/* ---------- 聚光 ---------- */
.${NS}-spot{position:absolute;border-radius:12px;opacity:0;
  border:2px solid rgba(168,13,21,.92);
  box-shadow:0 0 0 4px rgba(168,13,21,.14),0 0 26px 5px rgba(168,13,21,.22);
  transition:opacity .38s ease,top .45s cubic-bezier(.22,1,.36,1),
             left .45s cubic-bezier(.22,1,.36,1),width .45s ease,height .45s ease}
.${NS}-spot.on{opacity:1}

/* ---------- 快捷键 HUD ---------- */
.${NS}-keys{position:absolute;left:50%;top:46%;transform:translate(-50%,-50%) scale(.94);
  display:flex;gap:12px;opacity:0;transition:all .34s cubic-bezier(.22,1,.36,1)}
.${NS}-keys.on{opacity:1;transform:translate(-50%,-50%) scale(1)}
.${NS}-keys kbd{font-family:${MONO};font-size:28px;padding:15px 24px;border-radius:13px;
  background:rgba(14,14,16,.84);color:#fff;border:1px solid rgba(255,255,255,.18);
  box-shadow:0 14px 38px rgba(0,0,0,.42),0 -2px 0 rgba(255,255,255,.07) inset;
  backdrop-filter:blur(14px)}
`;

  /* 片头标识 */
  const LOGO = `<svg width="132" height="132" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
    <path d="M0 0m224 0l576 0q224 0 224 224l0 576q0 224-224 224l-576 0q-224 0-224-224l0-576q0-224 224-224Z" fill="#FFFFFF"/>
    <path d="M512 172c187.68 0 340 152.32 340 340s-152.32 340-340 340-340-152.32-340-340 152.32-340 340-340z m0 67.548c-150.508 0-272.452 121.944-272.452 272.452 0 150.508 121.944 272.452 272.452 272.452 150.508 0 272.452-121.944 272.452-272.452 0-150.508-121.944-272.452-272.452-272.452z m191.308 92.48v150.504H589.52v51.228h113.788v153.68H536.48v-48.96h113.788v-55.76H536.48v-150.508h113.788V380.988H536.48v-48.96h166.828z m-215.788 0v48.96H373.732v51.224h113.788v150.508H373.732v55.76h113.788v48.96H320.692v-153.68h113.788v-51.228H320.692V332.028h166.828z" fill="#CF0106"/></svg>`;

  const CURSOR = `<svg viewBox="0 0 24 24" width="26" height="26">
    <path d="M5 2.5 19.4 12.1l-6.05.55-3.2 5.9z" fill="#111" stroke="#fff" stroke-width="1.5"
      stroke-linejoin="round"/></svg>`;

  const el = (cls, html) => {
    const d = document.createElement('div');
    d.className = cls;
    if (html) d.innerHTML = html;
    return d;
  };

  /* addInitScript 在 <html> 建立之前就执行，此刻 documentElement / head 都还是 null。
     所有挂载动作都过这个门，等文档骨架出来再做。 */
  const whenDoc = (fn) => {
    if (document.documentElement) { fn(); return; }
    document.addEventListener('DOMContentLoaded', fn, { once: true });
  };

  const addStyle = (css) => whenDoc(() => {
    const s = document.createElement('style');
    s.textContent = css;
    (document.head || document.documentElement).appendChild(s);
  });

  let L = null;
  function layer() {
    // React 换 body、页面跳转都可能把层带走，每次用之前确认它还在文档里
    if (L && L.isConnected) return L;
    if (!document.documentElement) return el(`${NS}-detached`);
    addStyle(CSS);

    L = el(`${NS}-layer`);
    L.innerHTML = `
      <div class="${NS}-spot"></div>
      <div class="${NS}-cap">
        <div class="${NS}-prog"></div>
        <div class="${NS}-cap-body">
          <div class="${NS}-cap-t"></div>
          <div class="${NS}-cap-s"></div>
        </div>
        <div class="${NS}-sec">
          <span class="${NS}-sec-n"></span>
          <span class="${NS}-sec-t"></span>
          <span class="${NS}-sec-s"></span>
        </div>
      </div>
      <div class="${NS}-chap">
        <div class="${NS}-chap-in">
          <div class="${NS}-chap-n"></div>
          <div class="${NS}-chap-t"></div>
          <div class="${NS}-chap-s"></div>
          <div class="${NS}-chap-rule"></div>
          <div class="${NS}-steps"></div>
        </div>
      </div>
      <div class="${NS}-dia">
        <div class="${NS}-dia-in">
          <div class="${NS}-dia-h">从一条信号到一次客户行动</div>
          <div class="${NS}-dia-hr"></div>
          <div class="${NS}-dia-row"><div class="${NS}-node" style="transition-delay:0.14s"><b>信号入湖</b><span>模型打分 · 事件规则</span></div><div class="${NS}-arw" style="transition-delay:0.52s"></div><div class="${NS}-node hi" style="transition-delay:0.40s"><b>智能体研判</b><span>ReAct 自主取数 · 分析 · 建议</span></div><div class="${NS}-arw" style="transition-delay:0.78s"></div><div class="${NS}-node" style="transition-delay:0.66s"><b>合规审查</b><span>脱敏 · 依据 · 门禁</span></div><div class="${NS}-arw" style="transition-delay:1.04s"></div><div class="${NS}-node" style="transition-delay:0.92s"><b>业务工单</b><span>责任人 · 时限 · 依据</span></div><div class="${NS}-arw" style="transition-delay:1.30s"></div><div class="${NS}-node" style="transition-delay:1.18s"><b>一线处置</b><span>手机接单 · 回写评测</span></div></div>
          <div class="${NS}-steps6"><i style="transition-delay:1.45s">客户画像</i><i style="transition-delay:1.55s">授信敞口</i><i style="transition-delay:1.65s">舆情检索</i><i style="transition-delay:1.75s">关系图谱</i><i style="transition-delay:1.85s">押品·还款</i><i style="transition-delay:1.95s">产品·制度</i></div>
          <div class="${NS}-dia-cap">八类取数工具 · 模型自主决定调哪些、调几轮</div>
        </div>
      </div>
      <div class="${NS}-title">
        <div class="${NS}-title-in">
          <div class="${NS}-title-logo">${LOGO}</div>
          <div class="${NS}-title-h"></div>
          <div class="${NS}-title-rule"></div>
          <div class="${NS}-title-s"></div>
        </div>
        <div class="${NS}-title-f"></div>
      </div>
      <div class="${NS}-keys"></div>
      <div class="${NS}-ring"></div>
      <div class="${NS}-cur">${CURSOR}</div>`;
    document.documentElement.appendChild(L);
    return L;
  }

  /* 文档还没就绪时所有链式调用都吞掉：.classList.add() / .style.x = y / .querySelector() */
  const NOOP = new Proxy(function noop() {}, {
    get: (t, k) => (k === Symbol.toPrimitive ? () => '' : NOOP),
    apply: () => NOOP,
    set: () => true,
  });
  const q = (sel) => layer().querySelector(`.${NS}-${sel}`) || NOOP;

  let cx = -100; let cy = -100;
  let capTimer = null;

  window.__demo = {
    version: 2,

    /* ---------- 字幕 ---------- */
    /* 换词时先把文字淡掉再换，底下的悬浮磨砂胶囊平滑自适应 */
    caption(text, sub) {
      const cap = q('cap');
      const body = q('cap-body');
      const write = () => {
        q('cap-t').textContent = text || '';
        const s = q('cap-s');
        s.innerHTML = sub || '';
        s.style.display = sub ? '' : 'none';
        body.style.opacity = '1';
        if (text) cap.classList.add('has-content');
      };
      clearTimeout(capTimer);
      if ((q('cap-t').textContent || '').trim()) {
        body.style.opacity = '0';
        capTimer = setTimeout(write, 220);
      } else write();
    },
    captionOff() {
      clearTimeout(capTimer);
      q('cap-body').style.opacity = '0';
      capTimer = setTimeout(() => {
        q('cap-t').textContent = '';
        if (!q('sec').classList.contains('on')) q('cap').classList.remove('has-content');
      }, 350);
    },

    /* ---------- 段落角标 ----------
     * 悬浮磨砂胶囊内展示
     */
    section(no, title, sub, step, total) {
      q('cap-body').style.opacity = '0';
      const sec = q('sec');
      sec.querySelector(`.${NS}-sec-n`).textContent = no || '';
      sec.querySelector(`.${NS}-sec-t`).textContent = title || '';
      sec.querySelector(`.${NS}-sec-s`).textContent = sub || '';
      sec.classList.remove('on');
      void sec.offsetWidth;
      sec.classList.add('on');
      q('cap').classList.add('has-content');
      if (total) q('prog').style.width = `${(step / total) * 100}%`;
    },
    sectionOff() {
      q('sec').classList.remove('on');
      if (!q('cap-body').style.opacity || q('cap-body').style.opacity === '0') {
        q('cap').classList.remove('has-content');
      }
    },

    /* ---------- 转场页（只留给片头片尾之外的特殊场合） ---------- */
    chapter(no, title, sub, step, total) {
      const c = q('chap');
      c.querySelector(`.${NS}-chap-n`).textContent = no || '';
      c.querySelector(`.${NS}-chap-t`).textContent = title || '';
      c.querySelector(`.${NS}-chap-s`).textContent = sub || '';
      if (total) {
        c.querySelector(`.${NS}-steps`).innerHTML = Array.from({ length: total }, (_, i) => {
          const k = i < step - 1 ? ' class="d"' : (i === step - 1 ? ' class="c"' : '');
          return `<i${k}></i>`;
        }).join('');
      }
      c.classList.remove('on');
      void c.offsetWidth;           // 重放入场动画
      c.classList.add('on');
    },
    chapterOff() { q('chap').classList.remove('on'); },

    /* ---------- 流程图 ---------- */
    diagram() {
      const dd = q('dia');
      dd.classList.remove('on');
      void dd.offsetWidth;          // 重放逐个点亮的入场
      dd.classList.add('on');
    },
    diagramOff() { q('dia').classList.remove('on'); },

    /* ---------- 片头 / 片尾 ---------- */
    title(h, s, foot) {
      const t = q('title');
      t.querySelector(`.${NS}-title-h`).textContent = h || '';
      t.querySelector(`.${NS}-title-s`).textContent = s || '';
      t.querySelector(`.${NS}-title-f`).innerHTML = foot || '';
      t.classList.remove('on');
      void t.offsetWidth;
      t.classList.add('on');
    },
    titleOff() { q('title').classList.remove('on'); },

    /* ---------- 光标 ---------- */
    cursorOn() { q('cur').classList.add('on'); },
    cursorOff() { q('cur').classList.remove('on'); },
    cursorAt(x, y) {
      cx = x; cy = y;
      q('cur').style.transform = `translate(${x - 3}px,${y - 2}px)`;
    },
    cursorPos() { return [cx, cy]; },
    ripple(x, y) {
      const r = q('ring');
      r.style.transform = `translate(${x}px,${y}px)`;
      r.classList.remove('go');
      void r.offsetWidth;
      r.classList.add('go');
    },

    /* ---------- 聚光 ---------- */
    spot(rect, pad = 8) {
      const s = q('spot');
      if (!rect) { s.classList.remove('on'); return; }
      s.style.left = `${rect.x - pad}px`;
      s.style.top = `${rect.y - pad}px`;
      s.style.width = `${rect.width + pad * 2}px`;
      s.style.height = `${rect.height + pad * 2}px`;
      s.classList.add('on');
    },
    spotOff() { q('spot').classList.remove('on'); },

    /* ---------- 局部放大 ----------
     * 缩放的是 #root（应用自己那棵树），叠加层挂在 documentElement 上不受影响——
     * 所以画面放大时字幕不跟着变形。transform-origin 落在点击点上，那个点不动、
     * 四周向外撑开，边上不会露出空白（#root 是 height:100% 铺满视口的）。
     *
     * 注意：放大期间元素的实际屏幕位置和 boundingBox() 对不上了，
     * 所以 director 在下一次点击 / 滚动之前一定会先复原。
     */
    /* transform 和 opacity 必须写在同一条 transition 上，分开设后一条会盖掉前一条 */
    tr(tdur, odur, ease = 'cubic-bezier(.22,1,.36,1)') {
      const r = document.getElementById('root');
      if (r) r.style.transition = `transform ${tdur}ms ${ease}, opacity ${odur}ms ease`;
      return r;
    },

    /* 页面切换用溶解，不用瞬切——瞬切在片子里就是一个断口 */
    fade(a, dur = 200) {
      const r = this.tr(0, dur);
      if (r) r.style.opacity = String(a);
    },

    zoom(x, y, scale = 1.6, dur = 800, driftTo = 0, driftDur = 0) {
      /* 不加 will-change:transform。加了 Chromium 会把这一层按原尺寸栅格化再 GPU 拉伸，
         放大之后字是糊的；不加它会在过渡结束后按新比例重新栅格化，文字才是清的。 */
      const r = this.tr(dur, 200);
      if (!r) return;
      r.style.transformOrigin = `${x}px ${y}px`;
      // 换 origin 和加 scale 分两帧，否则浏览器会把两者一起插值，看着像在平移
      requestAnimationFrame(() => { r.style.transform = `scale(${scale})`; });
      document.documentElement.style.overflow = 'hidden';
      // 停在一个死画面上最容易显得断，推到位之后继续极慢地往里走一点
      if (driftTo && driftDur) {
        setTimeout(() => {
          const rr = this.tr(driftDur, 200, 'linear');
          if (rr) rr.style.transform = `scale(${driftTo})`;
        }, dur + 30);
      }
    },
    unzoom(dur = 440) {
      const r = this.tr(dur, 200);
      if (!r) return;
      r.style.transform = 'none';
      setTimeout(() => { document.documentElement.style.overflow = ''; }, dur);
    },

    /* ---------- 摘掉演示脚手架 ----------
     * 界面上那些「这是个演示」的入口（演示控制台之类）不该出现在成片里。
     * 路由切换会重新挂载，所以挂个 observer 常驻。
     */
    hideChrome(labels) {
      const kill = () => {
        document.querySelectorAll('button, a').forEach((el) => {
          const t = (el.textContent || '').trim();
          if (labels.some((l) => t === l || t.replace(/\s+/g, '') === l)) {
            el.style.display = 'none';
          }
        });
      };
      kill();
      new MutationObserver(kill).observe(document.documentElement,
        { childList: true, subtree: true });
    },

    /* ---------- 快捷键 HUD ---------- */
    keys(list) {
      const k = q('keys');
      if (!list) { k.classList.remove('on'); return; }
      k.innerHTML = list.map((x) => `<kbd>${x}</kbd>`).join('');
      k.classList.add('on');
    },

    /* ---------- 平滑滚动（页面主滚动容器不是 window） ---------- */
    scroller() {
      return document.querySelector('main.content')
        || document.scrollingElement
        || document.documentElement;
    },
    scrollTo(top) { this.scroller().scrollTo({ top, behavior: 'smooth' }); },
    scrollBy(dy) { this.scroller().scrollBy({ top: dy, behavior: 'smooth' }); },
    scrollInfo() {
      const s = this.scroller();
      return { top: s.scrollTop, max: s.scrollHeight - s.clientHeight, h: s.clientHeight };
    },
  };

  addStyle(`
    /* #root 100% 满屏原生渲染，不挤压或裁剪任何中后台内容 */
    #root{height:100%!important}
    /* 页面自己的滚动条在录像里是噪声 */
    ::-webkit-scrollbar{width:0!important;height:0!important}
  `);
})();
