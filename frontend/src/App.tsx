import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ConfigProvider, App as AntdApp, Spin, theme as antdTheme } from 'antd';
import viVN from 'antd/locale/vi_VN';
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
const PlaywrightPoster = lazy(() => import('./pages/PlaywrightPoster'));
const NewsCardStudio = lazy(() => import('./pages/NewsCardStudio'));
const SystemLogs = lazy(() => import('./pages/SystemLogs'));
const AiSettings = lazy(() => import('./pages/AiSettings'));
const ViralHunter = lazy(() => import('./pages/ViralHunter'));
const LicenseManager = lazy(() => import('./pages/LicenseManager'));
const DesktopUsers = lazy(() => import('./pages/DesktopUsers'));

// Kiểm tra lúc render route (không phải lúc App render) để đăng nhập xong vào được ngay
function RequireDesktopLogin({ children }: { children: React.ReactElement }) {
  if (isTauri() && !localStorage.getItem('access_token')) return <Navigate to="/login" replace />;
  return children;
}

function App() {
  return (
    <ConfigProvider
      locale={viVN}
      theme={{
        algorithm: antdTheme.darkAlgorithm,
        token: {
          colorPrimary: '#0a84ff',
          colorInfo: '#0a84ff',
          colorSuccess: '#30d158',
          colorWarning: '#ff9f0a',
          colorError: '#ff453a',
          borderRadius: 12,
          controlHeight: 40,
          controlHeightSM: 32,
          controlHeightLG: 46,
          fontSize: 14,
          fontSizeSM: 13,
          fontSizeLG: 16,
          fontSizeXL: 20,
          fontSizeHeading1: 30,
          fontSizeHeading2: 24,
          fontSizeHeading3: 20,
          fontSizeHeading4: 18,
          fontSizeHeading5: 16,
          fontFamily: "'Be Vietnam Pro', 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
          fontFamilyCode: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
          colorBgBase: '#0b0b0c',
          colorBgLayout: '#0b0b0c',
          colorBgContainer: 'rgba(28, 28, 30, 0.85)',
          colorBgElevated: 'rgba(12, 18, 30, 0.92)',
          colorBorder: 'rgba(255, 255, 255, 0.12)',
          colorBorderSecondary: '#2c2c2e',
          colorTextHeading: '#ffffff',
          colorText: '#f5f5f7',
          colorTextSecondary: 'rgba(235, 235, 245, 0.68)',
          colorTextTertiary: 'rgba(235, 235, 245, 0.48)',
          colorTextPlaceholder: 'rgba(235, 235, 245, 0.36)',
          boxShadowSecondary: '0 20px 55px rgba(0, 0, 0, 0.42)',
        },
        components: {
          Button: {
            fontWeight: 600,
            borderRadius: 10,
            contentFontSize: 14,
            contentFontSizeSM: 13,
            contentFontSizeLG: 15,
            controlHeightLG: 44,
            primaryShadow: 'none',
          },
          Card: {
            borderRadiusLG: 14,
            boxShadowTertiary: '0 1px 2px rgba(15, 23, 42, 0.04)',
          },
          Table: {
            borderRadius: 10,
            fontSize: 14,
            headerBg: 'rgba(255, 255, 255, 0.05)',
            headerColor: '#dbe5f2',
            headerSplitColor: 'transparent',
            rowHoverBg: 'rgba(255, 255, 255, 0.06)',
            cellPaddingBlock: 14,
            cellPaddingInline: 16,
          },
          Tag: {
            borderRadius: 7,
            fontSizeSM: 12.5,
          },
          Menu: {
            itemBorderRadius: 10,
            itemHeight: 44,
            itemMarginInline: 8,
            fontSize: 14,
            iconSize: 16,
            groupTitleFontSize: 12,
            darkItemBg: 'transparent',
            darkItemSelectedBg: 'rgba(255, 255, 255, 0.16)',
            darkItemSelectedColor: '#ffffff',
          },
          Tabs: {
            itemColor: 'rgba(235, 235, 245, 0.68)',
            itemHoverColor: '#ffffff',
            itemSelectedColor: '#0a84ff',
            inkBarColor: '#0a84ff',
            titleFontSize: 14,
          },
          Segmented: {
            itemSelectedBg: 'rgba(255, 255, 255, 0.16)',
          },
          Modal: {
            contentBg: 'rgba(12, 18, 30, 0.8)',
            headerBg: 'transparent',
            borderRadiusLG: 16,
            titleFontSize: 18,
          },
          Drawer: {
            colorBgElevated: '#1c1c1e',
          },
          Form: {
            labelFontSize: 13.5,
            labelColor: 'rgba(235, 235, 245, 0.8)',
          },
          Input: {
            colorBgContainer: 'rgba(255, 255, 255, 0.06)',
            activeBorderColor: '#0a84ff',
            hoverBorderColor: '#409cff',
          },
          Select: {
            colorBgContainer: 'rgba(255, 255, 255, 0.06)',
            colorBgElevated: 'rgba(12, 18, 30, 0.92)',
          },
          Alert: {
            borderRadiusLG: 14,
          },
          Statistic: {
            titleFontSize: 14,
            contentFontSize: 28,
          }
        }
      }}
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
            
            {/* Bản Desktop bắt buộc đăng nhập (máy có thể dùng chung nhiều người) */}
            <Route path="/dashboard" element={<RequireDesktopLogin><DashboardLayout /></RequireDesktopLogin>}>
              <Route path="users" element={isTauri() ? <DesktopUsers /> : <Navigate to="/dashboard" replace />} />
              <Route index element={<Dashboard />} />
              <Route path="publishing-control-center" element={<Navigate to="/dashboard" replace />} />
              <Route path="economy-job" element={<Navigate to="/dashboard/playwright" replace />} />
              <Route path="connections" element={<Connections />} />
              <Route path="groups" element={<Navigate to="/dashboard/connections?tab=groups" replace />} />
              <Route path="campaigns" element={<Navigate to="/dashboard" replace />} />
              <Route path="queue" element={<Navigate to="/dashboard/playwright" replace />} />
              <Route path="calendar" element={<Navigate to="/dashboard/playwright" replace />} />
              <Route path="playwright" element={<PlaywrightPoster />} />
              <Route path="download-video" element={<Navigate to="/dashboard" replace />} />
              <Route path="video-library" element={<Navigate to="/dashboard" replace />} />
              <Route path="post-story" element={<Navigate to="/dashboard" replace />} />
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
