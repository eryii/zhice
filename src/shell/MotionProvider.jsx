/* 工小策 · 动效强度统一出口
 *
 * 「适量」是可配置的，不是拍脑袋定的：设置 → 外观 → 动效强度 有 关/克制/标准 三档，
 * 且始终尊重系统的 prefers-reduced-motion。所有组件的时长都乘以这里给的系数，
 * 于是关掉动效时整站是真的静止，而不是"变快一点"。
 */
import { createContext, useContext, useMemo, useEffect, useState } from 'react';
import { useSettings } from '../core/store.js';

const MotionCtx = createContext({ enabled: true, scale: 1, dur: (s) => s });

const SCALE = { off: 0, subtle: 0.6, normal: 1 };

export function MotionProvider({ children }) {
  const settings = useSettings();
  const [systemReduced, setSystemReduced] = useState(
    () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches,
  );

  useEffect(() => {
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setSystemReduced(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  const value = useMemo(() => {
    const scale = systemReduced ? 0 : (SCALE[settings.motion] ?? 1);
    return {
      enabled: scale > 0,
      scale,
      systemReduced,
      /** 把设计稿里的秒数换算成当前强度下的实际秒数 */
      dur: (seconds) => seconds * scale,
    };
  }, [settings.motion, systemReduced]);

  useEffect(() => {
    document.documentElement.setAttribute('data-motion', systemReduced ? 'off' : settings.motion);
  }, [settings.motion, systemReduced]);

  return <MotionCtx.Provider value={value}>{children}</MotionCtx.Provider>;
}

export const useMotionPrefs = () => useContext(MotionCtx);

/** 页面入场：内容区上浮淡入，让路由切换有"翻页"而不是"闪断"的感觉 */
export const pageVariants = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -6 },
};

/** 列表逐项入场 */
export const staggerContainer = (stagger = 0.04) => ({
  animate: { transition: { staggerChildren: stagger } },
});

export const staggerItem = {
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0 },
};
