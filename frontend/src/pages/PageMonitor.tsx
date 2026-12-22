import { useMemo, useState } from 'react';
import { Button, Drawer, Input, Select, Table, Tooltip, App, Alert, Empty, Switch, Popconfirm } from 'antd';
import { SearchOutlined, ReloadOutlined, LinkOutlined } from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import api from '../config/axios';
import AppTabs from '../components/common/AppTabs';
import { CommentsPanel, TopPostsPanel } from './page-monitor/GraphPanels';

/**
 * Theo dõi Page: số liệu Facebook (qua token Graph API, lưu theo ngày) + bài trong hàng đợi hôm nay.
 * Page chưa có token vẫn hiện, chỉ thiếu số liệu Facebook.
 */

type Mode = 'GRAPH' | 'COOKIE' | 'TOKEN_ONLY';

interface PageRow {
  key: string;
  name: string;
  cookiePageId?: string | null;
  graphPageId?: string | null;
  connectionIds: number[];
  mode: Mode;
  hasToken: boolean;
  tokenStatus?: string | null;
  cookieStatus?: string | null;
  paused: boolean;
  ambiguous: boolean;
  followers?: number | null;
  followDelta7: number;
  views7: number;
  viewsPrev7: number;
  viewers7: number;
  engagements7: number;
  engagementsPrev7: number;
  hasStats: boolean;
  updatedAt?: string | null;
  publishedToday: number;
  pendingToday: number;
  failedToday: number;
  nextAt?: string | null;
}

interface Overview {
  pages: PageRow[];
  collecting: boolean;
  lastCollectFinishedAt?: string | null;
}

interface SeriesPoint {
  date: string;
  views?: number | null;
  viewers?: number | null;
  engagements?: number | null;
  newFollows?: number | null;
  unfollows?: number | null;
  followers?: number | null;
}

interface PostRow {
  id: string;
  createdTime: string;
  message: string;
  url?: string | null;
  picture?: string | null;
  views: number;
  viewers: number;
  reactions: number;
  comments: number;
  shares: number;
}

interface Detail extends PageRow {
  series: SeriesPoint[];
  posts: PostRow[];
  postsError?: string | null;
  goldenHours: { hour: number; posts: number; avgViews: number }[];
  queue: { publishedToday: number; pendingToday: number; failedToday: number; nextAt?: string | null };
}

type Filter = 'ALL' | 'GRAPH' | 'STATS' | 'NO_TOKEN' | 'DROP' | 'FAILED';
type View = 'PAGES' | 'COMMENTS' | 'TOP';
type Sort = 'VIEWS' | 'GROWTH' | 'FOLLOWERS' | 'FOLLOW_DELTA' | 'NAME';

