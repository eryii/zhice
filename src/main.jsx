import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ConfigProvider, App as AntApp } from 'antd';
import zhCN from 'antd/locale/zh_CN';

import './styles/global.css';
import { buildTheme } from './theme.js';
import { useSettings, store } from './core/store.js';
import { MotionProvider } from './shell/MotionProvider.jsx';
import { bootDataSource } from './core/db/boot.js';
import { AppShell } from './shell/AppShell.jsx';

import Dashboard from './pages/Dashboard.jsx';
import Info from './pages/Info.jsx';
import Marketing from './pages/Marketing.jsx';
import Risk from './pages/Risk.jsx';
import Inbox from './pages/Inbox.jsx';
import OrderDetail from './pages/OrderDetail.jsx';
import Customers from './pages/Customers.jsx';
import Customer360 from './pages/Customer360.jsx';
import SceneDetail from './pages/SceneDetail.jsx';
import Guardrails from './pages/Guardrails.jsx';
import Scenes from './pages/Scenes.jsx';
import Scheduler from './pages/Scheduler.jsx';
import Runs from './pages/Runs.jsx';
import TraceDetail from './pages/TraceDetail.jsx';
import Audit from './pages/Audit.jsx';
import Settings from './pages/Settings.jsx';
import NotFound from './pages/NotFound.jsx';
import { wireBrowserPorts } from './shell/serverPorts.js';

// 端口默认是 mock，这行只是把"真实"分支该打哪儿告诉 core/，不会主动发请求
wireBrowserPorts();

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

/** 落地页随身份走：一线客户经理开门看到的是待办，行长看到的是驾驶舱 */
function Landing() {
  return <Navigate to={store.role().home} replace />;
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
      theme={buildTheme(isDark, settings.density)}
      button={{ autoInsertSpace: false }}
    >
      <AntApp>
        <MotionProvider>
          <HashRouter>
            <Routes>
              {/* 说明页不挂业务外壳，独立全屏渲染 */}
              <Route path="/info" element={<Info />} />
              <Route element={<AppShell />}>
                <Route index element={<Landing />} />
                <Route path="/dashboard" element={<Dashboard />} />
                <Route path="/marketing" element={<Marketing />} />
                <Route path="/risk" element={<Risk />} />
                <Route path="/inbox" element={<Inbox />} />
                <Route path="/order/:id" element={<OrderDetail />} />
                <Route path="/customers" element={<Customers />} />
                <Route path="/customer/:id" element={<Customer360 />} />
                <Route path="/scene/:code" element={<SceneDetail />} />
                <Route path="/guardrails" element={<Guardrails />} />
                <Route path="/scenes" element={<Scenes />} />
                <Route path="/scheduler" element={<Scheduler />} />
                <Route path="/runs" element={<Runs />} />
                <Route path="/trace/:id" element={<TraceDetail />} />
                <Route path="/audit" element={<Audit />} />
                <Route path="/settings" element={<Settings />} />
                <Route path="*" element={<NotFound />} />
              </Route>
            </Routes>
          </HashRouter>
        </MotionProvider>
      </AntApp>
    </ConfigProvider>
  );
}

bootDataSource();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
