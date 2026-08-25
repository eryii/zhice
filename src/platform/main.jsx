/* 工小数 · 入口
 *
 * 与工小策同仓库、同设计令牌、同一个 Supabase 库，但**是两套系统**：
 * 这里写 lake_* 表，工小策只读 lake_* 表。
 */
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ConfigProvider, App as AntApp } from 'antd';
import zhCN from 'antd/locale/zh_CN';

import '../styles/global.css';
import { buildTheme } from '../theme.js';
import { useSettings } from '../core/store.js';
import { MotionProvider } from '../shell/MotionProvider.jsx';
import { PlatformShell } from './PlatformShell.jsx';

import Lake from './pages/Lake.jsx';
import LLMGen from './pages/LLMGen.jsx';
import Models from './pages/Models.jsx';
import Supply from './pages/Supply.jsx';

function useResolvedDark() {
  const settings = useSettings();
  const [systemDark, setSystemDark] = useState(
    () => matchMedia('(prefers-color-scheme: dark)').matches,
  );
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const on = () => setSystemDark(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return settings.theme === 'dark' || (settings.theme === 'system' && systemDark);
}

function Root() {
  const settings = useSettings();
  const isDark = useResolvedDark();

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
  }, [isDark]);

  useEffect(() => {
    document.documentElement.setAttribute('data-density', settings.density);
  }, [settings.density]);

  return (
    <ConfigProvider
      locale={zhCN}
      theme={buildTheme(isDark, settings.density, 'shu')}
      button={{ autoInsertSpace: false }}
    >
      <AntApp>
        <MotionProvider>
          <HashRouter>
            <Routes>
              <Route element={<PlatformShell />}>
                <Route index element={<Navigate to="/lake" replace />} />
                <Route path="/lake" element={<Lake />} />
                <Route path="/llmgen" element={<LLMGen />} />
                <Route path="/models" element={<Models />} />
                <Route path="/supply" element={<Supply />} />
                <Route path="*" element={<Navigate to="/lake" replace />} />
              </Route>
            </Routes>
          </HashRouter>
        </MotionProvider>
      </AntApp>
    </ConfigProvider>
  );
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
