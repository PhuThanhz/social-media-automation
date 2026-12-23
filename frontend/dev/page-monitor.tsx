/**
 * Xem thử trang Theo dõi Page với dữ liệu mẫu: /dev/page-monitor.html?data=fake (chỉ có ở dev server, không vào bản build).
 * Mọi lệnh gọi API đều trả lời ngay trong trình duyệt — không có request nào tới backend thật.
 * Dữ liệu đặt ở dev/data/<tên>.json (không commit).
 */
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App as AntdApp, ConfigProvider } from 'antd';
import viVN from 'antd/locale/vi_VN';
import '../src/index.css';
import '../src/styles/tailwind-frozen-variants.css';
import '../src/styles/app-components-late.css';
import '../src/styles/ksvh-shell.css';
import api from '../src/config/axios';
import { appTheme } from '../src/config/theme';
import DashboardLayout from '../src/components/layout/DashboardLayout';
import PageDashboard from '../src/pages/page-monitor/PageDashboard';

const name = new URLSearchParams(location.search).get('data') || 'fake';
const data = await (await fetch(`/dev/data/${name}.json`)).json();

const samplePosts = {
  error: null,
  goldenHours: [{ hour: 19, posts: 6, avgViews: 18200 }, { hour: 12, posts: 4, avgViews: 9400 }, { hour: 8, posts: 9, avgViews: 5100 }],
  posts: Array.from({ length: 14 }, (_, i) => ({ id: String(i), createdTime: `2026-12-${20 - i}T12:0${i % 10}:00+0000`, message: `Bài mẫu số ${i + 1} dùng để xem thử bảng bài nổi bật`, url: null, picture: null, views: i === 3 ? null : 21000 - i * 1430, viewers: null, reactions: 300 - i * 12, comments: 40 - i, shares: i })),
};
api.defaults.adapter = async (config) => {
  const url = config.url || '';
  const body = config.method !== 'get' ? { success: true, message: 'Bản xem thử, không gửi đi đâu' }
    : url === '/page-monitor' ? data.overview
      : url === '/page-monitor/detail' ? data.details[config.params.key]
        : url === '/page-monitor/detail/posts' ? (name === 'fake' ? samplePosts : { posts: [], goldenHours: [], error: 'Token Graph hết hiệu lực' })
          : [];
  return { data: structuredClone(body), status: 200, statusText: 'OK', headers: {}, config };
};

createRoot(document.getElementById('root')!).render(
  <ConfigProvider locale={viVN} theme={appTheme}>
    <AntdApp>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: false } } })}>
        <MemoryRouter initialEntries={['/dashboard/page-monitor']}>
          <Routes><Route path="/dashboard" element={<DashboardLayout />}><Route path="*" element={<PageDashboard />} /></Route></Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </AntdApp>
  </ConfigProvider>,
);
