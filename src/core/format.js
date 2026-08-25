/* 工小策 · 格式化与脱敏 */
import { clock } from './clock.js';

const p2 = (n) => String(n).padStart(2, '0');

export const fmtTime = (ts) => {
  const d = new Date(ts);
  return `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
};

export const fmtDate = (ts) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
};

export const fmtClock = (ts) => {
  const d = new Date(ts);
  return `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
};

export const fmtAgo = (ts) => {
  const diff = clock.now() - ts;
  if (diff < 60e3) return '刚刚';
  if (diff < 3600e3) return `${Math.floor(diff / 60e3)} 分钟前`;
  if (diff < 86400e3) return `${Math.floor(diff / 3600e3)} 小时前`;
  return `${Math.floor(diff / 86400e3)} 天前`;
};

export const fmtDur = (ms) => {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60e3) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60e3)}m${Math.floor((ms % 60e3) / 1000)}s`;
};

/** 入参单位：万元 */
export const fmtMoney = (wan) => {
  if (wan == null) return '—';
  if (wan >= 10000) return `${(wan / 10000).toFixed(1)} 亿`;
  return `${wan} 万`;
};

export const fmtCountdown = (dueTs) => {
  const diff = dueTs - clock.now();
  const abs = Math.abs(diff);
  const h = Math.floor(abs / 3600e3);
  const m = Math.floor((abs % 3600e3) / 60e3);
  const s = (h > 0 ? `${h}h` : '') + `${m}m`;
  if (diff < 0) return { text: `超时 ${s}`, level: 'overdue' };
  return { text: `剩 ${s}`, level: diff < 4 * 3600e3 ? 'soon' : 'ok' };
};

export const maskPhone = (s) => String(s).replace(/(\d{3})\d{4}(\d{4})/, '$1****$2');
export const maskId = (s) => String(s).replace(/^(\d{4})\d+(\d{4})$/, '$1**********$2');
export const maskAcct = (s) => String(s).replace(/^(\d{4})\d+(\d{4})$/, '$1 **** $2');

export const sum = (arr) => arr.reduce((a, b) => a + b, 0);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
