import { useCallback, useLayoutEffect, useState } from 'react';
import { Alert, App, Button, Spin } from 'antd';
import { ApiOutlined, ReloadOutlined } from '@ant-design/icons';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import dayjs from 'dayjs';
import api from '../../config/axios';
import AppTabs from '../../components/common/AppTabs';
import { CommentsPanel, TopPostsPanel } from './GraphPanels';
import GraphPageImportModal from '../../components/modals/GraphPageImportModal';
import PageOverview from './PageOverview';
import PageDetail from './PageDetail';
import DateRangeFilter from './DateRangeFilter';
import { withRange, type DateRange, type Overview, type PageRow } from './model';

type View = 'PAGES' | 'COMMENTS' | 'TOP';

/**
 * Theo dõi Page: tổng quan mọi page, xếp hạng tăng trưởng, cảnh báo và trang chi tiết (?page=…).
 * Mặc định chỉ hiện page có token Graph còn sống; bấm "Hiện tất cả" để xem cả page còn lại.
 */
export default function PageDashboard() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const openKey = params.get('page');
  const [view, setView] = useState<View>('PAGES');
  const [range, setRange] = useState<DateRange>({ days: 7 });

  const [showAll, setShowAll] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);

  const { data, isLoading, isError, isPlaceholderData, refetch } = useQuery({
    queryKey: ['pageMonitor', showAll, range],
    placeholderData: keepPreviousData,
    retry: 3,
    retryDelay: 3000,
    queryFn: async () => withRange((await api.get('/page-monitor', { params: { all: showAll, ...range } })).data as Overview, range),
    refetchInterval: (q) => ((q.state.data as Overview | undefined)?.collecting ? 5000 : 60_000),
  });

  const refresh = useMutation({
    mutationFn: async () => (await api.post('/page-monitor/refresh')).data as { message: string },
    onSuccess: (d) => {
      message.info(d.message);
      setTimeout(() => queryClient.invalidateQueries({ queryKey: ['pageMonitor'] }), 1500);
    },
    onError: (e: any) => message.error(e?.response?.data?.message || 'Không cập nhật được số liệu'),
  });

  const { mutate: switchGraph, isPending: switching, variables: switchVars } = useMutation({
    mutationFn: async ({ p, enabled }: { p: PageRow; enabled: boolean }) => {
      for (const id of p.connectionIds) await api.put(`/connections/${id}/graph-posting`, { enabled });
    },
    onSuccess: (_, { p, enabled }) => message.success(enabled ? `${p.name}: bài lên tường page sẽ đăng qua Graph API` : `${p.name}: quay lại đăng bằng cookie`),
    onError: (e: any) => message.error(e?.response?.data?.message || 'Không đổi được cách đăng'),
    onSettled: () => ['pageMonitor', 'pageMonitorDetail', 'connections'].forEach((k) => queryClient.invalidateQueries({ queryKey: [k] })),
  });
  const onGraphSwitch = useCallback((p: PageRow, enabled: boolean) => switchGraph({ p, enabled }), [switchGraph]);

  const open = useCallback((key: string | null) => {
    setParams(key ? { page: key } : {});
  }, [setParams]);

  // Đổi giữa tổng quan và chi tiết thì về đầu trang; phải chờ nội dung mới vẽ xong mới cuộn được
  useLayoutEffect(() => {
    document.querySelector('.dashboard-content')?.scrollTo({ top: 0, behavior: 'instant' });
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [openKey]);

  if (openKey) return <PageDetail pageKey={openKey} range={range} onRange={setRange} onBack={() => open(null)} onGraphSwitch={onGraphSwitch} switching={switching} />;

  // Giao diện mới đi trước backend (chưa khởi động lại) → nói rõ thay vì vỡ trang
  if (data && !data.total) return <Alert type="info" showIcon title="Cần khởi động lại backend để dùng bảng Theo dõi Page mới" />;

  const c = data?.lastCollect;
  const failed = c && c.total > 0 && c.ok === 0;
  const fresh = data?.collecting ? 'Đang lấy số liệu từ Facebook'
    : data?.dataUpdatedAt ? `Lấy được số liệu lần cuối ${dayjs(data.dataUpdatedAt).format('HH:mm DD/MM')}` : 'Chưa lấy được số liệu lần nào';

  return (
    <div className="pgd-stack">
      <div className="pgd-bar">
        <AppTabs<View> ariaLabel="Chọn mục" value={view} onChange={setView}
          items={[{ value: 'PAGES', label: 'Tổng quan' }, { value: 'COMMENTS', label: 'Bình luận' }, { value: 'TOP', label: 'Bài nổi bật' }]} />
        {view === 'PAGES' && (
          <DateRangeFilter value={range} onChange={setRange} loading={isPlaceholderData} />
        )}
        <span className="pgd-fresh">{fresh}{!data?.collecting && c && c.ok < c.total && c.ok > 0 ? ` · ${c.total - c.ok} page lấy lỗi` : ''}</span>
        <Button icon={<ApiOutlined />} onClick={() => setConnectOpen(true)}>Kết nối Graph API</Button>
        <Button type="primary" icon={<ReloadOutlined />} loading={refresh.isPending || !!data?.collecting} onClick={() => refresh.mutate()}>Cập nhật số liệu</Button>
      </div>

      {isError && !data && (
        <Alert type="error" showIcon title="Không tải được danh sách page, backend có thể đang khởi động lại" action={<Button size="small" onClick={() => refetch()}>Thử lại</Button>} />
      )}
      {failed && !data!.collecting && (
        <Alert type="error" showIcon title={c.deadTokens > 0 ? `Facebook đã huỷ ${c.deadTokens} token Graph, số liệu dưới đây là số cũ` : `Lần lấy số liệu lúc ${dayjs(c.finishedAt).format('HH:mm DD/MM')} không được page nào`}
          description={c.deadTokens > 0 ? 'Bấm Kết nối Graph API và dán token mới. App sẽ tự lấy bù những ngày bị thiếu.' : c.error} />
      )}

      {view !== 'PAGES' && <div className="cb-board pm-board pgd-panel">{view === 'COMMENTS' ? <CommentsPanel /> : <TopPostsPanel />}</div>}
      {view === 'PAGES' && !!data?.withoutGraph && !(data.showingAll && data.withoutGraph === data.pages.length) && (
        <div className="pgd-bar">
          <span className="pm-muted">
            {data.showingAll ? `Đang hiện cả ${data.withoutGraph} page không có Graph API` : `Chỉ hiện ${data.pages.length} page có Graph API, đã ẩn ${data.withoutGraph} page`}
            {!!data.deadTokenPages && ` · ${data.deadTokenPages} page token hết hiệu lực`}
          </span>
          <Button size="small" onClick={() => setShowAll(!data.showingAll)}>{data.showingAll ? 'Chỉ hiện page có Graph API' : 'Hiện tất cả'}</Button>
        </div>
      )}
      {view === 'PAGES' && isLoading && <section className="ov-card pgd-card pgd-empty"><Spin /></section>}
      {view === 'PAGES' && data && !data.total.sel && <Alert type="info" showIcon title="Cần khởi động lại backend để xem kỳ này. Hiện chỉ xem được 7 ngày và 30 ngày." />}
      {view === 'PAGES' && data?.total.sel && (
        <PageOverview data={data} onOpen={open} onConnectGraph={() => setConnectOpen(true)} onGraphSwitch={onGraphSwitch} switchingKey={switching ? switchVars?.p.key ?? null : null} />
      )}
      <GraphPageImportModal open={connectOpen} onClose={() => setConnectOpen(false)} />
    </div>
  );
}