const nf = new Intl.NumberFormat('vi-VN');
const compact = (n?: number | null) => {
  if (n == null) return '—';
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace('.0', '')}M`;
  if (Math.abs(n) >= 10_000) return `${(n / 1000).toFixed(1).replace('.0', '')}K`;
  return nf.format(n);
};
// Tuần trước quá ít (page mới) thì % vô nghĩa → không hiện.
const pct = (cur: number, prev: number) => (prev >= 100 ? Math.round(((cur - prev) / prev) * 100) : null);
const isDrop = (p: PageRow) => p.hasStats && p.viewsPrev7 > 0 && p.views7 < p.viewsPrev7 * 0.7;
const MODE_LABEL: Record<Mode, string> = { GRAPH: 'Đăng qua Graph API', COOKIE: 'Đăng bằng cookie', TOKEN_ONLY: 'Chỉ Graph API' };

function Change({ value }: { value: number | null }) {
  if (value == null) return null;
  const cls = value > 0 ? 'pm-up' : value < 0 ? 'pm-down' : 'pm-flat';
  return <span className={cls}>{value > 999 ? '×10+' : `${value > 0 ? '+' : ''}${value}%`}</span>;
}

/** Biểu đồ đường SVG gọn — không thêm thư viện. */
function LineChart({ points, label }: { points: { x: string; y: number | null | undefined }[]; label: string }) {
  const W = 640, H = 150, P = 8;
  const ys = points.map((p) => p.y ?? 0);
  const max = Math.max(1, ...ys);
  if (points.length < 2) return <div className="pm-chart-empty">Chưa đủ dữ liệu để vẽ {label.toLowerCase()}.</div>;
  const step = (W - P * 2) / (points.length - 1);
  const xy = points.map((p, i) => [P + i * step, H - P - ((p.y ?? 0) / max) * (H - P * 2)] as const);
  const line = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `${line} L${xy[xy.length - 1][0].toFixed(1)},${H - P} L${P},${H - P} Z`;
  return (
    <div className="pm-chart">
      <div className="pm-chart-head">
        <span>{label}</span>
        <span className="pm-muted">cao nhất {compact(max)}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label}>
        <path d={area} className="pm-chart-area" />
        <path d={line} className="pm-chart-line" />
        {xy.map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r={2.2} className="pm-chart-dot">
            <title>{`${dayjs(points[i].x).format('DD/MM')}: ${nf.format(points[i].y ?? 0)}`}</title>
          </circle>
        ))}
      </svg>
      <div className="pm-chart-axis">
        <span>{dayjs(points[0].x).format('DD/MM')}</span>
        <span>{dayjs(points[points.length - 1].x).format('DD/MM')}</span>
      </div>
    </div>
  );
}

export default function PageMonitor() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('ALL');
  const [sort, setSort] = useState<Sort>('VIEWS');
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [view, setView] = useState<View>('PAGES');

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['pageMonitor'],
    retry: 3,
    retryDelay: 3000,
    queryFn: async () => (await api.get('/page-monitor')).data as Overview,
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

  const graphSwitch = useMutation({
    mutationFn: async ({ p, enabled }: { p: PageRow; enabled: boolean }) => {
      for (const id of p.connectionIds) {
        await api.put(`/connections/${id}/graph-posting`, { enabled });
      }
      return enabled;
    },
    onSuccess: (enabled, { p }) => {
      message.success(enabled ? `${p.name}: bài lên tường page sẽ đăng qua Graph API` : `${p.name}: quay lại đăng bằng cookie`);
      queryClient.invalidateQueries({ queryKey: ['pageMonitor'] });
      queryClient.invalidateQueries({ queryKey: ['connections'] });
    },
    onError: (e: any) => {
      message.error(e?.response?.data?.message || 'Không đổi được cách đăng');
      queryClient.invalidateQueries({ queryKey: ['pageMonitor'] });
    },
  });

  const pages = data?.pages ?? [];
  const counts = useMemo(() => ({
    ALL: pages.length,
    GRAPH: pages.filter((p) => p.hasToken).length,
    STATS: pages.filter((p) => p.hasStats).length,
    NO_TOKEN: pages.filter((p) => !p.hasToken).length,
    DROP: pages.filter(isDrop).length,
    FAILED: pages.filter((p) => p.failedToday > 0).length,
  }), [pages]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pages
      .filter((p) => !q || p.name.toLowerCase().includes(q) || (p.cookiePageId || '').includes(q) || (p.graphPageId || '').includes(q))
      .filter((p) => (filter === 'ALL' ? true
        : filter === 'GRAPH' ? p.hasToken
        : filter === 'STATS' ? p.hasStats
          : filter === 'NO_TOKEN' ? !p.hasToken
            : filter === 'DROP' ? isDrop(p)
              : p.failedToday > 0))
      .sort((a, b) => {
        if (sort === 'NAME') return a.name.localeCompare(b.name, 'vi');
        if (sort === 'FOLLOWERS') return (b.followers ?? -1) - (a.followers ?? -1);
        if (sort === 'FOLLOW_DELTA') return b.followDelta7 - a.followDelta7;
        if (sort === 'GROWTH') return (pct(b.views7, b.viewsPrev7) ?? -1e9) - (pct(a.views7, a.viewsPrev7) ?? -1e9);
        return b.views7 - a.views7 || a.name.localeCompare(b.name, 'vi');
      });
  }, [pages, search, filter, sort]);

  const columns = [
    {
      title: 'Page',
      key: 'page',
      render: (_: unknown, p: PageRow) => (
        <div className="cb-page-main">
          <div className="cb-page-name"><span title={p.name}>{p.name}</span></div>
          <div className="pm-sub">
            {p.cookiePageId || p.graphPageId}
            {p.paused && ' · Tạm dừng'}
            {p.ambiguous && <Tooltip title="Có 2+ page cùng tên — chưa xác định token Graph thuộc page nào, nên chưa gắn số liệu."> · Trùng tên</Tooltip>}
          </div>
        </div>
      ),
    },
    {
      title: 'Người theo dõi',
      key: 'followers',
      width: 150,
      render: (_: unknown, p: PageRow) => (p.hasToken ? (
        <div className="pm-num">
          <b>{compact(p.followers)}</b>
          {p.hasStats && <span className={p.followDelta7 >= 0 ? 'pm-up' : 'pm-down'}>{p.followDelta7 >= 0 ? '+' : ''}{compact(p.followDelta7)} / 7 ngày</span>}
        </div>
      ) : <span className="pm-muted">Chưa có token</span>),
    },
    {
      title: 'Lượt xem 7 ngày',
      key: 'views',
      width: 160,
      render: (_: unknown, p: PageRow) => (p.hasStats ? (
        <div className="pm-num">
          <b>{compact(p.views7)}</b>
          <span className="pm-muted">{compact(p.viewers7)} người xem <Change value={pct(p.views7, p.viewsPrev7)} /></span>
        </div>
      ) : <span className="pm-muted">—</span>),
    },
    {
      title: 'Tương tác 7 ngày',
      key: 'eng',
      width: 140,
      render: (_: unknown, p: PageRow) => (p.hasStats ? (
        <div className="pm-num">
          <b>{compact(p.engagements7)}</b>
          <Change value={pct(p.engagements7, p.engagementsPrev7)} />
        </div>
      ) : <span className="pm-muted">—</span>),
    },
    {
      title: 'Hôm nay',
      key: 'today',
      width: 190,
      render: (_: unknown, p: PageRow) => (
        <div className="pm-num">
          <span>
            {p.publishedToday} đã đăng · {p.pendingToday} chờ
            {p.failedToday > 0 && <span className="pm-down"> · {p.failedToday} lỗi</span>}
          </span>
          <span className="pm-muted">{p.nextAt ? `Bài kế tiếp ${dayjs(p.nextAt).format(dayjs(p.nextAt).isSame(dayjs(), 'day') ? 'HH:mm' : 'HH:mm DD/MM')}` : 'Không có bài chờ'}</span>
        </div>
      ),
    },
    {
      title: 'Graph API',
      key: 'graph',
      width: 190,
      render: (_: unknown, p: PageRow) => {
        if (!p.hasToken) {
          return (
            <Tooltip title="Thêm token ở Quản lý kết nối → Thêm khác → Kết nối hàng loạt Fanpage (Graph API)">
              <span className="pm-muted">{p.ambiguous ? 'Trùng tên — chưa gắn' : 'Chưa có token'}</span>
            </Tooltip>
          );
        }
        const st = (p.tokenStatus || 'UNKNOWN').toLowerCase();
        const tokenLabel = st === 'ok' ? 'Token hoạt động' : st === 'expired' ? 'Token hết hạn' : st === 'expiring_soon' ? 'Token sắp hết hạn' : 'Token chưa kiểm tra';
        return (
          <div className="pm-graph-cell" onClick={(e) => e.stopPropagation()}>
            {p.mode === 'TOKEN_ONLY' ? (
              <span className="pm-graph-label">Chỉ Graph API</span>
            ) : (
              <Tooltip title="Bật: bài lên tường page đăng qua Graph API (không mở trình duyệt). Bài vào nhóm vẫn đi cookie.">
                <span className="pm-graph-switch">
                  <Switch
                    size="small"
                    checked={p.mode === 'GRAPH'}
                    disabled={st === 'expired'}
                    loading={graphSwitch.isPending && graphSwitch.variables?.p.key === p.key}
                    onChange={(enabled) => graphSwitch.mutate({ p, enabled })}
                  />
                  <span className={p.mode === 'GRAPH' ? 'pm-graph-on' : 'pm-graph-label'}>{p.mode === 'GRAPH' ? 'Đăng qua Graph' : 'Đăng bằng cookie'}</span>
                </span>
              </Tooltip>
            )}
            <span className={`cb-status cb-status-${st} pm-token`}><span className="cb-dot" />{tokenLabel}</span>
          </div>
        );
      },
    },
  ];

  return (
    <div className="cb-board pm-board">
      <div className="cb-head">
        <div>
          <div className="cb-eyebrow">Theo dõi Page</div>
          <div className="cb-title">{pages.length} page · {counts.STATS} có số liệu Facebook</div>
          <div className="pm-sub">
            {data?.collecting ? 'Đang cập nhật số liệu từ Facebook…'
              : data?.lastCollectFinishedAt ? `Cập nhật lần cuối ${dayjs(data.lastCollectFinishedAt).format('HH:mm DD/MM')} · tự cập nhật mỗi 6 giờ`
                : 'Số liệu tự cập nhật mỗi 6 giờ'}
          </div>
        </div>
        <div className="cb-head-actions">
          <Button type="primary" icon={<ReloadOutlined />} loading={refresh.isPending || !!data?.collecting} onClick={() => refresh.mutate()}>
            Cập nhật số liệu
          </Button>
        </div>
      </div>

      {isError && !data && (
        <Alert
          type="error"
          showIcon
          message="Không tải được danh sách page — backend có thể đang khởi động lại"
          action={<Button size="small" onClick={() => refetch()}>Thử lại</Button>}
        />
      )}

      <AppTabs<View>
        className="cb-tabs pm-view-tabs"
        ariaLabel="Chọn mục"
        value={view}
        onChange={setView}
        items={[
          { value: 'PAGES', label: 'Page', count: pages.length },
          { value: 'COMMENTS', label: 'Bình luận' },
          { value: 'TOP', label: 'Bài nổi bật' },
        ]}
      />

      {view === 'COMMENTS' && <CommentsPanel />}
      {view === 'TOP' && <TopPostsPanel />}

      {view === 'PAGES' && <>
      <div className="cb-toolbar">
        <Input
          className="cb-search"
          prefix={<SearchOutlined />}
          placeholder="Tìm tên page hoặc ID…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          allowClear
        />
        <Select<Sort>
          value={sort}
          onChange={setSort}
          style={{ width: 230 }}
          options={[
            { value: 'VIEWS', label: 'Sắp xếp: Lượt xem 7 ngày' },
            { value: 'GROWTH', label: 'Sắp xếp: Tăng trưởng lượt xem' },
            { value: 'FOLLOWERS', label: 'Sắp xếp: Người theo dõi' },
            { value: 'FOLLOW_DELTA', label: 'Sắp xếp: Theo dõi mới 7 ngày' },
            { value: 'NAME', label: 'Sắp xếp: Tên page' },
          ]}
        />
        <AppTabs<Filter>
          className="cb-tabs"
          ariaLabel="Lọc page"
          value={filter}
          onChange={setFilter}
          items={[
            { value: 'ALL', label: 'Tất cả', count: counts.ALL },
            { value: 'GRAPH', label: 'Có Graph API', count: counts.GRAPH },
            { value: 'STATS', label: 'Có số liệu', count: counts.STATS },
            { value: 'DROP', label: 'Lượt xem tụt', count: counts.DROP, tone: counts.DROP > 0 ? 'error' : 'default' },
            { value: 'FAILED', label: 'Lỗi hôm nay', count: counts.FAILED, tone: counts.FAILED > 0 ? 'error' : 'default' },
            { value: 'NO_TOKEN', label: 'Chưa có token', count: counts.NO_TOKEN },
          ]}
        />
      </div>

      <Table<PageRow>
        className="cb-table pm-table"
        columns={columns}
        dataSource={rows}
        rowKey="key"
        loading={isLoading}
        size="middle"
        scroll={{ x: 980 }}
        pagination={rows.length > 50 ? { pageSize: 50, size: 'small', showSizeChanger: false } : false}
        onRow={(p) => ({ onClick: () => setOpenKey(p.key), style: { cursor: 'pointer' } })}
        locale={{ emptyText: <div className="cb-empty">Không có page nào khớp bộ lọc.</div> }}
      />
      </>}

      <PageDetailDrawer pageKey={openKey} onClose={() => setOpenKey(null)} />
    </div>
  );
}

function PageDetailDrawer({ pageKey, onClose }: { pageKey: string | null; onClose: () => void }) {
  const { data: d, isLoading, error } = useQuery({
    queryKey: ['pageMonitorDetail', pageKey],
    enabled: !!pageKey,
    queryFn: async () => (await api.get('/page-monitor/detail', { params: { key: pageKey } })).data as Detail,
  });

  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const delPost = useMutation({
    mutationFn: async (postId: string) => (await api.delete('/page-monitor/posts', { params: { pageId: d?.graphPageId, postId } })).data,
    onSuccess: () => {
      message.success('Đã xoá bài trên page');
      queryClient.invalidateQueries({ queryKey: ['pageMonitorDetail', pageKey] });
    },
    onError: (e: any) => message.error(e?.response?.data?.message || 'Không xoá được bài'),
  });

  const topHours = (d?.goldenHours ?? []).slice(0, 6);
  const maxHour = Math.max(1, ...topHours.map((h) => h.avgViews));

  return (
    <Drawer open={!!pageKey} onClose={onClose} size={760} title={d?.name || 'Chi tiết page'} destroyOnHidden>
      {isLoading && <div className="pm-muted">Đang tải…</div>}
      {error && <Alert type="error" showIcon message="Không tải được chi tiết page" />}
      {d && (
        <div className="pm-detail">
          <div className="pm-sub">
            {MODE_LABEL[d.mode]}
            {d.cookiePageId && ` · ID ${d.cookiePageId}`}
            {d.graphPageId && d.graphPageId !== d.cookiePageId && ` · ID Graph ${d.graphPageId}`}
          </div>

          {!d.hasToken && (
            <Alert
              type="info"
              showIcon
              message="Page này chưa có token Graph API nên chưa có số liệu Facebook"
              description="Vào Quản lý kết nối → Thêm khác → Kết nối hàng loạt Fanpage (Graph API) để thêm token. Thêm token không đổi cách đăng bài."
            />
          )}
          {d.ambiguous && (
            <Alert type="warning" showIcon message="Có 2+ page cùng tên — chưa xác định token Graph thuộc page nào" />
          )}

          <div className="pm-kpis">
            <div><span>Người theo dõi</span><b>{compact(d.followers)}</b><em className={d.followDelta7 >= 0 ? 'pm-up' : 'pm-down'}>{d.hasStats ? `${d.followDelta7 >= 0 ? '+' : ''}${compact(d.followDelta7)} / 7 ngày` : ''}</em></div>
            <div><span>Lượt xem 7 ngày</span><b>{d.hasStats ? compact(d.views7) : '—'}</b><em><Change value={pct(d.views7, d.viewsPrev7)} /></em></div>
            <div><span>Người xem 7 ngày</span><b>{d.hasStats ? compact(d.viewers7) : '—'}</b><em className="pm-muted">cộng theo ngày</em></div>
            <div><span>Tương tác 7 ngày</span><b>{d.hasStats ? compact(d.engagements7) : '—'}</b><em><Change value={pct(d.engagements7, d.engagementsPrev7)} /></em></div>
            <div><span>Hôm nay</span><b>{d.queue.publishedToday} / {d.queue.publishedToday + d.queue.pendingToday}</b><em className="pm-muted">{d.queue.nextAt ? `kế tiếp ${dayjs(d.queue.nextAt).format('HH:mm DD/MM')}` : 'không có bài chờ'}</em></div>
          </div>

          {d.series.length > 0 && (
            <>
              <LineChart label="Lượt xem mỗi ngày" points={d.series.map((s) => ({ x: s.date, y: s.views }))} />
              <LineChart label="Tương tác mỗi ngày" points={d.series.map((s) => ({ x: s.date, y: s.engagements }))} />
              <LineChart label="Theo dõi mới mỗi ngày" points={d.series.map((s) => ({ x: s.date, y: (s.newFollows ?? 0) - (s.unfollows ?? 0) }))} />
            </>
          )}

          {d.hasToken && (
            <section className="pm-section">
              <h4>Giờ vàng <span className="pm-muted">· lượt xem trung bình mỗi bài theo giờ đăng, {d.posts.length} bài gần nhất</span></h4>
              {topHours.length === 0 ? (
                <div className="pm-muted">Chưa đủ bài để tính (cần ít nhất 2 bài cùng khung giờ).</div>
              ) : (
                <div className="pm-hours">
                  {topHours.map((h) => (
                    <div key={h.hour} className="pm-hour">
                      <span>{String(h.hour).padStart(2, '0')}:00</span>
                      <div className="pm-hour-bar"><i style={{ width: `${Math.max(4, (h.avgViews / maxHour) * 100)}%` }} /></div>
                      <b>{compact(h.avgViews)}</b>
                      <span className="pm-muted">{h.posts} bài</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {d.hasToken && (
            <section className="pm-section">
              <h4>Bài gần đây trên page</h4>
              {d.postsError && <Alert type="warning" showIcon message={`Không đọc được bài: ${d.postsError}`} />}
              {d.posts.length === 0 && !d.postsError ? <Empty description="Chưa có bài" /> : (
                <Table<PostRow>
                  size="small"
                  rowKey="id"
                  dataSource={d.posts}
                  pagination={d.posts.length > 10 ? { pageSize: 10, size: 'small', showSizeChanger: false } : false}
                  columns={[
                    { title: 'Giờ đăng', key: 't', width: 96, render: (_: unknown, p) => dayjs(p.createdTime).format('HH:mm DD/MM') },
                    {
                      title: 'Bài', key: 'm', render: (_: unknown, p) => (
                        <span className="pm-post-msg">
                          {p.message || <span className="pm-muted">(không có chữ)</span>}
                          {p.url && <a href={p.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}> <LinkOutlined /></a>}
                        </span>
                      ),
                    },
                    { title: 'Lượt xem', key: 'v', width: 84, align: 'right' as const, sorter: (a, b) => a.views - b.views, render: (_: unknown, p) => compact(p.views) },
                    { title: 'Cảm xúc', key: 'r', width: 76, align: 'right' as const, sorter: (a, b) => a.reactions - b.reactions, render: (_: unknown, p) => compact(p.reactions) },
                    { title: 'B.luận', key: 'c', width: 68, align: 'right' as const, render: (_: unknown, p) => compact(p.comments) },
                    { title: 'Chia sẻ', key: 's', width: 68, align: 'right' as const, render: (_: unknown, p) => compact(p.shares) },
                    {
                      title: '', key: 'x', width: 56, render: (_: unknown, p) => (
                        <Popconfirm
                          title="Xoá bài này trên Facebook?"
                          description="Bài bị xoá hẳn khỏi page, không khôi phục được."
                          okText="Xoá"
                          okButtonProps={{ danger: true }}
                          cancelText="Huỷ"
                          onConfirm={() => delPost.mutate(p.id)}
                        >
                          <Button size="small" type="text" danger loading={delPost.isPending && delPost.variables === p.id}>Xoá</Button>
                        </Popconfirm>
                      ),
                    },
                  ]}
                />
              )}
            </section>
          )}
        </div>
      )}
    </Drawer>
  );
}
