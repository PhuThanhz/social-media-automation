import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Checkbox,
  DatePicker,
  Empty,
  Input,
  InputNumber,
  Pagination,
  Progress,
  Segmented,
  Select,
  Skeleton,
  Tag,
  Tooltip,
} from 'antd';
import {
  ApiOutlined,
  CalendarOutlined,
  CheckCircleFilled,
  ClockCircleOutlined,
  CloudUploadOutlined,
  FacebookFilled,
  LinkOutlined,
  ReloadOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import api from '../config/axios';
import GraphLinkImport, { mediaToSend, type GraphLinkItem, type GraphMedia } from './graph-api/GraphLinkImport';
import type { ScheduleValue } from '../components/common/postingSchedule';
import './graph-api-scheduler.css';

type GraphPage = {
  id: number;
  platform: string;
  platformAccountId: string;
  pageName?: string;
  accountType?: string;
  tokenStatus?: 'OK' | 'EXPIRING_SOON' | 'EXPIRED' | 'UNKNOWN';
  tokenExpiresAt?: string;
  paused?: boolean | null;
};

type Receipt = {
  id: number;
  accountId: number;
  pageName: string;
  pageId: string;
  remoteId?: string;
  publishAt: number;
  preview: string;
  state: 'CONFIRMED' | 'PUBLISHED' | 'UNKNOWN' | 'REJECTED';
  kind?: 'VIDEO' | null;
  mediaCount?: number | null;
  detail?: string | null;
};

type PlannedPost = { message: string; media: GraphMedia[] };
type SendFailure = { page: string; post: number; reason: string };

type SendProgress = {
  total: number;
  done: number;
  confirmed: number;
  failed: number;
};

const receiptUrl = '/facebook-schedules';
const displayFormat = 'DD/MM/YYYY HH:mm';
const HISTORY_PAGE_SIZE = 20;

function tokenLabel(page: GraphPage) {
  if (page.paused) return { color: 'default', text: 'Đang tạm dừng' };
  if (page.tokenStatus === 'EXPIRED') return { color: 'error', text: 'Token hết hạn' };
  if (page.tokenStatus === 'EXPIRING_SOON') return { color: 'warning', text: 'Token sắp hết hạn' };
  if (page.tokenStatus === 'OK') return { color: 'success', text: 'Sẵn sàng' };
  return { color: 'processing', text: 'Chưa kiểm tra token' };
}

type ReceiptStatus = 'UPCOMING' | 'WAITING' | 'CHECK' | 'PUBLISHED' | 'REJECTED';

/** Nhãn và bộ lọc dùng chung một cách tính, để lọc ra đúng những dòng đang hiện nhãn đó. */
function receiptStatus(receipt: Receipt, nowUnix: number): ReceiptStatus {
  if (receipt.state === 'PUBLISHED' || receipt.state === 'REJECTED') return receipt.state;
  if (receipt.state === 'CONFIRMED') return receipt.publishAt > nowUnix ? 'UPCOMING' : 'WAITING';
  return 'CHECK';
}

const receiptLabels: Record<ReceiptStatus, { color: string; text: string }> = {
  UPCOMING: { color: 'processing', text: 'Chờ đăng' },
  WAITING: { color: 'default', text: 'Chưa xác nhận' },
  CHECK: { color: 'warning', text: 'Cần kiểm tra' },
  PUBLISHED: { color: 'success', text: 'Đã đăng' },
  REJECTED: { color: 'error', text: 'Meta từ chối' },
};

export default function GraphApiScheduler() {
  const navigate = useNavigate();
  const { message } = App.useApp();
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [start, setStart] = useState<Dayjs | null>(null);
  const [intervalMinutes, setIntervalMinutes] = useState(60);
  const [pageOffsetMinutes, setPageOffsetMinutes] = useState(8);
  const [autoContinue, setAutoContinue] = useState(true);
  const [postToFeed, setPostToFeed] = useState(true);
  const [postToStory, setPostToStory] = useState(false);
  const [mode, setMode] = useState<'link' | 'text'>('link');
  const [linkItems, setLinkItems] = useState<GraphLinkItem[]>([]);
  const [scheduleChoice, setScheduleChoice] = useState<ScheduleValue>({ mode: 'QUEUE', intervalMinutes: 60 });
  const [failures, setFailures] = useState<SendFailure[]>([]);
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null);
  const [progress, setProgress] = useState<SendProgress | null>(null);
  const [historyFilter, setHistoryFilter] = useState<'ALL' | ReceiptStatus>('ALL');
  const [historyPageFilter, setHistoryPageFilter] = useState<number | 'ALL'>('ALL');
  const [historyPaging, setHistoryPaging] = useState({ key: '', page: 1 });
  const historySectionRef = useRef<HTMLDivElement | null>(null);

  const accounts = useQuery({
    queryKey: ['socialAccounts'],
    queryFn: async () => (await api.get<GraphPage[]>('/connections')).data,
  });
  const history = useQuery({
    queryKey: ['facebook-schedules'],
    queryFn: async () => (await api.get<Receipt[]>(receiptUrl)).data,
    refetchInterval: 60_000,
  });

  const graphPages = useMemo(() => (accounts.data || [])
    .filter((account) => account.platform === 'FACEBOOK_PAGE' && account.accountType === 'PAGE_TOKEN')
    .sort((a, b) => (a.pageName || '').localeCompare(b.pageName || '', 'vi')),
  [accounts.data]);
  const activePages = useMemo(() => graphPages.filter((page) => !page.paused && page.tokenStatus !== 'EXPIRED'), [graphPages]);
  const selectedPages = useMemo(() => activePages.filter((page) => selectedIds.includes(page.id)), [activePages, selectedIds]);
  const textPosts = useMemo(() => text.split(/^---\s*$/m).map((item) => item.trim()).filter(Boolean), [text]);
  const posts = useMemo<PlannedPost[]>(() => {
    if (mode === 'link') {
      return linkItems
        .filter((item) => item.status === 'ready' && item.approved)
        .map((item) => ({ message: item.caption.trim(), media: mediaToSend(item) }))
        .filter((post) => post.message || post.media.length > 0);
    }
    const media: GraphMedia[] = photo.trim() && textPosts.length === 1 ? [{ url: photo.trim(), kind: 'image' }] : [];
    return textPosts.map((message) => ({ message, media }));
  }, [mode, linkItems, textPosts, photo]);
  const storyMediaUrls = useMemo(
    () => posts.map((post) => post.media[0]?.url).filter((url): url is string => Boolean(url)),
    [posts]
  );
  const totalFeedSchedules = postToFeed ? posts.length * selectedPages.length : 0;
  const totalStorySchedules = postToStory ? storyMediaUrls.length * selectedPages.length : 0;
  const totalSchedules = totalFeedSchedules;

  // Các lịch đang chờ trên từng Page (loại trừ bài bị Meta từ chối hoặc đã qua)
  const { occupiedByPage, latestByPage, upcomingStats } = useMemo(() => {
    const nowUnix = dayjs().unix();
    const occupied = new Map<number, number[]>();
    const latest = new Map<number, number>();
    let totalUpcoming = 0;
    let nextUnix = Infinity;
    let farthestUnix = 0;
    for (const row of history.data || []) {
      if (row.state === 'REJECTED' || row.publishAt <= nowUnix) continue;
      totalUpcoming += 1;
      if (row.publishAt < nextUnix) nextUnix = row.publishAt;
      if (row.publishAt > farthestUnix) farthestUnix = row.publishAt;
      const list = occupied.get(row.accountId) || [];
      list.push(row.publishAt);
      occupied.set(row.accountId, list);
      const prev = latest.get(row.accountId) || 0;
      if (row.publishAt > prev) latest.set(row.accountId, row.publishAt);
    }
    return {
      occupiedByPage: occupied,
      latestByPage: latest,
      upcomingStats: {
        total: totalUpcoming,
        pageCount: occupied.size,
        nextAt: Number.isFinite(nextUnix) ? dayjs.unix(nextUnix) : null,
        lastAt: farthestUnix > 0 ? dayjs.unix(farthestUnix) : null,
      },
    };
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
  const { filteredHistory, statusCounts } = useMemo(() => {
    const nowUnix = dayjs().unix();
    const counts: Record<ReceiptStatus, number> = { UPCOMING: 0, WAITING: 0, CHECK: 0, PUBLISHED: 0, REJECTED: 0 };
    const rows = (history.data || [])
      .filter((row) => historyPageFilter === 'ALL' || row.accountId === historyPageFilter)
      .map((row) => ({ ...row, status: receiptStatus(row, nowUnix) }));
    rows.forEach((row) => { counts[row.status] += 1; });
    // Bài chờ: sắp đăng trước lên đầu; còn lại: mới nhất lên đầu
    const direction = historyFilter === 'UPCOMING' ? 1 : -1;
    return {
      statusCounts: counts,
      filteredHistory: rows
        .filter((row) => historyFilter === 'ALL' || row.status === historyFilter)
        .sort((a, b) => direction * (a.publishAt - b.publishAt) || b.id - a.id),
    };
  }, [history.data, historyFilter, historyPageFilter]);
  // Đổi bộ lọc thì về trang 1; danh sách co lại sau khi tải lại thì lùi về trang cuối còn bài
  const historyKey = `${historyFilter}|${historyPageFilter}`;
  const historyPage = Math.min(historyPaging.key === historyKey ? historyPaging.page : 1,
    Math.max(1, Math.ceil(filteredHistory.length / HISTORY_PAGE_SIZE)));

  function viewPageHistory(accountId: number) {
    setHistoryPageFilter(accountId);
    historySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const photoValid = mode === 'link' || !photo.trim() || /^https:\/\/\S+$/.test(photo.trim());
  const feedReady = postToFeed && posts.length > 0 && !!start;
  const storyReady = postToStory && storyMediaUrls.length > 0;
  const formValid = selectedPages.length > 0
    && (postToFeed || postToStory)
    && (!postToFeed || feedReady)
    && (!postToStory || storyReady || postToFeed)
    && (totalFeedSchedules > 0 || totalStorySchedules > 0)
    && intervalMinutes >= 1
    && pageOffsetMinutes >= 0
    && photoValid
    && (mode === 'link' || !photo.trim() || posts.length === 1);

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

  function togglePage(id: number) {
    if (busy) return;
    setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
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
            const { data } = await api.post<Receipt>(receiptUrl, {
              accountId: page.id,
              message: posts[postIndex].message,
              media: posts[postIndex].media,
              publishAt,
            }, { timeout: 600000 });
            confirmed = data.state === 'CONFIRMED';
            if (!confirmed) reason = data.state === 'REJECTED' ? (data.detail || 'Meta từ chối') : 'Meta chưa xác nhận, bấm Kiểm tra ở lịch sử';
          } catch (err: any) {
            const status = err?.response?.status;
            reason = err?.response?.data?.message
              || (status === 409 ? 'Lịch này đã gửi trước đó' : status === 403 ? 'Page tạm dừng hoặc token hết hạn' : 'Không gửi được lên máy chủ');
          }
          if (!confirmed) failed.push({ page: page.pageName || page.platformAccountId, post: postIndex + 1, reason });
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
    if (postToFeed) await history.refetch();

    const totalFailed = failedCount + storyFailedCount;
    if (totalFailed === 0 && mode === 'link') {
      // Bài đã gửi xong thì gỡ khỏi danh sách duyệt để không bấm gửi trùng lần nữa.
      setLinkItems((current) => current.filter((item) => !(item.status === 'ready' && item.approved)));
    }
    const parts: string[] = [];
    if (postToFeed) parts.push(`Meta xác nhận ${confirmedCount}/${totalFeedSchedules} bài`);
    if (postToStory && storyMediaUrls.length > 0) parts.push(`đã xếp ${storyQueuedCount}/${totalStorySchedules} Story`);
    const summaryText = parts.join(' · ') || 'Đã hoàn tất';

    if (totalFailed === 0) {
      setNotice({ type: 'success', text: `${summaryText}.` });
      message.success(summaryText);
    } else {
      setNotice({ type: 'warning', text: `${summaryText}. Kiểm tra các mục lỗi bên dưới.` });
    }
  }

  async function checkReceipt(receipt: Receipt) {
    try {
      await api.post(`${receiptUrl}/${receipt.id}/check`);
      await history.refetch();
      message.success('Đã cập nhật trạng thái từ Meta');
    } catch (error) {
      const reason = (error as { response?: { data?: { message?: string } } }).response?.data?.message;
      message.error(reason || 'Không kiểm tra được lịch này trên Meta');
    }
  }

  return (
    <div className="graph-api-page">
      <section className="graph-api-notice">
        <div className="graph-api-notice-icon"><ApiOutlined /></div>
        <div>
          <strong>Lịch lưu trực tiếp trên Meta</strong>
          <span>Meta nhận lịch xong là tắt máy được.</span>
        </div>
        <button
          type="button"
          className="graph-api-upcoming-pill"
          title={upcomingStats.lastAt ? `Gần nhất ${upcomingStats.nextAt?.format('HH:mm DD/MM') || ''} · Đến ${upcomingStats.lastAt.format('HH:mm DD/MM')}` : 'Xem các bài đang chờ'}
          onClick={() => {
            setHistoryPageFilter('ALL');
            setHistoryFilter('UPCOMING');
            historySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
        >
          <b>{upcomingStats.total} bài chờ · {upcomingStats.pageCount} Page</b>
          {upcomingStats.lastAt && <small>đến {upcomingStats.lastAt.format('HH:mm DD/MM')}</small>}
        </button>
        <Button icon={<SettingOutlined />} onClick={() => navigate('/dashboard/connections')}>Kết nối</Button>
      </section>

      <div className="graph-api-workspace">
        <Card className="graph-api-compose" variant="borderless">
          <div className="graph-api-section-title">
            <div>
              <h2>Tạo lịch Graph API</h2>
            </div>
            <CloudUploadOutlined />
          </div>

          <div className="graph-api-form-grid">
            <label className="graph-api-field graph-api-field-wide">
              <span>Fanpage nhận bài</span>
              <Select
                mode="multiple"
                value={selectedIds}
                disabled={busy}
                placeholder="Chọn một hoặc nhiều Fanpage"
                onChange={setSelectedIds}
                options={activePages.map((page) => ({ value: page.id, label: page.pageName || page.platformAccountId }))}
                maxTagCount="responsive"
              />
            </label>

            <div className="graph-api-field graph-api-field-wide">
              <span>Nguồn bài</span>
              <Segmented
                value={mode}
                disabled={busy}
                onChange={(value) => setMode(value as 'link' | 'text')}
                options={[
                  { value: 'link', label: 'Dán link / Soạn ảnh' },
                  { value: 'text', label: 'Gõ chữ nhanh' },
                ]}
              />
            </div>

            {mode === 'link' ? (
              <div className="graph-api-field graph-api-field-wide">
                <GraphLinkImport
                  items={linkItems}
                  setItems={setLinkItems}
                  scheduleChoice={scheduleChoice}
                  setScheduleChoice={setScheduleChoice}
                  onApplySchedule={handleApplyScheduleFromDrawer}
                  disabled={busy}
                />
              </div>
            ) : (
              <>
                <label className="graph-api-field graph-api-field-wide">
                  <span>Nội dung bài đăng</span>
                  <Input.TextArea
                    value={text}
                    disabled={busy}
                    rows={7}
                    onChange={(event) => setText(event.target.value)}
                    placeholder={'Nhập nội dung bài đầu tiên\n---\nNhập nội dung bài thứ hai'}
                  />
                  <small>Dùng một dòng chỉ có --- để tách các bài.</small>
                </label>

                <label className="graph-api-field graph-api-field-wide">
                  <span>Link ảnh HTTPS (không bắt buộc)</span>
                  <Input
                    value={photo}
                    disabled={busy || textPosts.length > 1}
                    onChange={(event) => setPhoto(event.target.value)}
                    placeholder="https://..."
                    status={!photoValid ? 'error' : undefined}
                  />
                  <small>{textPosts.length > 1 ? 'Ảnh riêng hiện chỉ dùng khi tạo một bài.' : 'Máy chủ sẽ tải ảnh này rồi upload lên Meta.'}</small>
                </label>
              </>
            )}

            <label className="graph-api-field">
              <span>Giờ bài đầu tiên</span>
              <DatePicker
                value={start}
                disabled={busy}
                showTime={{ format: 'HH:mm' }}
                format={displayFormat}
                onChange={(value) => setStart(value?.startOf('minute') || null)}
                placeholder="Chọn ngày và giờ"
              />
            </label>

            <label className="graph-api-field">
              <span>Cách nhau trên mỗi Page (phút)</span>
              <InputNumber
                value={intervalMinutes}
                disabled={busy}
                min={1}
                precision={0}
                onChange={(value) => setIntervalMinutes(value || 1)}
              />
            </label>

            <label className="graph-api-field">
              <span>Độ lệch giữa các Page (phút)</span>
              <InputNumber
                value={pageOffsetMinutes}
                disabled={busy}
                min={0}
                max={120}
                precision={0}
                onChange={(value) => setPageOffsetMinutes(value || 0)}
              />
            </label>
            <div className="graph-api-field graph-api-field-wide graph-api-autocontinue">
              <div className="graph-api-checks">
                <Checkbox
                  checked={postToFeed}
                  disabled={busy}
                  onChange={(event) => setPostToFeed(event.target.checked)}
                >
                  Đăng bài Page
                </Checkbox>
                <Checkbox
                  checked={postToStory}
                  disabled={busy}
                  onChange={(event) => setPostToStory(event.target.checked)}
                >
                  Đăng kèm Story{posts.length > 0 ? ` (${storyMediaUrls.length}/${posts.length} bài có ảnh/video)` : ''}
                </Checkbox>
                {postToFeed && (
                  <Checkbox
                    checked={autoContinue}
                    disabled={busy}
                    onChange={(event) => setAutoContinue(event.target.checked)}
                  >
                    Tự nối sau lịch cuối
                  </Checkbox>
                )}
              </div>
              {postToFeed && autoContinue && schedulePlan.continuedPageCount > 0 && (
                <small className="is-info">
                  Tự nối cho {schedulePlan.continuedPageCount}/{selectedPages.length} Page
                </small>
              )}
            </div>
          </div>

          <div className="graph-api-preview">
            <div><span>Page</span><b>{selectedPages.length}</b></div>
            <div><span>Bài mỗi Page</span><b>{posts.length}</b></div>
            <div>
              <span>{postToStory && !postToFeed ? 'Tổng Story' : 'Tổng lịch'}</span>
              <b>
                {postToFeed && postToStory
                  ? `${totalFeedSchedules} bài + ${totalStorySchedules} Story`
                  : postToStory
                    ? `${totalStorySchedules} Story`
                    : totalFeedSchedules}
              </b>
            </div>
            <div><span>Lịch cuối</span><b>{lastSchedule ? lastSchedule.format(displayFormat) : (postToStory && !postToFeed ? 'Đăng ngay' : 'Chưa có')}</b></div>
          </div>

          {!autoContinue && schedulePlan.conflicts.length > 0 && (
            <Alert
              showIcon
              type="warning"
              message={`Phát hiện ${schedulePlan.conflicts.length} lịch trùng khung giờ đã hẹn (VD: ${schedulePlan.conflicts[0].pageName} lúc ${dayjs.unix(schedulePlan.conflicts[0].publishAt).format(displayFormat)})`}
              action={
                <Button size="small" type="primary" disabled={busy} onClick={() => setAutoContinue(true)}>
                  Bật tự nối ngay
                </Button>
              }
            />
          )}

          {progress && busy && (
            <div className="graph-api-progress">
              <div><span>Đang gửi lịch lên Meta</span><b>{progress.done}/{progress.total}</b></div>
              <Progress percent={Math.round((progress.done / Math.max(1, progress.total)) * 100)} showInfo={false} />
            </div>
          )}
          {notice && <Alert showIcon type={notice.type} message={notice.text} />}
          {failures.length > 0 && (
            <ul className="graph-api-failures">
              {failures.slice(0, 8).map((failure, index) => (
                <li key={index}><b>{failure.page} · bài {failure.post}</b><span>{failure.reason}</span></li>
              ))}
              {failures.length > 8 && <li><span>và {failures.length - 8} lịch lỗi khác</span></li>}
            </ul>
          )}

          <Button
            type="primary"
            size="large"
            block
            loading={busy}
            disabled={!formValid}
            icon={<CloudUploadOutlined />}
            onClick={sendSchedules}
          >
            {postToFeed && postToStory
              ? `Gửi ${totalFeedSchedules} bài + ${totalStorySchedules} Story`
              : postToStory
                ? `Đăng ${totalStorySchedules} Story`
                : `Gửi ${totalFeedSchedules} lịch lên Meta`}
          </Button>
        </Card>

        <Card className="graph-api-pages" variant="borderless">
          <div className="graph-api-section-title">
            <div>
              <h2>Fanpage ({activePages.length}/{graphPages.length})</h2>
            </div>
            <FacebookFilled />
          </div>

          {accounts.isLoading ? <Skeleton active paragraph={{ rows: 6 }} /> : accounts.isError ? (
            <Alert type="error" showIcon message="Không tải được danh sách Fanpage. Kiểm tra máy chủ và kết nối." />
          ) : graphPages.length === 0 ? (
            <Empty description="Chưa có Fanpage dùng Page Token">
              <Button type="primary" onClick={() => navigate('/dashboard/connections')}>Kết nối Fanpage</Button>
            </Empty>
          ) : (
            <div className="graph-api-page-list">
              {graphPages.map((page) => {
                const status = tokenLabel(page);
                const active = !page.paused && page.tokenStatus !== 'EXPIRED';
                const selected = selectedIds.includes(page.id);
                const pageUpcomingCount = (occupiedByPage.get(page.id) || []).length;
                const pageLatest = latestByPage.get(page.id);
                return (
                  <button
                    type="button"
                    key={page.id}
                    disabled={!active || busy}
                    className={`graph-api-page-row${selected ? ' is-selected' : ''}`}
                    onClick={() => togglePage(page.id)}
                  >
                    <span className="graph-api-page-avatar"><FacebookFilled /></span>
                    <span className="graph-api-page-copy" title={`ID ${page.platformAccountId}`}>
                      <b>{page.pageName || 'Fanpage chưa có tên'}</b>
                      {pageUpcomingCount > 0 && pageLatest ? (
                        <span
                          role="button"
                          tabIndex={0}
                          className="graph-api-page-queue"
                          title="Xem lịch của Page này"
                          onClick={(event) => {
                            event.stopPropagation();
                            viewPageHistory(page.id);
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              event.stopPropagation();
                              viewPageHistory(page.id);
                            }
                          }}
                        >
                          {pageUpcomingCount} chờ · đến {dayjs.unix(pageLatest).format('HH:mm DD/MM')}
                        </span>
                      ) : (
                        <small>Chưa có lịch chờ</small>
                      )}
                    </span>
                    <Tag color={status.color}>{status.text}</Tag>
                    {selected && <CheckCircleFilled className="graph-api-selected-icon" />}
                  </button>
                );
              })}
            </div>
          )}

          {activePages.length > 0 && (
            <Button
              disabled={busy}
              onClick={() => setSelectedIds(selectedPages.length === activePages.length ? [] : activePages.map((page) => page.id))}
            >
              {selectedPages.length === activePages.length ? 'Bỏ chọn tất cả' : 'Chọn tất cả Page sẵn sàng'}
            </Button>
          )}
        </Card>
      </div>

      <div ref={historySectionRef} className="graph-api-history-anchor">
      <Card className="graph-api-history" variant="borderless">
        <div className="graph-api-history-head">
          <div className="graph-api-section-title">
            <div>
              <h2>Lịch Meta đã gửi</h2>
              <p>
                {historyPageFilter === 'ALL'
                  ? `${filteredHistory.length} lịch gần nhất.`
                  : `${(occupiedByPage.get(historyPageFilter) || []).length} bài chờ · ${filteredHistory.length} lịch của Page đang chọn.`}
                {statusCounts.WAITING > 0 && ` ${statusCounts.WAITING} lịch đã qua giờ chưa được Meta xác nhận.`}
              </p>
            </div>
            <CalendarOutlined />
          </div>
          <div className="graph-api-history-actions">
            <Select
              value={historyPageFilter}
              onChange={setHistoryPageFilter}
              style={{ minWidth: 200 }}
              showSearch
              optionFilterProp="label"
              options={[
                { value: 'ALL', label: 'Tất cả Fanpage' },
                ...graphPages.map((page) => {
                  const cnt = (occupiedByPage.get(page.id) || []).length;
                  const name = page.pageName || page.platformAccountId;
                  return { value: page.id, label: cnt > 0 ? `${name} (${cnt} chờ)` : name };
                }),
              ]}
            />
            <Select
              value={historyFilter}
              onChange={setHistoryFilter}
              options={[
                { value: 'ALL', label: 'Tất cả trạng thái' },
                ...(Object.keys(receiptLabels) as ReceiptStatus[])
                  .map((value) => ({ value, label: `${receiptLabels[value].text} (${statusCounts[value]})` })),
              ]}
            />
            <Tooltip title="Tải lại danh sách">
              <Button icon={<ReloadOutlined />} loading={history.isFetching} onClick={() => history.refetch()} />
            </Tooltip>
            <Button icon={<LinkOutlined />} href="https://business.facebook.com/latest/planner" target="_blank">Mở Meta Planner</Button>
          </div>
        </div>

        {history.isLoading ? <Skeleton active paragraph={{ rows: 5 }} /> : history.isError ? (
          <Alert type="error" showIcon message="Không tải được lịch Graph API. Kiểm tra đăng nhập và máy chủ." />
        ) : filteredHistory.length === 0 ? <Empty description="Chưa có lịch phù hợp" /> : (
          <div className="graph-api-history-list">
            {filteredHistory.slice((historyPage - 1) * HISTORY_PAGE_SIZE, historyPage * HISTORY_PAGE_SIZE).map((receipt) => {
              const status = receiptLabels[receipt.status];
              return (
                <div className="graph-api-history-row" key={receipt.id}>
                  <span className="graph-api-history-time"><ClockCircleOutlined />{dayjs.unix(receipt.publishAt).format(displayFormat)}</span>
                  <span className="graph-api-history-page">{receipt.pageName || receipt.pageId}</span>
                  <span className="graph-api-history-preview">
                    {receipt.kind === 'VIDEO' ? '[Video] ' : receipt.mediaCount ? `[${receipt.mediaCount} ảnh] ` : ''}{receipt.preview}
                    {receipt.state === 'REJECTED' && receipt.detail && <small>{receipt.detail}</small>}
                  </span>
                  <Tag color={status.color}>{status.text}</Tag>
                  {receipt.remoteId && receipt.state !== 'PUBLISHED' && (
                    <Button size="small" onClick={() => checkReceipt(receipt)}>Kiểm tra</Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {!history.isLoading && !history.isError && filteredHistory.length > HISTORY_PAGE_SIZE && (
          <Pagination
            className="graph-api-history-pages"
            align="end"
            size="small"
            current={historyPage}
            pageSize={HISTORY_PAGE_SIZE}
            total={filteredHistory.length}
            showSizeChanger={false}
            showTotal={(total, [from, to]) => `${from}–${to} trong ${total} lịch`}
            onChange={(page) => {
              setHistoryPaging({ key: historyKey, page });
              historySectionRef.current?.scrollIntoView({ block: 'start' });
            }}
          />
        )}
      </Card>
      </div>
    </div>
  );
}
