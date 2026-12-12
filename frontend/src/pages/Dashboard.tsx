import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/vi';
import { Button, Flex, Segmented, Select, Tooltip } from 'antd';
import {
  AimOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  ExclamationCircleOutlined,
  EyeOutlined,
  FacebookFilled,
  RightOutlined,
  SyncOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import api from '../config/axios';
import QuickUpdateCookieModal from '../components/modals/QuickUpdateCookieModal';
import { PostDetailModal, PostQueueItem } from '../components/modals/PostDetailModal';
import AppTabs from '../components/common/AppTabs';

dayjs.extend(relativeTime);
dayjs.locale('vi');

type Period = 'DAY' | 'WEEK' | 'MONTH';
type TrackTab = 'FAILED' | 'PENDING' | 'PUBLISHED';

interface SocialAccount {
  id: number;
  platform: string;
  platformAccountId: string;
  pageName?: string;
  accountType?: string;
  tokenStatus?: string;
  accessToken?: string;
}

interface PostQueue {
  id: number;
  title: string;
  content?: string;
  mediaUrls?: string;
  status: string;
  scheduledAt?: string;
  publishedAt?: string;
  createdAt?: string;
  errorMessage?: string;
  targetFanpageId?: string;
  campaign?: { id: number; name: string };
  socialAccount?: { pageName?: string; platform?: string };
}

interface PostTargetItem {
  targetId: number;
  socialAccountId: number;
  platform: string;
  accountName: string;
  date: string;
  targetCount: number;
  actualCount: number;
  achieved: boolean;
}

const statusMeta: Record<string, { label: string }> = {
  PENDING: { label: 'Chờ đăng' },
  PROCESSING: { label: 'Đang đăng' },
  PUBLISHED: { label: 'Đã xuất bản' },
  FAILED: { label: 'Đăng lỗi' },
  CANCELLED: { label: 'Đã hủy' },
};

const getPostDate = (post: PostQueue) => post.publishedAt || post.scheduledAt || post.createdAt;

const Dashboard = () => {
  const navigate = useNavigate();

  const [period, setPeriod] = useState<Period>('DAY');
  const [selectedChannelId, setSelectedChannelId] = useState<string>('ALL');
  const [quickCookieModalOpen, setQuickCookieModalOpen] = useState(false);
  const [quickCookieTargetId, setQuickCookieTargetId] = useState<number | undefined>(undefined);
  const [viewingPost, setViewingPost] = useState<PostQueueItem | null>(null);
  const [trackTab, setTrackTab] = useState<TrackTab | null>(null);

  // 1. Fetch danh sách tài khoản kết nối
  const { data: connections = [], isLoading: loadingConnections } = useQuery({
    queryKey: ['socialAccounts'],
    queryFn: async () => (await api.get('/connections')).data as SocialAccount[],
  });

  const daysParam = period === 'MONTH' ? 30 : period === 'WEEK' ? 7 : 3;

  // 2. Fetch danh sách bài đăng (tối ưu: tải theo kỳ thời gian và cache 60s)
  const { data: posts = [], isLoading: loadingPosts, refetch, isFetching } = useQuery({
    queryKey: ['postQueue', daysParam],
    queryFn: async () => {
      // 1 request cho mọi campaign (mỗi item đã kèm `campaign`)
      const items = ((await api.get('/queue/recent', { params: { days: daysParam } })).data || []) as PostQueue[];
      return items
        .sort((a, b) => (dayjs(getPostDate(b)).valueOf() || b.id) - (dayjs(getPostDate(a)).valueOf() || a.id));
    },
    staleTime: 60000,
    refetchInterval: 120000,
  });

  // 3. Fetch KPI ngày hôm nay
  const today = dayjs().format('YYYY-MM-DD');
  const { data: todayTargets = [], isLoading: loadingTargets } = useQuery({
    queryKey: ['postTargets', 'today', today],
    queryFn: async () => (await api.get('/post-targets', { params: { from: today, to: today } })).data?.items as PostTargetItem[] || [],
  });

  // Phát hiện tài khoản hết hạn Cookie (chỉ tính Fanpage và Via cá nhân, Group không có cookie)
  const range = useMemo(() => {
    const now = dayjs();
    if (period === 'DAY') return { start: now.startOf('day'), end: now.endOf('day'), label: 'Hôm nay' };
    if (period === 'WEEK') return { start: now.startOf('week').add(1, 'day'), end: now.startOf('week').add(7, 'day').endOf('day'), label: 'Tuần này' };
    return { start: now.startOf('month'), end: now.endOf('month'), label: 'Tháng này' };
  }, [period]);

  // Lọc bài đăng theo kỳ thời gian và kênh đã chọn
  const periodPosts = useMemo(
    () =>
      posts.filter((post) => {
        // Lọc theo kênh nếu người dùng chọn
        if (selectedChannelId !== 'ALL' && post.targetFanpageId?.split(':')[0] !== selectedChannelId) {
          return false;
        }

        const value = getPostDate(post);
        if (!value) return false;
        const date = dayjs(value);
        return !date.isBefore(range.start) && !date.isAfter(range.end);
      }),
    [posts, range, selectedChannelId]
  );

  const counts = useMemo(
    () => ({
      total: periodPosts.length,
      published: periodPosts.filter((p) => p.status === 'PUBLISHED').length,
      pending: periodPosts.filter((p) => p.status === 'PENDING' || p.status === 'PROCESSING').length,
      failed: periodPosts.filter((p) => p.status === 'FAILED').length,
    }),
    [periodPosts]
  );

  // Biểu đồ tần suất hoạt động
  const chartData = useMemo(() => {
    const points = period === 'DAY' ? 8 : period === 'WEEK' ? 7 : Math.min(range.end.date(), 30);
    return Array.from({ length: points }, (_, index) => {
      const start =
        period === 'DAY'
          ? range.start.add(index * 3, 'hour')
          : period === 'WEEK'
          ? range.start.add(index, 'day')
          : range.start.add(index, 'day');
      const end = period === 'DAY' ? start.add(3, 'hour') : start.endOf('day');
      const items = periodPosts.filter((p) => {
        const date = dayjs(getPostDate(p));
        return !date.isBefore(start) && date.isBefore(end);
      });
      return {
        label:
          period === 'DAY'
            ? start.format('HH:mm')
            : period === 'WEEK'
            ? index === 6
              ? 'CN'
              : `T${index + 2}`
            : String(index + 1),
        total: items.length,
        published: items.filter((p) => p.status === 'PUBLISHED').length,
      };
    });
  }, [period, periodPosts, range]);

  const chartMax = Math.max(1, ...chartData.map((item) => item.total));

  // Thống kê KPI tổng
  const kpiSummary = useMemo(() => {
    const activeTargets = todayTargets.filter((t) => t.targetCount > 0);
    const totalTarget = activeTargets.reduce((sum, t) => sum + t.targetCount, 0);
    const totalActual = activeTargets.reduce((sum, t) => sum + t.actualCount, 0);
    const percentage = totalTarget > 0 ? Math.round((totalActual / totalTarget) * 100) : 0;
    const completedCount = activeTargets.filter((t) => t.achieved).length;
    return {
      activeTargets,
      totalTarget,
      totalActual,
      percentage,
      completedCount,
      totalCount: activeTargets.length,
    };
  }, [todayTargets]);

  // Options bộ lọc kênh xuất bản
  const channelOptions = useMemo(() => {
    return [
      { value: 'ALL', label: 'Tất cả kênh xuất bản' },
      ...connections.map((c) => ({
        value: c.platformAccountId,
        label: `${c.pageName || c.platformAccountId} (${c.platformAccountId})`,
      })),
    ];
  }, [connections]);

  const isFailed = (p: PostQueue) => p.status === 'FAILED';
  const isPending = (p: PostQueue) => p.status === 'PENDING' || p.status === 'PROCESSING';
  const failedList = periodPosts.filter(isFailed);
  const pendingList = posts
    .filter((p) => isPending(p) && (selectedChannelId === 'ALL' || p.targetFanpageId?.split(':')[0] === selectedChannelId))
    .sort((a, b) => dayjs(a.scheduledAt).valueOf() - dayjs(b.scheduledAt).valueOf());
  const publishedList = periodPosts.filter((p) => p.status === 'PUBLISHED');
  const activeTab: TrackTab = trackTab ?? (failedList.length > 0 ? 'FAILED' : 'PENDING');
  const trackRows = (activeTab === 'FAILED' ? failedList : activeTab === 'PENDING' ? pendingList : publishedList).slice(0, 8);
  const trackTitle =
    activeTab === 'FAILED'
      ? `Bài đăng lỗi cần xử lý (${failedList.length})`
      : activeTab === 'PENDING'
      ? `Bài đang chờ xuất bản (${pendingList.length})`
      : `Bài đã xuất bản (${publishedList.length})`;

  const pct = (n: number) => (counts.total ? Math.round((n / counts.total) * 100) : 0);
  const todayLabel = dayjs().format('dddd, DD [tháng] MM, YYYY');
  const channelName = (target?: string) => {
    if (!target) return undefined;
    const [pageId, , connId] = target.split(':');
    const c =
      (connId && connections.find((x) => String(x.id) === connId)) ||
      connections.find((x) => x.platformAccountId === pageId);
    return c?.pageName || c?.platformAccountId || pageId;
  };

  // Cơ cấu trạng thái (donut)
  const donutSlices = [
    { key: 'ok', label: 'Đã đăng', value: counts.published, color: '#30d158' },
    { key: 'wait', label: 'Chờ đăng', value: counts.pending, color: '#ff9f0a' },
    { key: 'fail', label: 'Lỗi', value: counts.failed, color: '#ff453a' },
  ];
  const donutTotal = donutSlices.reduce((sum, d) => sum + d.value, 0);
  const DONUT_R = 54;
  const DONUT_C = 2 * Math.PI * DONUT_R;

  // Top kênh theo số bài trong kỳ
  const topChannels = useMemo(() => {
    const map = new Map<string, { name: string; total: number; published: number }>();
    periodPosts.forEach((p) => {
      const name = channelName(p.targetFanpageId) || p.socialAccount?.pageName || 'Khác';
      const cur = map.get(name) || { name, total: 0, published: 0 };
      cur.total += 1;
      if (p.status === 'PUBLISHED') cur.published += 1;
      map.set(name, cur);
    });
    return [...map.values()].sort((a, b) => b.total - a.total).slice(0, 6);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodPosts, connections]);
  const topMax = Math.max(1, ...topChannels.map((c) => c.total));

  const statCards = [
    {
      key: 'ok',
      tone: 'green',
      label: 'Đã đăng thành công',
      value: counts.published,
      percent: pct(counts.published),
      caption: `Đã xuất bản · ${pct(counts.published)}%`,
      icon: <CheckCircleOutlined />,
    },
    {
      key: 'wait',
      tone: 'amber',
      label: 'Đang chờ đăng',
      value: counts.pending,
      percent: pct(counts.pending),
      caption: `Chờ / đang đăng · ${pct(counts.pending)}%`,
      icon: <ClockCircleOutlined />,
    },
    {
      key: 'fail',
      tone: 'red',
      label: 'Đăng lỗi',
      value: counts.failed,
      percent: pct(counts.failed),
      caption: counts.failed > 0 ? `Cần xử lý lại · ${pct(counts.failed)}%` : 'Không có bài lỗi',
      icon: <ExclamationCircleOutlined />,
      alert: counts.failed > 0,
    },
    {
      key: 'kpi',
      tone: 'blue',
      label: 'KPI hôm nay',
      value: kpiSummary.totalCount ? `${kpiSummary.completedCount}/${kpiSummary.totalCount}` : '—',
      percent: kpiSummary.percentage,
      caption: kpiSummary.totalCount
        ? `${kpiSummary.totalActual}/${kpiSummary.totalTarget} bài · ${kpiSummary.percentage}%`
        : 'Chưa đặt KPI hôm nay',
      icon: <AimOutlined />,
    },
  ];

  return (
    <div className="app-page ov-page">
      <div className="ov-head">
        <div className="ov-head-text">
          <h1 className="ov-title">Tổng quan</h1>
          <p className="ov-subtitle">
            {todayLabel.charAt(0).toUpperCase() + todayLabel.slice(1)}
            <span className="ov-dot">•</span>
            {counts.total} bài trong {range.label.toLowerCase()}
          </p>
        </div>
        <Flex wrap align="center" gap={10} className="ov-head-tools">
          <Select
            value={selectedChannelId}
            onChange={setSelectedChannelId}
            options={channelOptions}
            style={{ minWidth: 220 }}
            loading={loadingConnections}
          />
          <Segmented<Period>
            value={period}
            onChange={setPeriod}
            options={[
              { label: 'Hôm nay', value: 'DAY' },
              { label: 'Tuần này', value: 'WEEK' },
              { label: 'Tháng này', value: 'MONTH' },
            ]}
          />
          <Button icon={<SyncOutlined spin={isFetching} />} onClick={() => refetch()}>
            Làm mới
          </Button>
        </Flex>
      </div>


      <div className="ov-stats">
        {statCards.map((s) => (
          <div key={s.key} className={`ov-card ov-stat ov-tone-${s.tone} ${s.alert ? 'is-alert' : ''}`}>
            <div className="ov-stat-top">
              <span className="ov-stat-label">{s.label}</span>
              <span className="ov-stat-ic">{s.icon}</span>
            </div>
            <div className="ov-stat-value">{loadingPosts && s.key !== 'kpi' ? '–' : s.value}</div>
            <div className="ov-bar">
              <span style={{ width: `${Math.max(s.percent ? 3 : 0, Math.min(100, s.percent))}%` }} />
            </div>
            <div className="ov-stat-caption">{s.caption}</div>
          </div>
        ))}
      </div>

      <div className="ov-grid">
        <div className="ov-card ov-panel">
          <div className="ov-panel-head">
            <div>
              <div className="ov-eyebrow">Hoạt động · {range.label}</div>
              <div className="ov-card-title">Bài xuất bản theo thời gian</div>
            </div>
            <div className="ov-legend">
              <span><i className="ov-legend-dot is-done" />Đã đăng <b>{counts.published}</b></span>
              <span><i className="ov-legend-dot is-rest" />Chưa đăng <b>{counts.total - counts.published}</b></span>
            </div>
          </div>
          {periodPosts.length === 0 ? (
            <div className="ov-chart-empty">Chưa có dữ liệu bài đăng trong khoảng thời gian này</div>
          ) : (
            <div className="ov-chart">
              {chartData.map((item, index) => (
                <div className="ov-chart-col" key={`${item.label}-${index}`}>
                  <Tooltip title={`${item.label}: ${item.published}/${item.total} bài đã đăng`}>
                    <div className="ov-chart-bar">
                      <div className="ov-chart-rest" style={{ height: `${((item.total - item.published) / chartMax) * 100}%` }} />
                      <div className="ov-chart-done" style={{ height: `${(item.published / chartMax) * 100}%` }} />
                    </div>
                  </Tooltip>
                  <span className="ov-chart-label">{item.label}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="ov-card ov-panel">
          <div className="ov-panel-head">
            <div>
              <div className="ov-eyebrow">Cơ cấu · {range.label}</div>
              <div className="ov-card-title">Trạng thái bài đăng</div>
            </div>
          </div>
          {donutTotal === 0 ? (
            <div className="ov-chart-empty">Chưa có dữ liệu bài đăng</div>
          ) : (
            <div className="ov-donut">
              <div className="ov-donut-ring">
                <svg viewBox="0 0 140 140" role="img" aria-label="Cơ cấu trạng thái bài đăng">
                  <circle cx="70" cy="70" r={DONUT_R} className="ov-donut-track" />
                  {(() => {
                    let offset = 0;
                    return donutSlices.filter((d) => d.value > 0).map((d) => {
                      const len = (d.value / donutTotal) * DONUT_C;
                      const el = (
                        <circle
                          key={d.key}
                          cx="70"
                          cy="70"
                          r={DONUT_R}
                          fill="none"
                          stroke={d.color}
                          strokeWidth="14"
                          strokeLinecap="butt"
                          strokeDasharray={`${Math.max(0, len - 2)} ${DONUT_C - Math.max(0, len - 2)}`}
                          strokeDashoffset={-offset}
                          transform="rotate(-90 70 70)"
                        />
                      );
                      offset += len;
                      return el;
                    });
                  })()}
                </svg>
                <div className="ov-donut-center">
                  <b>{donutTotal}</b>
                  <span>bài</span>
                </div>
              </div>
              <ul className="ov-donut-legend">
                {donutSlices.map((d) => (
                  <li key={d.key}>
                    <i style={{ background: d.color }} />
                    <span>{d.label}</span>
                    <b>{d.value}</b>
                    <em>{donutTotal ? Math.round((d.value / donutTotal) * 100) : 0}%</em>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      <div className="ov-grid ov-grid-even">
        <div className="ov-card ov-panel">
          <div className="ov-panel-head">
            <div>
              <div className="ov-eyebrow">Mục tiêu · {dayjs().format('DD/MM')}</div>
              <div className="ov-card-title">Tiến độ KPI theo kênh</div>
            </div>
            <Button type="link" onClick={() => navigate('/dashboard/calendar')}>
              Tùy chỉnh <RightOutlined />
            </Button>
          </div>
          {loadingTargets ? (
            <div className="ov-chart-empty">Đang tải…</div>
          ) : kpiSummary.activeTargets.length === 0 ? (
            <div className="ov-chart-empty">
              Chưa thiết lập KPI cho hôm nay.
              <Button type="link" onClick={() => navigate('/dashboard/calendar')}>
                Đặt KPI cho từng kênh <RightOutlined />
              </Button>
            </div>
          ) : (
            <div className="ov-kpi-list">
              {kpiSummary.activeTargets.map((t) => {
                const percent = Math.min(100, Math.round((t.actualCount / t.targetCount) * 100));
                return (
                  <div className="ov-kpi" key={t.socialAccountId}>
                    <div className="ov-kpi-row">
                      <span className="ov-kpi-name" title={t.accountName}>
                        {t.platform === 'FACEBOOK_GROUP' ? <TeamOutlined /> : <FacebookFilled />}
                        {t.accountName}
                      </span>
                      <span className={`ov-kpi-count ${t.achieved ? 'is-done' : ''}`}>
                        {t.actualCount}/{t.targetCount}
                      </span>
                    </div>
                    <div className={`ov-bar ${t.achieved ? 'ov-tone-green' : 'ov-tone-amber'}`}>
                      <span style={{ width: `${Math.max(percent ? 3 : 0, percent)}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <div className="ov-card ov-panel">
          <div className="ov-panel-head">
            <div>
              <div className="ov-eyebrow">Kênh · {range.label}</div>
              <div className="ov-card-title">Kênh đăng nhiều nhất</div>
            </div>
          </div>
          {topChannels.length === 0 ? (
            <div className="ov-chart-empty">Chưa có bài đăng trong kỳ này</div>
          ) : (
            <div className="ov-hbars">
              {topChannels.map((c) => (
                <div className="ov-hbar" key={c.name}>
                  <div className="ov-hbar-row">
                    <span className="ov-hbar-name" title={c.name}>{c.name}</span>
                    <span className="ov-hbar-num">{c.published}<small>/{c.total}</small></span>
                  </div>
                  <div className="ov-hbar-track">
                    <span className="ov-hbar-rest" style={{ width: `${(c.total / topMax) * 100}%` }}>
                      <span className="ov-hbar-done" style={{ width: `${c.total ? (c.published / c.total) * 100 : 0}%` }} />
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="ov-card ov-track">
        <div className="ov-track-head">
          <div>
            <div className="ov-eyebrow">Theo dõi nhanh</div>
            <div className="ov-card-title">{trackTitle}</div>
          </div>
          <div className="ov-track-actions">
            <AppTabs<TrackTab>
              ariaLabel="Lọc bài theo trạng thái"
              value={activeTab}
              onChange={setTrackTab}
              items={[
                { value: 'FAILED', label: 'Lỗi', count: failedList.length, tone: failedList.length > 0 ? 'error' : 'default' },
                { value: 'PENDING', label: 'Chờ đăng', count: pendingList.length },
                { value: 'PUBLISHED', label: 'Đã đăng', count: publishedList.length },
              ]}
            />
            <Button type="link" onClick={() => navigate('/dashboard/playwright')}>
              Mở hàng đợi <RightOutlined />
            </Button>
          </div>
        </div>

        <div className="ov-table-wrap">
          <table className="ov-table">
            <thead>
              <tr>
                <th>Bài đăng</th>
                <th>Kênh</th>
                <th>Thời gian</th>
                <th>Trạng thái</th>
                <th className="ov-col-actions">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {trackRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="ov-empty">
                    {loadingPosts
                      ? 'Đang tải dữ liệu…'
                      : activeTab === 'FAILED'
                      ? 'Không có bài lỗi trong kỳ này'
                      : activeTab === 'PENDING'
                      ? 'Không có bài nào đang chờ'
                      : 'Chưa có bài nào được xuất bản trong kỳ này'}
                  </td>
                </tr>
              ) : (
                trackRows.map((record) => {
                  const meta = statusMeta[record.status] || statusMeta.CANCELLED;
                  const dateVal = activeTab === 'PENDING' ? record.scheduledAt : getPostDate(record);
                  const late = activeTab === 'PENDING' && record.scheduledAt && dayjs(record.scheduledAt).isBefore(dayjs());
                  return (
                    <tr key={record.id} className={record.status === 'FAILED' ? 'is-failed' : ''}>
                      <td>
                        <button type="button" className="ov-post" onClick={() => setViewingPost(record as PostQueueItem)}>
                          <span className="ov-post-title">{record.title || record.content || `Bài đăng #${record.id}`}</span>
                          <span className="ov-post-meta">
                            #{record.id}
                            {record.campaign?.name ? ` · ${record.campaign.name}` : ''}
                          </span>
                        </button>
                        {record.status === 'FAILED' && record.errorMessage && (
                          <div className="ov-note" title={record.errorMessage}>{record.errorMessage}</div>
                        )}
                      </td>
                      <td className="ov-channel">{channelName(record.targetFanpageId) || '—'}</td>
                      <td>
                        <div className={`ov-time ${record.status === 'FAILED' || late ? 'is-late' : ''}`}>
                          {dateVal ? dayjs(dateVal).format('HH:mm · DD/MM') : 'Xử lý ngay'}
                        </div>
                        {dateVal && <div className="ov-time-rel">{dayjs(dateVal).fromNow()}</div>}
                      </td>
                      <td>
                        <span className={`ov-status ov-status-${record.status.toLowerCase()}`}>
                          <span className="ov-status-dot" />
                          {meta.label}
                        </span>
                      </td>
                      <td className="ov-col-actions">
                        <Flex gap={6} justify="flex-end">
                          <Tooltip title="Xem chi tiết">
                            <Button icon={<EyeOutlined />} onClick={() => setViewingPost(record as PostQueueItem)} />
                          </Tooltip>
                        </Flex>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <PostDetailModal open={!!viewingPost} onClose={() => setViewingPost(null)} post={viewingPost} />

      <QuickUpdateCookieModal
        open={quickCookieModalOpen}
        onClose={() => setQuickCookieModalOpen(false)}
        targetAccountId={quickCookieTargetId}
      />
    </div>
  );
};

export default Dashboard;
