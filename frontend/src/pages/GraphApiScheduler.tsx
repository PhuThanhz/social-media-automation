import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Checkbox, DatePicker, InputNumber, Progress, Skeleton, Tag } from 'antd';
import {
  CalendarOutlined,
  CheckCircleOutlined,
  CloudUploadOutlined,
  EditOutlined,
  HistoryOutlined,
  MobileOutlined,
  RightOutlined,
  RocketOutlined,
  SendOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import api from '../config/axios';
import AppTabs from '../components/common/AppTabs';
import GraphPageImportModal from '../components/modals/GraphPageImportModal';
import GraphLinkImport, { mediaToSend, type GraphLinkItem, type GraphMedia, type IncomingPost } from './graph-api/GraphLinkImport';
import PagePicker from './graph-api/PagePicker';
import ScheduleBoard from './graph-api/ScheduleBoard';
import { boardStatus, cleanPageName, isReady, pageStats, type BoardStatus, type GraphPage, type GraphReceipt } from './graph-api/scheduleStats';
import type { ScheduleValue } from '../components/common/postingSchedule';
import './graph-api-scheduler.css';

const CalendarPanel = lazy(() => import('./playwright-poster/CalendarPanel'));

/** Săn bài Viral gửi sang: bài đã chọn và Trang mặc định của tuyến ("pageId:LOẠI:mã kết nối"). */
export type ScheduleHandoff = { posts: IncomingPost[]; target?: string | null };

type Tab = 'compose' | 'history' | 'calendar';
const TAB_KEY = 'graph_workspace_tab';
const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

type PlannedPost = { message: string; media: GraphMedia[]; itemId?: string; inboxIds?: number[] };
type SendFailure = { page: string; post: number; reason: string };

type SendProgress = {
  total: number;
  done: number;
  confirmed: number;
  failed: number;
};

const receiptUrl = '/facebook-schedules';
const displayFormat = 'DD/MM/YYYY HH:mm';

export default function GraphApiScheduler() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const [handoff, setHandoff] = useState<ScheduleHandoff | null>(() => (location.state as { schedule?: ScheduleHandoff } | null)?.schedule ?? null);
  const [incoming, setIncoming] = useState<IncomingPost[] | null>(() => handoff?.posts ?? null);
  const clearIncoming = useCallback(() => setIncoming(null), []);
  // Nhận xong thì xoá khỏi lịch sử trình duyệt, tải lại trang không thêm bài lần nữa
  useEffect(() => {
    if (location.state) navigate(location.pathname, { replace: true, state: null });
  }, [location.state, location.pathname, navigate]);
  const [tab, setTabState] = useState<Tab>(() => {
    const saved = localStorage.getItem(TAB_KEY);
    return !handoff && (saved === 'history' || saved === 'calendar') ? saved : 'compose';
  });
  const setTab = (next: Tab) => { setTabState(next); localStorage.setItem(TAB_KEY, next); };
  const [boardFilter, setBoardFilter] = useState<BoardStatus | 'ALL'>('ALL');
  const [boardPage, setBoardPage] = useState<number | 'ALL'>('ALL');
  const [calendarVia, setCalendarVia] = useState('');
  const [connectOpen, setConnectOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [start, setStart] = useState<Dayjs | null>(null);
  const [intervalMinutes, setIntervalMinutes] = useState(60);
  const [pageOffsetMinutes, setPageOffsetMinutes] = useState(8);
  const [autoContinue, setAutoContinue] = useState(true);
  const [postToFeed, setPostToFeed] = useState(true);
  const [postToStory, setPostToStory] = useState(false);
  const [linkItems, setLinkItems] = useState<GraphLinkItem[]>([]);
  const [scheduleChoice, setScheduleChoice] = useState<ScheduleValue>({ mode: 'QUEUE', intervalMinutes: 60 });
  const [failures, setFailures] = useState<SendFailure[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null);
  const [progress, setProgress] = useState<SendProgress | null>(null);

  const accounts = useQuery({
    queryKey: ['socialAccounts'],
    queryFn: async () => (await api.get<GraphPage[]>('/connections')).data,
  });
  const history = useQuery({
    queryKey: ['facebook-schedules'],
    queryFn: async () => (await api.get<GraphReceipt[]>(receiptUrl)).data,
    refetchInterval: 60_000,
  });

  const graphPages = useMemo(() => (accounts.data || [])
    .filter((account) => account.platform === 'FACEBOOK_PAGE' && account.accountType === 'PAGE_TOKEN')
    .sort((a, b) => (a.pageName || '').localeCompare(b.pageName || '', 'vi')),
  [accounts.data]);
  const activePages = useMemo(() => graphPages.filter(isReady), [graphPages]);
  const selectedPages = useMemo(() => activePages.filter((page) => selectedIds.includes(page.id)), [activePages, selectedIds]);
  // Chọn sẵn Trang của tuyến và giờ gần nhất, người dùng chỉ còn xem lại rồi bấm gửi
  useEffect(() => {
    if (!handoff || !accounts.data) return;
    const [pageId, , connId] = (handoff.target || '').split(':');
    const conn = accounts.data.find((a) => String(a.id) === connId)?.graphPageId
      || accounts.data.find((a) => a.platformAccountId === pageId && a.graphPageId)?.graphPageId;
    const page = activePages.find((p) => p.platformAccountId === conn || p.platformAccountId === pageId);
    if (page) setSelectedIds([page.id]);
    setStart((cur) => cur ?? dayjs().add(20, 'minute').startOf('minute'));
    setHandoff(null);
  }, [handoff, accounts.data, activePages]);
  const waitingItems = linkItems.filter((item) => item.status === 'loading').length;
  const posts = useMemo<PlannedPost[]>(() => linkItems
    .filter((item) => item.status === 'ready' && item.approved)
    .map((item) => ({ message: item.caption.trim(), media: mediaToSend(item), itemId: item.id, inboxIds: item.inboxIds }))
    .filter((post) => post.message || post.media.length > 0), [linkItems]);
  const storyMediaUrls = useMemo(
    () => posts.map((post) => post.media[0]?.url).filter((url): url is string => Boolean(url)),
    [posts]
  );
  const totalFeedSchedules = postToFeed ? posts.length * selectedPages.length : 0;
  const totalStorySchedules = postToStory ? storyMediaUrls.length * selectedPages.length : 0;

  // Các lịch đang chờ trên từng Page (loại trừ bài bị Meta từ chối hoặc đã qua)
  const { occupiedByPage, latestByPage } = useMemo(() => {
    const nowUnix = dayjs().unix();
    const occupied = new Map<number, number[]>();
    const latest = new Map<number, number>();
    for (const row of history.data || []) {
      if (row.state === 'REJECTED' || row.publishAt <= nowUnix) continue;
      occupied.set(row.accountId, [...(occupied.get(row.accountId) || []), row.publishAt]);
      latest.set(row.accountId, Math.max(latest.get(row.accountId) || 0, row.publishAt));
    }
    return { occupiedByPage: occupied, latestByPage: latest };
  }, [history.data]);
  const stats = useMemo(() => pageStats(history.data || []), [history.data]);
  const statusCounts = useMemo(() => {
    const now = dayjs().unix();
    const counts: Record<BoardStatus, number> = { UPCOMING: 0, POSTING: 0, PUBLISHED: 0, REVIEW: 0, REJECTED: 0 };
    (history.data || []).forEach((row) => { counts[boardStatus(row, now)] += 1; });
    return counts;
  }, [history.data]);

  // Tính lịch thực tế cho từng Page × từng bài (dùng chung cho preview, cảnh báo trùng và lúc gửi)
  const schedulePlan = useMemo(() => {
    const byPage = new Map<number, number[]>();
    const conflicts: Array<{ pageName: string; publishAt: number }> = [];
    let firstUnix = Infinity;
    let lastUnix = 0;
    let continuedPageCount = 0;

    if (!start || posts.length === 0 || selectedPages.length === 0) {
      return { byPage, conflicts, firstSchedule: null as Dayjs | null, lastSchedule: null as Dayjs | null, continuedPageCount };
    }

    const stepSec = Math.max(1, intervalMinutes) * 60;
    const conflictGapSec = 300; // Coi là trùng khung giờ nếu cách lịch đã hẹn dưới 5 phút

    selectedPages.forEach((page, pageIndex) => {
      const existing = occupiedByPage.get(page.id) || [];
      const latest = latestByPage.get(page.id) || 0;
      const baseUnix = start.add(pageIndex * pageOffsetMinutes, 'minute').unix();

      let cursor = baseUnix;
      if (autoContinue && latest > 0 && latest + stepSec > cursor) {
        cursor = latest + stepSec;
        continuedPageCount += 1;
      }

      const times: number[] = [];
      for (let postIndex = 0; postIndex < posts.length; postIndex += 1) {
        let publishAt = postIndex === 0 ? cursor : times[postIndex - 1] + stepSec;
        if (autoContinue && existing.length > 0) {
          let guard = 0;
          while (guard < 500 && existing.some((t) => Math.abs(t - publishAt) < conflictGapSec)) {
            publishAt += stepSec;
            guard += 1;
          }
        } else if (!autoContinue && existing.some((t) => Math.abs(t - publishAt) < conflictGapSec)) {
          conflicts.push({ pageName: page.pageName || page.platformAccountId, publishAt });
        }
        times.push(publishAt);
        if (publishAt < firstUnix) firstUnix = publishAt;
        if (publishAt > lastUnix) lastUnix = publishAt;
      }
      byPage.set(page.id, times);
    });

    return {
      byPage,
      conflicts,
      firstSchedule: Number.isFinite(firstUnix) ? dayjs.unix(firstUnix) : null,
      lastSchedule: lastUnix > 0 ? dayjs.unix(lastUnix) : null,
      continuedPageCount,
    };
  }, [start, posts.length, selectedPages, intervalMinutes, pageOffsetMinutes, autoContinue, occupiedByPage, latestByPage]);

  const lastSchedule = schedulePlan.lastSchedule;
  const feedReady = postToFeed && posts.length > 0 && !!start;
  const storyReady = postToStory && storyMediaUrls.length > 0;
  const formValid = selectedPages.length > 0
    && (postToFeed || postToStory)
    && (!postToFeed || feedReady)
    && (!postToStory || storyReady || postToFeed)
    && (totalFeedSchedules > 0 || totalStorySchedules > 0)
    && waitingItems === 0
    && intervalMinutes >= 1
    && pageOffsetMinutes >= 0;

  const errorItems = linkItems.filter((item) => item.status === 'error').length;
  const tooSoon = postToFeed && !!schedulePlan.firstSchedule && schedulePlan.firstSchedule.diff(dayjs(), 'second') < 660;
  /** Việc còn thiếu trước khi gửi được, ghi ngay cạnh nút. */
  const todo: { text: string; step: number } | null = selectedPages.length === 0 ? { text: 'Chọn Trang nhận bài', step: 2 }
    : waitingItems > 0 ? { text: `Đang lấy nội dung ${waitingItems} bài`, step: 3 }
      : posts.length === 0 ? { text: errorItems > 0 ? `${errorItems} bài chưa lấy được nội dung, bấm Cào lại` : linkItems.length > 0 ? 'Bấm Giữ bài cho bài muốn đăng' : 'Thêm bài viết', step: 3 }
        : postToStory && !postToFeed && storyMediaUrls.length === 0 ? { text: 'Story cần bài có ảnh hoặc video', step: 3 }
          : postToFeed && !start ? { text: 'Chọn giờ bài đầu tiên', step: 4 }
            : tooSoon ? { text: 'Giờ đăng phải cách hiện tại ít nhất 11 phút', step: 4 }
              : !formValid ? { text: 'Kiểm tra lại giờ và giãn cách', step: 4 } : null;
  const canSend = !todo && formValid;

  function handleApplyScheduleFromDrawer(choice: ScheduleValue) {
    if (choice.intervalMinutes && choice.intervalMinutes >= 1) {
      setIntervalMinutes(choice.intervalMinutes);
    }
    if (choice.mode === 'AT' && choice.at) {
      setStart(choice.at.startOf('minute'));
    } else if (!start) {
      // Graph API yêu cầu lịch cách hiện tại tối thiểu 11 phút
      setStart(dayjs().add(15, 'minute').startOf('minute'));
    }
  }

  async function sendSchedules() {
    if (!formValid || busy) return;
    const firstSchedule = schedulePlan.firstSchedule;
    if (postToFeed) {
      if (!start || !firstSchedule || !lastSchedule) return;
      if (firstSchedule.diff(dayjs(), 'second') < 660) {
        setNotice({ type: 'warning', text: 'Giờ đầu tiên đăng bài Page phải cách hiện tại ít nhất 11 phút.' });
        return;
      }
      if (lastSchedule.isAfter(dayjs().add(75, 'day'))) {
        setNotice({ type: 'warning', text: 'Giờ cuối cùng phải nằm trong 75 ngày tới.' });
        return;
      }
    }

    setBusy(true);
    setNotice(null);
    setFailures([]);
    if (postToFeed) {
      setProgress({ total: totalFeedSchedules, done: 0, confirmed: 0, failed: 0 });
    }
    let confirmedCount = 0;
    let failedCount = 0;
    const failed: SendFailure[] = [];
    const okPages = new Map<number, number>(); // bài thứ mấy → số Trang Facebook đã nhận

    if (postToFeed && start) {
      await Promise.all(selectedPages.map(async (page, pageIndex) => {
        const plannedTimes = schedulePlan.byPage.get(page.id) || [];
        for (let postIndex = 0; postIndex < posts.length; postIndex += 1) {
          const publishAt = plannedTimes[postIndex] ?? start
            .add(pageIndex * pageOffsetMinutes + postIndex * intervalMinutes, 'minute')
            .unix();
          let confirmed = false;
          let reason = '';
          try {
            const { data } = await api.post<GraphReceipt>(receiptUrl, {
              accountId: page.id,
              message: posts[postIndex].message,
              media: posts[postIndex].media,
              publishAt,
            }, { timeout: 600000 });
            confirmed = data.state === 'CONFIRMED';
            if (!confirmed) reason = data.state === 'REJECTED' ? (data.detail || 'Facebook từ chối') : 'Facebook chưa xác nhận, xem ở tab Hàng đợi';
          } catch (err: any) {
            const status = err?.response?.status;
            reason = err?.response?.data?.message
              || (status === 409 ? 'Lịch này đã gửi trước đó' : status === 403 ? 'Page tạm dừng hoặc token hết hạn' : 'Không gửi được lên máy chủ');
          }
          if (!confirmed) failed.push({ page: page.pageName || page.platformAccountId, post: postIndex + 1, reason });
          if (confirmed) okPages.set(postIndex, (okPages.get(postIndex) || 0) + 1);
          confirmedCount += confirmed ? 1 : 0;
          failedCount += confirmed ? 0 : 1;
          setProgress((current) => current ? {
            ...current,
            done: current.done + 1,
            confirmed: current.confirmed + (confirmed ? 1 : 0),
            failed: current.failed + (confirmed ? 0 : 1),
          } : current);
        }
      }));
    }

    // Xếp Story qua /queue/stories nếu người dùng tick "Đăng kèm Story"
    let storyQueuedCount = 0;
    let storyFailedCount = 0;
    if (postToStory && storyMediaUrls.length > 0) {
      const CHUNK = 30;
      for (let pageIndex = 0; pageIndex < selectedPages.length; pageIndex += 1) {
        const page = selectedPages[pageIndex];
        const plannedTimes = schedulePlan.byPage.get(page.id);
        const pageStart = plannedTimes?.[0]
          ? dayjs.unix(plannedTimes[0])
          : start
            ? start.add(pageIndex * pageOffsetMinutes, 'minute')
            : null;
        for (let offset = 0; offset < storyMediaUrls.length; offset += CHUNK) {
          const chunk = storyMediaUrls.slice(offset, offset + CHUNK);
          const chunkStart = pageStart ? pageStart.add(offset * intervalMinutes, 'minute') : null;
          try {
            await api.post('/queue/stories', {
              connectionIds: [page.id],
              mediaUrls: chunk,
              startAt: chunkStart ? chunkStart.format('YYYY-MM-DDTHH:mm:ss') : null,
              gapMinutes: chunk.length > 1 ? intervalMinutes : 0,
            });
            storyQueuedCount += chunk.length;
          } catch (err: any) {
            storyFailedCount += chunk.length;
            failed.push({
              page: `${page.pageName || page.platformAccountId} (Story)`,
              post: offset + 1,
              reason: err?.response?.data?.message || 'Không xếp được Story',
            });
          }
        }
      }
    }

    setBusy(false);
    if (postToFeed) {
      setProgress({ total: totalFeedSchedules, done: totalFeedSchedules, confirmed: confirmedCount, failed: failedCount });
    }
    setFailures(failed);

    const totalFailed = failedCount + storyFailedCount;
    {
      // Bài mọi Trang đã nhận thì gỡ khỏi danh sách, kể cả khi bài khác lỗi, để bấm gửi lại không đăng trùng.
      const done = new Set(posts.filter((_, i) => (postToFeed ? okPages.get(i) === selectedPages.length : totalFailed === 0)).map((p) => p.itemId));
      setLinkItems((current) => current.filter((item) => !done.has(item.id)));
      const used = posts.filter((p, i) => (okPages.get(i) || 0) > 0 || done.has(p.itemId)).flatMap((p) => p.inboxIds || []);
      if (used.length > 0) {
        api.post('/viral-sources/inbox/mark', { ids: used, status: 'QUEUED' })
          .catch(() => message.warning('Bài đã hẹn nhưng chưa đánh dấu được trong Hộp bài, bài có thể hiện lại ở đó.'));
      }
    }
    if (postToFeed) void history.refetch();
    const parts: string[] = [];
    if (postToFeed) parts.push(`Facebook xác nhận ${confirmedCount}/${totalFeedSchedules} bài`);
    if (postToStory && storyMediaUrls.length > 0) parts.push(`đã xếp ${storyQueuedCount}/${totalStorySchedules} Story`);
    const summaryText = parts.join(' · ') || 'Đã hoàn tất';

    if (totalFailed === 0) {
      setNotice({ type: 'success', text: `${summaryText}.` });
      message.success(summaryText);
    } else {
      setNotice({ type: 'warning', text: `${summaryText}. Kiểm tra các mục lỗi bên dưới.` });
    }
  }

  const openBoard = (status: BoardStatus | 'ALL') => { setBoardFilter(status); setBoardPage('ALL'); setTab('history'); };
  const composeFor = (accountId: number) => {
    setSelectedIds([accountId]);
    setStart((cur) => cur ?? dayjs().add(20, 'minute').startOf('minute'));
    setTab('compose');
    setTimeout(() => jump('graph-step-3'), 60);
  };
  const way = postToFeed && postToStory ? 'BOTH' : postToStory ? 'STORY' : 'FEED';
  const wayText = { FEED: 'Bài lên Trang', BOTH: 'Bài và Story', STORY: 'Chỉ Story' }[way];
  const sendText = way === 'BOTH' ? `Gửi ${totalFeedSchedules} bài và ${totalStorySchedules} Story` : way === 'STORY' ? `Đăng ${totalStorySchedules} Story` : `Gửi ${totalFeedSchedules} lịch lên Facebook`;
  const sendButton = (block: boolean) => (
    <Button type="primary" size="large" block={block} loading={busy} disabled={!canSend} icon={<CloudUploadOutlined />} onClick={sendSchedules}>{sendText}</Button>
  );
  const pageNames = selectedPages.map((p) => cleanPageName(p.pageName, p.platformAccountId));
  const pagesDone = selectedPages.length > 0;
  const steps = [
    { num: 1, title: 'Cách đăng', sub: wayText, done: true, active: false },
    { num: 2, title: 'Trang nhận bài', sub: pagesDone ? `${selectedPages.length} Trang` : 'Chọn Trang', done: pagesDone, active: !pagesDone },
    { num: 3, title: 'Soạn nội dung', sub: posts.length ? `${posts.length} bài` : 'Chưa có bài', done: posts.length > 0, active: pagesDone && posts.length === 0 },
    { num: 4, title: 'Giờ đăng và gửi', sub: canSend ? 'Sẵn sàng gửi' : start ? start.format('HH:mm DD/MM') : 'Chọn giờ', done: false, active: pagesDone && posts.length > 0 },
  ];

  return (
    <div className="graph-api-page poster-page space-y-5">
      <section className="poster-workspace-head">
        <AppTabs<Tab>
          ariaLabel="Khu vực làm việc"
          value={tab}
          onChange={setTab}
          items={[
            { value: 'compose', icon: <EditOutlined />, label: 'Soạn bài', count: linkItems.length || null },
            { value: 'history', icon: <HistoryOutlined />, label: 'Hàng đợi & lịch sử', count: statusCounts.UPCOMING ? `${statusCounts.UPCOMING} chờ` : null, tone: 'live' },
            { value: 'calendar', icon: <CalendarOutlined />, label: 'Lịch tháng' },
          ]}
        />
        {tab === 'compose' && (
          <div className="poster-status-chips" aria-label="Trạng thái hàng đợi">
            {([['POSTING', 'Đang đăng', 'live'], ['UPCOMING', 'Chờ đăng', 'pending'], ['PUBLISHED', 'Đã đăng', 'ok'], ['REVIEW', 'Chưa xác nhận', 'pending'], ['REJECTED', 'Lỗi', 'error']] as [BoardStatus, string, string][]).map(([key, label, tone]) => (
              <button key={key} type="button" className={`poster-status-chip is-${tone}${statusCounts[key] ? '' : ' is-zero'}`} onClick={() => openBoard(key)}>
                <i /><span>{label}</span><b>{statusCounts[key].toLocaleString('vi-VN')}</b>
              </button>
            ))}
          </div>
        )}
      </section>

      <div className="poster-compose-layout" style={tab === 'compose' ? undefined : { display: 'none' }}>
        <Card className="poster-composer border border-slate-200 bg-white shadow-sm rounded-2xl">
          <nav className="poster-flow-bar select-none" aria-label="Quy trình 4 bước">
            {steps.map((s, idx) => {
              const ready = s.num === 4 && canSend;
              return (
                <button key={s.num} type="button" onClick={() => jump(`graph-step-${s.num}`)} className={`poster-flow-step ${ready ? 'is-ready-cta' : s.active ? 'is-active' : s.done ? 'is-done' : ''}`}>
                  <span className="poster-flow-step-num">{ready ? <RocketOutlined /> : s.done ? <CheckCircleOutlined /> : s.num}</span>
                  <span className="poster-flow-step-body"><span className="poster-flow-step-title">{s.title}</span><span className="poster-flow-step-sub">{s.sub}</span></span>
                  {idx < steps.length - 1 && <span className="poster-flow-step-arrow" aria-hidden="true"><RightOutlined /></span>}
                </button>
              );
            })}
          </nav>

          <div id="graph-step-1" className="poster-section-heading"><span className="poster-step-number">1</span><div><h2>Chọn cách đăng</h2></div></div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 mb-6" role="radiogroup" aria-label="Cách đăng">
            {([['FEED', 'Bài lên Trang', <SendOutlined key="i" />], ['BOTH', 'Bài và Story', <RocketOutlined key="i" />], ['STORY', 'Chỉ Story', <MobileOutlined key="i" />]] as const).map(([key, title, icon]) => (
              <button key={key} type="button" role="radio" aria-checked={way === key} disabled={busy} className={`poster-mode-card${way === key ? ' is-active' : ''}`}
                onClick={() => { setPostToFeed(key !== 'STORY'); setPostToStory(key !== 'FEED'); }}>
                <div className="poster-mode-icon">{icon}</div>
                <div className="min-w-0 flex-1 pr-6"><span className="font-bold text-sm leading-snug text-slate-100">{title}</span></div>
                <span className="poster-mode-radio" aria-hidden="true" />
              </button>
            ))}
          </div>

          <section id="graph-step-2" className="poster-form-section">
            <div className="poster-section-heading"><span className="poster-step-number">2</span><div><h2>Chọn Trang nhận bài</h2></div></div>
            {accounts.isLoading ? <Skeleton active paragraph={{ rows: 5 }} /> : accounts.isError ? (
              <Alert type="error" showIcon message="Không tải được danh sách Trang. Kiểm tra máy chủ và kết nối." />
            ) : <PagePicker pages={activePages} stats={stats} value={selectedIds} onChange={setSelectedIds} onConnect={() => setConnectOpen(true)} disabled={busy} />}
          </section>

          <section id="graph-step-3" className="poster-form-section">
            <div className="poster-section-heading">
              <span className="poster-step-number">3</span>
              <div><h2 className="flex items-center gap-2 flex-wrap"><span>Thêm nội dung</span>{linkItems.length > 0 && <Tag color="blue">{linkItems.length} bài đã thêm</Tag>}</h2></div>
            </div>
            <GraphLinkImport
              items={linkItems}
              setItems={setLinkItems}
              scheduleChoice={scheduleChoice}
              setScheduleChoice={setScheduleChoice}
              onApplySchedule={handleApplyScheduleFromDrawer}
              disabled={busy}
              incoming={incoming}
              onIncomingTaken={clearIncoming}
              previewPageName={pageNames[0]}
            />
          </section>

          <section id="graph-step-4" className="poster-form-section">
            <div className="poster-section-heading"><span className="poster-step-number">4</span><div><h2>Giờ đăng</h2></div></div>
            <p className="gp-muted">Facebook giữ lịch và tự đăng, gửi xong tắt máy được. Chỉ đăng lên tường Trang, không đăng vào nhóm.</p>
            <div className="graph-api-form-grid">
              <label className="graph-api-field">
                <span>Giờ bài đầu tiên</span>
                <DatePicker value={start} disabled={busy} showTime={{ format: 'HH:mm' }} format={displayFormat} onChange={(value) => setStart(value?.startOf('minute') || null)} placeholder="Chọn ngày và giờ" />
              </label>
              <label className="graph-api-field">
                <span>Mỗi bài cách nhau (phút)</span>
                <InputNumber value={intervalMinutes} disabled={busy} min={1} precision={0} onChange={(value) => setIntervalMinutes(value || 1)} />
              </label>
              <label className="graph-api-field">
                <span>Mỗi Trang lệch nhau (phút)</span>
                <InputNumber value={pageOffsetMinutes} disabled={busy} min={0} max={120} precision={0} onChange={(value) => setPageOffsetMinutes(value || 0)} />
              </label>
            </div>
            <div className="gp-time-row">
              {postToFeed && <Checkbox checked={autoContinue} disabled={busy} onChange={(event) => setAutoContinue(event.target.checked)}>Trang đang có bài chờ thì nối tiếp sau bài cuối</Checkbox>}
              {(tooSoon || !start) && !busy && <Button size="small" onClick={() => setStart(dayjs().add(15, 'minute').startOf('minute'))}>Lấy giờ sớm nhất</Button>}
            </div>

            {!autoContinue && schedulePlan.conflicts.length > 0 && (
              <Alert
                showIcon
                className="gp-alert"
                type="warning"
                message={`${schedulePlan.conflicts.length} bài trùng giờ đã hẹn, ví dụ ${cleanPageName(schedulePlan.conflicts[0].pageName)} lúc ${dayjs.unix(schedulePlan.conflicts[0].publishAt).format(displayFormat)}`}
                action={<Button size="small" type="primary" disabled={busy} onClick={() => setAutoContinue(true)}>Nối tiếp sau bài cuối</Button>}
              />
            )}
            {progress && busy && (
              <div className="graph-api-progress">
                <div><span>Đang gửi lịch lên Facebook</span><b>{progress.done}/{progress.total}</b></div>
                <Progress percent={Math.round((progress.done / Math.max(1, progress.total)) * 100)} showInfo={false} />
              </div>
            )}
            {notice && <Alert showIcon className="gp-alert" type={notice.type} message={notice.text} action={<Button size="small" onClick={() => openBoard('ALL')}>Xem hàng đợi</Button>} />}
            {failures.length > 0 && (
              <ul className="graph-api-failures">
                {failures.slice(0, 8).map((failure, index) => (
                  <li key={index}><b>{cleanPageName(failure.page)} · bài {failure.post}</b><span>{failure.reason}</span></li>
                ))}
                {failures.length > 8 && <li><span>và {failures.length - 8} lịch lỗi khác</span></li>}
              </ul>
            )}
          </section>

          <div className="graph-api-send">
            <span className={todo ? 'is-todo' : ''}>{todo ? todo.text : `${posts.length} bài, ${selectedPages.length} Trang`}</span>
            {sendButton(false)}
          </div>
        </Card>

        <aside className="poster-summary-aside" aria-label="Tóm tắt lần đăng">
          <div className="poster-summary-card">
            <div className="poster-summary-title">Tóm tắt lần đăng</div>
            <dl className="poster-summary-list">
              <div><dt>Cách đăng</dt><dd>{wayText}</dd></div>
              <div><dt>Trang</dt><dd className={pagesDone ? '' : 'is-missing'} title={pageNames.join(', ')}>{pagesDone ? `${pageNames.slice(0, 3).join(', ')}${pageNames.length > 3 ? ` +${pageNames.length - 3}` : ''}` : 'Chưa chọn'}</dd></div>
              <div><dt>Số bài</dt><dd className={posts.length ? '' : 'is-missing'}>{posts.length ? `${posts.length} bài mỗi Trang` : 'Chưa có'}</dd></div>
              {postToFeed && <div><dt>Bài đầu</dt><dd className={start ? '' : 'is-missing'}>{(schedulePlan.firstSchedule || start)?.format('HH:mm DD/MM/YYYY') || 'Chưa chọn giờ'}</dd></div>}
              {postToFeed && lastSchedule && <div><dt>Bài cuối</dt><dd>{lastSchedule.format('HH:mm DD/MM/YYYY')}</dd></div>}
              {postToFeed && autoContinue && schedulePlan.continuedPageCount > 0 && <div><dt>Nối tiếp</dt><dd>{schedulePlan.continuedPageCount} Trang đang có bài chờ</dd></div>}
            </dl>
            {errorItems > 0 && posts.length > 0 && <p className="gp-warn">{errorItems} bài lỗi sẽ không gửi.</p>}
            {sendButton(true)}
            {todo && <button type="button" className="poster-next-step" onClick={() => jump(`graph-step-${todo.step}`)}>Còn thiếu: <b>{todo.text}</b><RightOutlined /></button>}
            <Button block type="text" disabled={busy || linkItems.length === 0} onClick={() => setLinkItems([])}>Xoá bài đang soạn</Button>
          </div>
        </aside>
      </div>

      {tab === 'history' && (
        <ScheduleBoard
          pages={graphPages}
          rows={history.data || []}
          stats={stats}
          loading={history.isLoading}
          error={history.isError}
          fetching={history.isFetching}
          onRefresh={() => void history.refetch()}
          status={boardFilter}
          onStatusChange={setBoardFilter}
          pageFilter={boardPage}
          onPageFilterChange={setBoardPage}
          onCompose={composeFor}
          onConnect={() => setConnectOpen(true)}
        />
      )}
      {tab === 'calendar' && <Suspense fallback={null}><CalendarPanel via={calendarVia} onViaChange={setCalendarVia} defaultChannel="GRAPH" /></Suspense>}
      <GraphPageImportModal open={connectOpen} onClose={() => setConnectOpen(false)} />
    </div>
  );
}
