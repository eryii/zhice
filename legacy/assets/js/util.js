/* 智策 · 基础工具：全局命名空间 ZC、事件总线、虚拟时钟、格式化 */
window.ZC = window.ZC || {};

(function (ZC) {
  'use strict';

  /* ---------- 基础 ---------- */
  let seq = 1000;
  ZC.uid = function (prefix) { return (prefix || 'id') + '-' + Date.now().toString(36) + '-' + (seq++).toString(36); };

  ZC.esc = function (s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };

  ZC.h = function (html) {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  };

  ZC.qs = (sel, root) => (root || document).querySelector(sel);
  ZC.qsa = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  ZC.clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  ZC.sum = arr => arr.reduce((a, b) => a + b, 0);
  ZC.pick = arr => arr[Math.floor(Math.random() * arr.length)];
  ZC.round1 = v => Math.round(v * 10) / 10;

  /* ---------- 事件总线 ---------- */
  const listeners = {};
  ZC.on = function (ev, fn) {
    (listeners[ev] = listeners[ev] || []).push(fn);
    return () => { listeners[ev] = (listeners[ev] || []).filter(f => f !== fn); };
  };
  ZC.emit = function (ev, data) {
    (listeners[ev] || []).forEach(fn => { try { fn(data); } catch (e) { console.error('[bus]', ev, e); } });
    (listeners['*'] || []).forEach(fn => { try { fn(ev, data); } catch (e) { console.error('[bus:*]', e); } });
  };

  /* ---------- 虚拟时钟（演示可加速 / 时间旅行） ---------- */
  const clock = {
    offset: 0,           // 毫秒偏移（时间旅行）
    speed: 1,            // 加速倍率
    anchorReal: Date.now(),
    anchorVirtual: Date.now(),
  };
  ZC.clock = {
    now() { return clock.anchorVirtual + (Date.now() - clock.anchorReal) * clock.speed; },
    speed() { return clock.speed; },
    setSpeed(mult) {
      clock.anchorVirtual = this.now();
      clock.anchorReal = Date.now();
      clock.speed = mult;
      ZC.emit('clock:change', { speed: mult });
    },
    jump(ms) {           // 向前拨快 ms 毫秒
      clock.anchorVirtual = this.now() + ms;
      clock.anchorReal = Date.now();
      ZC.emit('clock:change', { jumped: ms });
    },
    reset() {
      clock.offset = 0; clock.speed = 1;
      clock.anchorReal = Date.now(); clock.anchorVirtual = Date.now();
      ZC.emit('clock:change', { reset: true });
    }
  };

  /* ---------- 时间格式化 ---------- */
  ZC.fmtTime = function (ts) {
    const d = new Date(ts);
    const p = n => String(n).padStart(2, '0');
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  ZC.fmtClock = function (ts) {
    const d = new Date(ts);
    const p = n => String(n).padStart(2, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  };
  ZC.fmtAgo = function (ts) {
    const diff = ZC.clock.now() - ts;
    if (diff < 60e3) return '刚刚';
    if (diff < 3600e3) return Math.floor(diff / 60e3) + ' 分钟前';
    if (diff < 86400e3) return Math.floor(diff / 3600e3) + ' 小时前';
    return Math.floor(diff / 86400e3) + ' 天前';
  };
  ZC.fmtDur = function (ms) {
    if (ms < 1000) return ms + 'ms';
    if (ms < 60e3) return (ms / 1000).toFixed(1) + 's';
    return Math.floor(ms / 60e3) + 'm' + Math.floor((ms % 60e3) / 1000) + 's';
  };
  ZC.fmtMoney = function (wan) { // 单位：万元
    if (wan >= 10000) return (wan / 10000).toFixed(1) + ' 亿';
    return wan + ' 万';
  };
  ZC.fmtCountdown = function (dueTs) {
    const diff = dueTs - ZC.clock.now();
    const abs = Math.abs(diff);
    const h = Math.floor(abs / 3600e3), m = Math.floor((abs % 3600e3) / 60e3);
    const s = (h > 0 ? h + 'h' : '') + m + 'm';
    return diff < 0 ? { text: '超时 ' + s, cls: 'overdue' } : { text: '剩 ' + s, cls: diff < 4 * 3600e3 ? 'soon' : '' };
  };

  /* ---------- 脱敏 ---------- */
  ZC.maskPhone = s => String(s).replace(/(\d{3})\d{4}(\d{4})/, '$1****$2');
  ZC.maskId = s => String(s).replace(/^(\d{4})\d+(\d{4})$/, '$1**********$2');
  ZC.maskAcct = s => String(s).replace(/^(\d{4})\d+(\d{4})$/, '$1 **** $2');
})(window.ZC);
