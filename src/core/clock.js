/* 工小策 · 虚拟时钟
 * 所有 SLA 倒计时、超时升级、调度预告都读这个时钟而不是 Date.now()，
 * 于是"时间加速 3600×"和"拨快 4 小时"才能在演示里真的改变系统行为。
 */
import { emit } from './bus.js';

const c = { speed: 1, anchorReal: Date.now(), anchorVirtual: Date.now() };

export const clock = {
  now() {
    return c.anchorVirtual + (Date.now() - c.anchorReal) * c.speed;
  },
  speed() {
    return c.speed;
  },
  setSpeed(mult) {
    c.anchorVirtual = this.now();
    c.anchorReal = Date.now();
    c.speed = mult;
    emit('clock:change', { speed: mult });
  },
  /** 向前拨快 ms 毫秒 */
  jump(ms) {
    c.anchorVirtual = this.now() + ms;
    c.anchorReal = Date.now();
    emit('clock:change', { jumped: ms });
  },
  /** 偏离真实时间的毫秒数，用于在界面上提示"时间旅行中" */
  drift() {
    return this.now() - Date.now();
  },
  reset() {
    c.speed = 1;
    c.anchorReal = Date.now();
    c.anchorVirtual = Date.now();
    emit('clock:change', { reset: true });
  },
};
