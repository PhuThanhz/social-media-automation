/** Xem thử Lịch tháng: /dev/calendar.html (dữ liệu mẫu) hoặc ?live=1 (chỉ đọc lịch thật). Không vào bản build. */
import { useState } from 'react';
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
import CalendarPanel from '../src/pages/playwright-poster/CalendarPanel';

const live = new URLSearchParams(location.search).get('live') === '1';
const pad = (n: number) => String(n).padStart(2, '0');
const sample = (month: string) => {
  const today = new Date().toISOString().slice(0, 10);
  const days: Record<string, unknown> = {};
  const item = (id: number, bucket: string, status: string, at: string, overdue = false) => ({ id, bucket, status, at, overdue, pageName: 'Page mẫu', groups: 'Nhóm mẫu', title: `Bài mẫu ${id} có tiêu đề khá dài để xem cắt chữ`, url: bucket === 'published' ? 'https://example.com' : null, error: bucket === 'failed' ? 'Lỗi mẫu: chưa thấy nút đăng' : null, postType: null, channel: id % 3 === 0 ? 'GRAPH' : id % 11 === 0 ? 'MIXED' : 'COOKIE' });
  for (let d = 1; d <= 28; d++) {
    const key = `${month}-${pad(d)}`;
    if (d % 6 === 0) continue;
    const past = key < today;
    const items = [0, 1, 2].map((k) => past ? item(d * 10 + k, k === 0 && d % 5 === 0 ? 'failed' : 'published', k === 0 && d % 5 === 0 ? 'FAILED' : 'PUBLISHED', `${key}T0${7 + k}:15:00`) : item(d * 10 + k, 'waiting', 'PENDING', `${key}T1${k}:30:00`));
    days[key] = { graph: d % 4 ? 3 : 0, published: past ? 9 + d * 2 : 0, waiting: past ? 0 : 4, review: key === today ? 54 : 0, failed: past && d % 5 === 0 ? 1 : 0, items };
  }
  return { month, total: { published: 1403, waiting: 94, review: 54, failed: 3 }, vias: [{ id: '35', name: 'Via mẫu A', count: 812 }, { id: '36', name: 'Via mẫu B', count: 640 }], pages: [{ id: '1', name: 'Page mẫu', count: 300 }], channels: { ALL: 1554, COOKIE: 1033, GRAPH: 521 }, days };
};
/** Chỉ GET lịch mới được gửi tới backend (khi ?live=1); mọi lệnh ghi đều bị chặn ở đây. */
api.defaults.adapter = async (config) => {
  const url = config.url || '';
  let body: unknown = [];
  if (config.method !== 'get') { console.info('[xem thử] không gửi', config.method, url, config.data); body = { success: true }; }
  else if (live && (url.startsWith('/queue/calendar/') || url === '/queue/counts')) {
    const qs = new URLSearchParams(Object.entries(config.params || {}).filter(([, v]) => v !== undefined) as [string, string][]);
    body = await (await fetch(`http://localhost:8081/api${url}?${qs}`)).json();
  } else if (url === '/queue/calendar/month') body = sample(config.params.month);
  else if (url === '/queue/calendar/day') body = { items: Object.values((sample(config.params.date.slice(0, 7)).days as Record<string, { items: unknown[] }>)[config.params.date]?.items || []) };
  return { data: body, status: 200, statusText: 'OK', headers: {}, config };
};
function Demo() {
  const [via, setVia] = useState(new URLSearchParams(location.search).get('via') || '');
  return <div className="poster-page space-y-5"><CalendarPanel via={via} onViaChange={setVia} /></div>;
}

createRoot(document.getElementById('root')!).render(
  <ConfigProvider locale={viVN} theme={appTheme}>
    <AntdApp>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: false } } })}>
        <MemoryRouter initialEntries={['/dashboard/playwright']}>
          <Routes><Route path="/dashboard" element={<DashboardLayout />}><Route path="*" element={<Demo />} /></Route></Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </AntdApp>
  </ConfigProvider>,
);
