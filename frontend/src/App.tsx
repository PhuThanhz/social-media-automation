import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ConfigProvider, App as AntdApp, Spin } from 'antd';
import viVN from 'antd/locale/vi_VN';
import { appTheme } from './config/theme';
import DashboardLayout from './components/layout/DashboardLayout';
import { LicenseGuardModal } from './components/LicenseGuardModal';
import { isTauri } from './services/license.service';
import { AutoUpdateModal } from './components/AutoUpdateModal';

const Login = lazy(() => import('./pages/Login'));
const Register = lazy(() => import('./pages/Register'));
const Home = lazy(() => import('./pages/Home'));
const About = lazy(() => import('./pages/About'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Connections = lazy(() => import('./pages/Connections'));
const PageMonitor = lazy(() => import('./pages/page-monitor/PageDashboard'));
const PostStory = lazy(() => import('./pages/PostStory'));
const PlaywrightPoster = lazy(() => import('./pages/PlaywrightPoster'));
const GraphApiScheduler = lazy(() => import('./pages/GraphApiScheduler'));
const NewsCardStudio = lazy(() => import('./pages/NewsCardStudio'));
const SystemLogs = lazy(() => import('./pages/SystemLogs'));
const AiSettings = lazy(() => import('./pages/AiSettings'));
const ViralHunter = lazy(() => import('./pages/ViralHunter'));
const LicenseManager = lazy(() => import('./pages/LicenseManager'));
const DesktopUsers = lazy(() => import('./pages/DesktopUsers'));

// Backend luôn yêu cầu JWT cho dữ liệu của từng chủ tài khoản. Không cho giao diện Dashboard
// tiếp tục với phiên rỗng vì các trang sẽ hiểu nhầm lỗi 401 thành "không có dữ liệu".
function RequireLogin({ children }: { children: React.ReactElement }) {
  if (!localStorage.getItem('access_token')) return <Navigate to="/login" replace />;
  return children;
}

function App() {
  return (
    <ConfigProvider
      locale={viVN}
      theme={appTheme}
    >
      <AntdApp>
        <Suspense fallback={<div className="min-h-screen grid place-items-center bg-[#0b0b0c]"><Spin size="large" /></div>}>
          <LicenseGuardModal />
          <AutoUpdateModal />
          <BrowserRouter>
            <Routes>
            <Route
              path="/"
              element={
                (typeof window !== 'undefined' && ('__TAURI_INTERNALS__' in window || '__TAURI__' in window))
                  ? <Navigate to="/dashboard" replace />
                  : <Home />
              }
            />
            <Route path="/about" element={<About />} />
            <Route path="/login" element={<Login />} />
            <Route path="/register" element={isTauri() ? <Navigate to="/login" replace /> : <Register />} />
            <Route path="/download-video" element={<Navigate to="/dashboard" replace />} />
            
            <Route path="/dashboard" element={<RequireLogin><DashboardLayout /></RequireLogin>}>
              <Route path="users" element={isTauri() ? <DesktopUsers /> : <Navigate to="/dashboard" replace />} />
              <Route index element={<Dashboard />} />
              <Route path="publishing-control-center" element={<Navigate to="/dashboard" replace />} />
              <Route path="economy-job" element={<Navigate to="/dashboard/playwright" replace />} />
              <Route path="connections" element={<Connections />} />
              <Route path="page-monitor" element={<PageMonitor />} />
              <Route path="groups" element={<Navigate to="/dashboard/connections?tab=groups" replace />} />
              <Route path="campaigns" element={<Navigate to="/dashboard" replace />} />
              <Route path="queue" element={<Navigate to="/dashboard/playwright" replace />} />
              <Route path="calendar" element={<Navigate to="/dashboard/playwright" replace />} />
              <Route path="playwright" element={<PlaywrightPoster />} />
              <Route path="graph-api" element={<GraphApiScheduler />} />
              <Route path="download-video" element={<Navigate to="/dashboard" replace />} />
              <Route path="video-library" element={<Navigate to="/dashboard" replace />} />
              <Route path="post-story" element={<PostStory />} />
              <Route path="threads" element={<Navigate to="/dashboard" replace />} />
              <Route path="buff" element={<Navigate to="/dashboard" replace />} />
              <Route path="news-radar" element={<Navigate to="/dashboard/playwright" replace />} />
              <Route path="news-studio" element={<NewsCardStudio />} />
              <Route path="video-studio" element={<Navigate to="/dashboard" replace />} />
              <Route path="viral-hunter" element={<ViralHunter />} />
              <Route path="license" element={isTauri() ? <Navigate to="/dashboard" replace /> : <LicenseManager />} />
              <Route path="logs" element={<SystemLogs />} />
              <Route path="ai-settings" element={<AiSettings />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </Suspense>
      </AntdApp>
    </ConfigProvider>
  );
}

export default App;
