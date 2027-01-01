import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import dayjs from 'dayjs';
import { App, Button, Input, Modal, Popconfirm, Tag, Tooltip } from 'antd';
import {
  CloseOutlined,
  DeleteOutlined,
  ExportOutlined,
  FileTextOutlined,
  FireOutlined,
  FontSizeOutlined,
  LoadingOutlined,
  PlusOutlined,
  ReloadOutlined,
  TeamOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import api from '../../config/axios';
import { runtime, withSessionToken } from '../../config/runtime';
import { cleanSocialUrl } from '../../components/common/PasteLinkInput';
import type { ScheduleValue } from '../../components/common/postingSchedule';
import { cleanScrapeError, formatScrapedCaption, isFbRestrictionText } from '../../utils/scrapedCaption';
import type { PostLinkItem, ItemPreview } from '../playwright-poster/types';
import type { TextBulkPost } from '../../components/modals/TextBulkModal';
import ScrapeSources, { type ScrapedRow, type ScrapeSourcesRef } from './ScrapeSources';

const BulkPasteDrawer = lazy(() => import('../playwright-poster/BulkPasteDrawer'));
const TextBulkModal = lazy(() => import('../../components/modals/TextBulkModal'));
const SwipeReviewModal = lazy(() => import('../playwright-poster/SwipeReviewModal'));

export type GraphMedia = { url: string; kind: 'image' | 'video' };

export type GraphLinkItem = {
  id: string;
  url: string;
  inputType?: 'LINK' | 'MANUAL';
  status: 'loading' | 'ready' | 'error';
  error?: string;
  caption: string;
  /** Caption gốc lúc cào, dùng cho nút "Gốc" khi duyệt */
  original?: string;
  author?: string;
  media: GraphMedia[];
  approved: boolean;
  /** Kết quả duyệt kiểu Tinder */
  decision?: 'KEEP' | 'REJECT';
  /** Bài lấy từ Hộp bài (kèm các bản trùng): gửi lịch xong thì đánh dấu đã dùng */
  inboxIds?: number[];
  /** Mã kết nối của các Trang đã nhận bài này, gửi lại thì bỏ qua */
  sentTo?: number[];
  storySentTo?: number[];
  /** Tăng khi caption bị đổi từ bên ngoài để modal duyệt nạp lại */
  rev?: number;
};

/** Bài chuyển từ Săn bài Viral sang, đã được chọn nên coi như đã duyệt. */
export type IncomingPost = { url: string; inboxIds: number[] };

type DrawerPreview = {
  loading: boolean;
  error?: string;
  caption?: string;
  author?: string;
  mediaUrls?: string[];
  mediaKinds?: ('video' | 'image')[];
  originalMediaUrls?: string[];
  originalMediaKinds?: ('video' | 'image')[];
  videoCount?: number;
  imageCount?: number;
  watermarkRemoved?: boolean;
};

type Props = {
  items: GraphLinkItem[];
  setItems: React.Dispatch<React.SetStateAction<GraphLinkItem[]>>;
  scheduleChoice: ScheduleValue;
  setScheduleChoice: (v: ScheduleValue) => void;
  onApplySchedule?: (v: ScheduleValue) => void;
  disabled?: boolean;
  incoming?: IncomingPost[] | null;
  onIncomingTaken?: () => void;
  previewPageName?: string;
};

type FailedLink = { url: string; error: string };
type MediaViewerState = { url: string; kind: 'image' | 'video'; title?: string } | null;

const MAX_PHOTOS = 10;

function makeId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function displaySrc(url: string) {
  return url.startsWith('/') ? withSessionToken(`${runtime.backendBase}${url}`) : url;
}

function shortLink(url: string) {
  try {
    const u = new URL(url);
    const path = u.pathname.length > 38 ? `${u.pathname.slice(0, 38)}…` : u.pathname;
    return `${u.hostname.replace(/^www\./, '')}${path}`;
  } catch {
    return url;
  }
}

const isMediaVideo = (url: string, kind?: string) =>
  kind === 'video' || /\.mp4|\.mov|\.webm|\/video\/|\/v\/t16\/|\/m84\/|\/m86\/|\/o1\/v\//i.test(url);

function replaceOrAppendCreditText(caption: string, creditText: string) {
  const cleanCap = (caption || '').trim();
  const nameOnly = (creditText || '').trim().replace(/^(cre:\s*)+/i, '').trim();
  if (!nameOnly) return cleanCap;
  if (/(\n+|^)(Cre:\s*)+.*$/i.test(cleanCap)) {
    return cleanCap.replace(/(\n+|^)(Cre:\s*)+.*$/i, `$1Cre: ${nameOnly}`);
  }
  return cleanCap ? `${cleanCap}\n\nCre: ${nameOnly}` : `Cre: ${nameOnly}`;
}

/** Media thật sự gửi lên Meta: có video thì chỉ video đầu tiên, không thì tối đa 10 ảnh. */
export function mediaToSend(item: GraphLinkItem): GraphMedia[] {
  const video = item.media.find((m) => m.kind === 'video');
  return video ? [video] : item.media.slice(0, MAX_PHOTOS);
}

function mediaNote(item: GraphLinkItem) {
  const videos = item.media.filter((m) => m.kind === 'video').length;
  const images = item.media.length - videos;
  if (item.media.length === 0) return 'Bài chữ, không có ảnh/video';
  if (videos > 0 && (images > 0 || videos > 1)) return `${videos} video, ${images} ảnh · chỉ đăng video đầu tiên`;
  if (videos > 0) return '1 video';
  if (images > MAX_PHOTOS) return `${images} ảnh · chỉ đăng ${MAX_PHOTOS} ảnh đầu`;
  return `${images} ảnh`;
}

function toGraphMedia(urls: string[] = [], kinds: string[] = []): GraphMedia[] {
  return urls.filter(Boolean).map((mediaUrl, index) => ({
    url: mediaUrl,
    kind: (kinds[index] === 'video' || (!kinds[index] && isMediaVideo(mediaUrl)) ? 'video' : 'image') as GraphMedia['kind'],
  }));
}

const swipeId = (item: GraphLinkItem) => `${item.id}::${item.status}::${item.rev || 0}`;

export default function GraphLinkImport({
  items,
  setItems,
  scheduleChoice,
  setScheduleChoice,
  onApplySchedule,
  disabled,
  incoming,
  onIncomingTaken,
  previewPageName,
}: Props) {
  const { message } = App.useApp();

  // State cho BulkPasteDrawer (y hệt trang Playwright)
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [textBulkOpen, setTextBulkOpen] = useState(false);
  const sourcesRef = useRef<ScrapeSourcesRef>(null);
  const [bulkText, setBulkText] = useState('');
  const [bulkDrawerPreviews, setBulkDrawerPreviews] = useState<Record<string, DrawerPreview>>({});
  const [bulkFailedLinks, setBulkFailedLinks] = useState<FailedLink[]>([]);

  // State cho SwipeReviewModal (duyệt kiểu Tinder)
  const [reviewOpen, setReviewOpen] = useState(false);
  const [sessionIds, setSessionIds] = useState<string[]>([]);
  const [reviewIndex, setReviewIndex] = useState(0);
  const [mediaIndex, setMediaIndex] = useState(0);
  const [mediaViewer, setMediaViewer] = useState<MediaViewerState>(null);
  const [prompt, setPrompt] = useState<{ kind: 'cre' | 'hashtag'; itemId: string; value: string } | null>(null);

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const reviewOpenRef = useRef(reviewOpen);
  reviewOpenRef.current = reviewOpen;
  const bulkDrawerPreviewsRef = useRef(bulkDrawerPreviews);
  bulkDrawerPreviewsRef.current = bulkDrawerPreviews;
  const drawerQueuedUrlsRef = useRef<Set<string>>(new Set());

  const updateItem = useCallback((id: string, patch: Partial<GraphLinkItem>) => {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, [setItems]);

  // Phân tích link dán vào Drawer (y chang PlaywrightPoster)
  const bulkPasteSummary = useMemo(() => {
    const nonEmptyLines = bulkText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const detected = (bulkText.match(/https?:\/\/[^\s"'<>]+/gi) || [])
      .map((url) => cleanSocialUrl(url.replace(/[),.;"'<>]+$/g, '')))
      .filter(Boolean);
    const uniqueUrls = Array.from(new Set(detected));
    const existingSet = new Set(items.map((item) => item.url).filter(Boolean).map((u) => cleanSocialUrl(u)));
    const historyMatchedUrls = uniqueUrls.filter((url) => existingSet.has(url));

    return {
      detectedUrls: detected,
      uniqueUrls,
      finalUrls: uniqueUrls,
      historyMatchedUrls,
      invalidLineCount: nonEmptyLines.filter((line) => !/https?:\/\/[^\s]+/i.test(line)).length,
      duplicateInInputCount: detected.length - uniqueUrls.length,
      duplicateInHistoryCount: historyMatchedUrls.length,
    };
  }, [bulkText, items]);

  // Tự bỏ các dòng link trùng trong ô dán (giữ lần xuất hiện đầu tiên)
  useEffect(() => {
    if (!bulkText) return;
    const lines = bulkText.split(/\r?\n/);
    const seen = new Set<string>();
    let removed = 0;
    const kept = lines.filter((line) => {
      const t = line.trim();
      if (!/^https?:\/\/\S+$/i.test(t)) return true;
      const key = cleanSocialUrl(t.replace(/[),.;"'<>]+$/g, '')) || t;
      if (seen.has(key)) { removed++; return false; }
      seen.add(key);
      return true;
    });
    if (removed === 0) return;
    setBulkText(kept.join('\n'));
    message.info({ content: `Đã bỏ ${removed} link trùng`, key: 'graph-bulk-dup-removed' });
  }, [bulkText, message]);

  // Thống kê tiến độ cào trong Drawer (y chang PlaywrightPoster)
  const bulkScrapeStats = useMemo(() => {
    const total = bulkPasteSummary.finalUrls.length;
    if (total === 0) return { total: 0, completed: 0, loading: 0, error: 0, isDone: false, percent: 0 };
    let completed = 0;
    let loading = 0;
    let error = 0;
    for (const url of bulkPasteSummary.finalUrls) {
      const p = bulkDrawerPreviews[url.trim()];
      if (!p || p.loading) {
        loading++;
      } else if (p.error) {
        error++;
      } else {
        completed++;
      }
    }
    const percent = Math.round((completed / Math.max(1, total)) * 100);
    return { total, completed, loading, error, isDone: total > 0 && loading === 0, percent };
  }, [bulkPasteSummary.finalUrls, bulkDrawerPreviews]);

  // Thông báo khi toàn bộ link trong Drawer đã cào xong 100%
  const prevBulkLoadingRef = useRef<number | null>(null);
  useEffect(() => {
    if (!drawerOpen || bulkScrapeStats.total === 0) {
      prevBulkLoadingRef.current = null;
      return;
    }
    if (prevBulkLoadingRef.current !== null && prevBulkLoadingRef.current > 0 && bulkScrapeStats.loading === 0) {
      message.success({
        content: `Đã tải xong ${bulkScrapeStats.completed}/${bulkScrapeStats.total} bài`,
        duration: 5,
        key: 'graph-bulk-scrape-done',
      });
    }
    prevBulkLoadingRef.current = bulkScrapeStats.loading;
  }, [drawerOpen, bulkScrapeStats.total, bulkScrapeStats.loading, bulkScrapeStats.completed, message]);

  // Cào 1 link (cập nhật cả cache Drawer lẫn danh sách bài nếu đã apply sang SwipeReview)
  const fetchOneDrawerPreview = useCallback(async (url: string) => {
    if (!url) return;
    const trimmed = url.trim();
    const existing = bulkDrawerPreviewsRef.current[trimmed];
    if (existing && (existing.loading || existing.caption || (existing.mediaUrls && existing.mediaUrls.length > 0) || existing.watermarkRemoved)) {
      return;
    }
    setBulkDrawerPreviews((prev) => ({ ...prev, [trimmed]: { loading: true } }));
    try {
      const { data } = await api.post('/queue/preview-url', { url: trimmed });
      if (data?.success && data?.item) {
        const raw = data.item.content || data.item.title || '';
        if (isFbRestrictionText(raw)) {
          const errMsg = 'Bài viết Facebook giới hạn riêng tư (nhóm kín)';
          setBulkDrawerPreviews((prev) => ({
            ...prev,
            [trimmed]: { loading: false, caption: '', mediaUrls: [], mediaKinds: [], error: errMsg },
          }));
          setItems((list) => list.map((item) => (item.url === trimmed && item.status === 'loading' ? { ...item, status: 'error', error: errMsg } : item)));
          return;
        }
        const caption = formatScrapedCaption(raw);
        const urls = (Array.isArray(data.item.mediaUrls) ? data.item.mediaUrls : []) as string[];
        const kinds = (Array.isArray(data.item.mediaKinds) ? data.item.mediaKinds : []) as Array<'video' | 'image'>;
        const author = data.item.author || undefined;
        setBulkDrawerPreviews((prev) => ({
          ...prev,
          [trimmed]: {
            loading: false,
            caption,
            author,
            mediaUrls: urls,
            originalMediaUrls: [...urls],
            mediaKinds: kinds,
            originalMediaKinds: [...kinds],
            videoCount: Number(data.item.videoCount || 0),
            imageCount: Number(data.item.imageCount || 0),
            watermarkRemoved: Boolean(data.item.watermarkRemoved),
          },
        }));
        const media = toGraphMedia(urls, kinds);
        setItems((list) => list.map((item) => (
          item.url === trimmed && item.status === 'loading'
            ? { ...item, status: 'ready', caption: item.caption || caption, original: caption, author, media, error: undefined }
            : item
        )));
      } else {
        const errMsg = cleanScrapeError(data?.message, 'Không cào được');
        setBulkDrawerPreviews((prev) => ({ ...prev, [trimmed]: { loading: false, error: errMsg } }));
        setItems((list) => list.map((item) => (item.url === trimmed && item.status === 'loading' ? { ...item, status: 'error', error: errMsg } : item)));
      }
    } catch (err: any) {
      const errMsg = cleanScrapeError(err?.response?.data?.message, 'Lỗi cào');
      setBulkDrawerPreviews((prev) => ({ ...prev, [trimmed]: { loading: false, error: errMsg } }));
      setItems((list) => list.map((item) => (item.url === trimmed && item.status === 'loading' ? { ...item, status: 'error', error: errMsg } : item)));
    }
  }, [setItems]);

  const fetchOneDrawerPreviewRef = useRef(fetchOneDrawerPreview);
  fetchOneDrawerPreviewRef.current = fetchOneDrawerPreview;

  // Nháp mở lại có bài đang cào dở hoặc link đã cũ thì cào lại (4 luồng)
  useEffect(() => {
    const urls = itemsRef.current.filter((i) => i.status === 'loading' && i.url).map((i) => i.url);
    let cursor = 0;
    const run = async () => { while (cursor < urls.length) await fetchOneDrawerPreviewRef.current(urls[cursor++]); };
    for (let i = 0; i < Math.min(4, urls.length); i++) void run();
  }, []);

  // Bài từ Săn bài Viral: thêm vào danh sách rồi cào lại link để lấy đủ ảnh, video gốc (4 luồng)
  useEffect(() => {
    if (!incoming?.length) return;
    onIncomingTaken?.();
    const have = new Set(itemsRef.current.map((i) => i.url));
    const fresh = incoming.map((p) => ({ ...p, url: p.url.trim() })).filter((p) => p.url && !have.has(p.url) && have.add(p.url));
    if (fresh.length === 0) return;
    const rows: GraphLinkItem[] = fresh.map((p) => ({
      id: makeId(), url: p.url, inputType: 'LINK', status: 'loading', caption: '', media: [], approved: true, decision: 'KEEP', inboxIds: p.inboxIds,
    }));
    itemsRef.current = [...itemsRef.current, ...rows];
    setItems((current) => [...current, ...rows]);
    let cursor = 0;
    const run = async () => { while (cursor < fresh.length) await fetchOneDrawerPreviewRef.current(fresh[cursor++].url); };
    for (let i = 0; i < Math.min(4, fresh.length); i++) void run();
  }, [incoming, onIncomingTaken, setItems]);

  const removeUrlFromBulkText = useCallback((urlToRemove: string) => {
    setBulkText((prev) => {
      const lines = prev.split(/\r?\n/);
      return lines.filter((line) => !line.includes(urlToRemove.trim())).join('\n');
    });
  }, []);

  // Link cào lỗi tự bỏ khỏi ô dán vào danh sách Thất bại (y chang PlaywrightPoster)
  useEffect(() => {
    if (!drawerOpen) return;
    const failed = bulkPasteSummary.finalUrls.filter((u) => {
      const p = bulkDrawerPreviews[u.trim()];
      return !!p && !p.loading && !!p.error;
    });
    if (failed.length === 0) return;
    setBulkFailedLinks((prev) => {
      const known = new Set(prev.map((f) => f.url));
      const added = failed
        .map((u) => u.trim())
        .filter((u) => !known.has(u))
        .map((u) => ({ url: u, error: bulkDrawerPreviews[u]?.error || 'Không cào được' }));
      return added.length ? [...prev, ...added] : prev;
    });
    failed.forEach((u) => removeUrlFromBulkText(u));
    message.warning({ content: `Đã bỏ ${failed.length} link lỗi`, key: 'graph-bulk-failed-removed' });
  }, [drawerOpen, bulkPasteSummary.finalUrls, bulkDrawerPreviews, removeUrlFromBulkText, message]);

  useEffect(() => {
    if (!drawerOpen || !bulkText.trim()) setBulkFailedLinks((prev) => (prev.length ? [] : prev));
  }, [drawerOpen, bulkText]);

  // Tự động cào tối đa 4 luồng đồng thời ngay khi dán link vào Drawer (y chang PlaywrightPoster)
  const drawerUrlsKey = bulkPasteSummary.finalUrls.join('\n');
  useEffect(() => {
    if (!drawerOpen) {
      drawerQueuedUrlsRef.current.clear();
      return;
    }
    if (!drawerUrlsKey) return;
    let cancelled = false;
    const queued = drawerQueuedUrlsRef.current;
    const toFetch: string[] = [];
    const timer = setTimeout(() => {
      if (cancelled) return;
      drawerUrlsKey.split('\n').forEach((url) => {
        const trimmed = url.trim();
        if (!trimmed || queued.has(trimmed)) return;
        const p = bulkDrawerPreviewsRef.current[trimmed];
        if (!p || (!p.loading && !p.caption && (!p.mediaUrls || p.mediaUrls.length === 0) && !p.watermarkRemoved && !p.error)) {
          queued.add(trimmed);
          toFetch.push(trimmed);
        }
      });
      if (toFetch.length === 0) return;
      const MAX_CONCURRENT = 4;
      let cursor = 0;
      const runWorker = async () => {
        while (!cancelled && cursor < toFetch.length) {
          const nextUrl = toFetch[cursor++];
          if (!nextUrl) break;
          await fetchOneDrawerPreviewRef.current(nextUrl);
        }
      };
      for (let i = 0; i < Math.min(MAX_CONCURRENT, toFetch.length); i++) {
        void runWorker();
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      toFetch.forEach((u) => {
        const p = bulkDrawerPreviewsRef.current[u];
        if (!p || (!p.loading && !p.caption && (!p.mediaUrls || p.mediaUrls.length === 0) && !p.error)) {
          queued.delete(u);
        }
      });
    };
  }, [drawerOpen, drawerUrlsKey]);

  // Thử lại 1 link lỗi trong Drawer
  const retryFailedLink = useCallback((url: string) => {
    const trimmed = url.trim();
    drawerQueuedUrlsRef.current.delete(trimmed);
    setBulkFailedLinks((prev) => prev.filter((f) => f.url !== trimmed));
    setBulkDrawerPreviews((prev) => {
      const next = { ...prev };
      delete next[trimmed];
      return next;
    });
    setBulkText((prev) => (prev.trim() ? `${prev.replace(/\s+$/, '')}\n${trimmed}\n` : `${trimmed}\n`));
  }, []);

  // Bấm "Duyệt N bài" ở Tab 1 của BulkPasteDrawer -> đưa bài vào danh sách & mở ngay SwipeReviewModal
  const handleApplyAndOpenSwipeReview = useCallback(() => {
    const urls = bulkPasteSummary.finalUrls;
    if (urls.length === 0) return;

    const existingByUrl = new Map(itemsRef.current.filter((i) => i.url).map((i) => [i.url, i]));
    const newItems: GraphLinkItem[] = [];
    const idsToReview: string[] = [];
    const needFetch: string[] = [];

    urls.forEach((url) => {
      const existing = existingByUrl.get(url);
      if (existing) {
        idsToReview.push(existing.id);
        return;
      }
      const cached = bulkDrawerPreviewsRef.current[url];
      const hasData = !!cached && !cached.loading && !cached.error && (!!cached.caption || (cached.mediaUrls && cached.mediaUrls.length > 0));
      const id = makeId();
      const item: GraphLinkItem = {
        id,
        url,
        inputType: 'LINK',
        status: hasData ? 'ready' : (cached?.error ? 'error' : 'loading'),
        error: cached?.error,
        caption: cached?.caption || '',
        original: cached?.caption || '',
        author: cached?.author,
        media: hasData ? toGraphMedia(cached.mediaUrls, cached.mediaKinds) : [],
        approved: false,
      };
      newItems.push(item);
      idsToReview.push(id);
      if (!hasData && !cached?.loading && !cached?.error) {
        needFetch.push(url);
      }
    });

    if (newItems.length > 0) {
      setItems((current) => [...current, ...newItems]);
    }
    onApplySchedule?.(scheduleChoice);
    setBulkText('');
    setDrawerOpen(false);

    if (needFetch.length > 0) {
      needFetch.forEach((url, idx) => {
        setTimeout(() => { void fetchOneDrawerPreviewRef.current(url); }, idx * 150);
      });
    }

    if (idsToReview.length > 0) {
      setSessionIds(idsToReview);
      setReviewIndex(0);
      setMediaIndex(0);
      setTimeout(() => setReviewOpen(true), 120);
    }
  }, [bulkPasteSummary.finalUrls, onApplySchedule, scheduleChoice, setItems]);

  // Bấm "Áp dụng tạo N bài" hoặc "Tạo & Duyệt nhanh" ở Tab 2 (Tự soạn bài & ảnh)
  const handleApplyBulkManualPosts = useCallback((
    manualPosts: Array<{ content: string; mediaUrls: string[]; mediaKinds?: ('image' | 'video')[] }>,
    andOpenSwipe = false
  ) => {
    if (!manualPosts || manualPosts.length === 0) return;
    const newItems: GraphLinkItem[] = manualPosts.map((post) => ({
      id: makeId(),
      url: '',
      inputType: 'MANUAL',
      status: 'ready',
      caption: post.content.trim(),
      original: post.content.trim(),
      author: 'Tự soạn',
      media: toGraphMedia(post.mediaUrls, post.mediaKinds),
      approved: !andOpenSwipe,
      decision: andOpenSwipe ? undefined : 'KEEP',
    }));

    setItems((current) => [...current, ...newItems]);
    onApplySchedule?.(scheduleChoice);
    setDrawerOpen(false);
    message.success(`Đã thêm ${newItems.length} bài tự soạn`);

    if (andOpenSwipe) {
      setSessionIds(newItems.map((i) => i.id));
      setReviewIndex(0);
      setMediaIndex(0);
      setTimeout(() => setReviewOpen(true), 120);
    }
  }, [message, onApplySchedule, scheduleChoice, setItems]);

  // Bài từ các công cụ cào (báo, group): đã chọn ở đó thì coi như đã giữ, trừ khi muốn duyệt từng bài.
  // Video quét từ group mới chỉ có ảnh bìa thì cào lại link để lấy video thật.
  const addScraped = useCallback((rows: ScrapedRow[], review: boolean) => {
    const have = new Set(itemsRef.current.map((i) => i.url).filter(Boolean));
    const fresh = rows.filter((row) => row.url && !have.has(row.url) && have.add(row.url));
    if (fresh.length < rows.length) message.info(`Bỏ qua ${rows.length - fresh.length} bài đã có trong danh sách`);
    if (fresh.length === 0) return;
    const refetch: string[] = [];
    const added = fresh.map<GraphLinkItem>(({ url, caption, preview }) => {
      const again = !preview || !!preview.isPlaceholderVideoThumb;
      if (again) refetch.push(url);
      return {
        id: makeId(), url, inputType: 'LINK', status: again ? 'loading' : 'ready', caption, original: caption, author: preview?.author,
        media: again ? [] : toGraphMedia(preview.mediaUrls, preview.mediaKinds), approved: !review, decision: review ? undefined : 'KEEP',
      };
    });
    setItems((current) => [...current, ...added]);
    if (review) {
      setSessionIds(added.map((item) => item.id));
      setReviewIndex(0);
      setMediaIndex(0);
      setTimeout(() => setReviewOpen(true), 120);
    } else message.success(`Đã thêm ${added.length} bài`);
    const run = async () => { for (let url = refetch.shift(); url; url = refetch.shift()) await fetchOneDrawerPreviewRef.current(url); };
    for (let i = 0; i < 4; i += 1) void run();
  }, [message, setItems]);

  const addTextPosts = useCallback((posts: TextBulkPost[]) => {
    setItems((current) => [...current, ...posts.map<GraphLinkItem>((post) => ({
      id: makeId(), url: '', inputType: 'MANUAL', status: 'ready', caption: post.text, original: post.text,
      media: post.imageUrl ? [{ url: post.imageUrl, kind: 'image' }] : [], approved: true, decision: 'KEEP',
    }))]);
    const coloured = posts.filter((post) => post.colorBackgroundPreset && !post.imageUrl).length;
    if (coloured) message.info(`Graph API không có phông nền màu, ${coloured} bài sẽ đăng dạng chữ thường. Muốn có nền thì chọn Ảnh chữ.`, 7);
  }, [message, setItems]);

  // ---- Dữ liệu cho SwipeReviewModal ----
  const swipeSource = useMemo(() => sessionIds
    .map((id) => items.find((item) => item.id === id))
    .filter((item): item is GraphLinkItem => !!item && item.status !== 'error'), [sessionIds, items]);
  const swipeItems = useMemo<PostLinkItem[]>(() => swipeSource.map((item) => ({
    id: swipeId(item),
    url: item.url,
    inputType: item.inputType || 'LINK',
    isNow: false,
    scheduledAt: dayjs(),
  })), [swipeSource]);
  const swipeDecisions = useMemo(() => {
    const out: Record<string, 'KEEP' | 'REJECT'> = {};
    swipeSource.forEach((item) => { if (item.decision) out[swipeId(item)] = item.decision; });
    return out;
  }, [swipeSource]);
  const activeSource = swipeSource[reviewIndex];
  const activeMedia = activeSource?.media || [];
  const activePreview: ItemPreview = {
    loading: activeSource?.status === 'loading',
    caption: activeSource?.original || '',
    author: activeSource?.author,
    mediaUrls: activeMedia.map((m) => displaySrc(m.url)),
    mediaKinds: activeMedia.map((m) => m.kind),
  };
  const itemBySwipeId = (id: string) => swipeSource.find((item) => swipeId(item) === id);

  function handleSwipeDecision(decision: 'KEEP' | 'REJECT') {
    if (!activeSource) return;
    updateItem(activeSource.id, { decision, approved: decision === 'KEEP' });
    setReviewIndex((index) => index + 1);
    setMediaIndex(0);
  }

  function finishReview() {
    setItems((list) => list.filter((item) => item.decision !== 'REJECT'));
    setReviewOpen(false);
    setSessionIds([]);
    setReviewIndex(0);
    setMediaIndex(0);
  }

  const setReviewOpenProxy: React.Dispatch<React.SetStateAction<boolean>> = (value) => {
    const next = typeof value === 'function' ? value(reviewOpenRef.current) : value;
    if (next) setReviewOpen(true);
    else finishReview();
  };

  function openReview(onlyUndecided = true) {
    const queue = items
      .filter((item) => item.status !== 'error' && (!onlyUndecided || !item.decision))
      .map((item) => item.id);
    if (queue.length === 0) return;
    setSessionIds(queue);
    setReviewIndex(0);
    setMediaIndex(0);
    setReviewOpen(true);
  }

  function applyPrompt() {
    if (!prompt) return;
    const target = items.find((item) => item.id === prompt.itemId);
    const value = prompt.value.trim();
    if (target && value) {
      let caption = target.caption;
      if (prompt.kind === 'cre') {
        caption = replaceOrAppendCreditText(caption, value);
      } else {
        const tags = value.split(/[\s,]+/).filter(Boolean).map((tag) => (tag.startsWith('#') ? tag : `#${tag}`)).join(' ');
        caption = caption.trim() ? `${caption.trim()}\n\n${tags}` : tags;
      }
      updateItem(target.id, { caption, rev: (target.rev || 0) + 1 });
    }
    setPrompt(null);
  }

  async function retryItem(item: GraphLinkItem) {
    if (!item.url) return;
    updateItem(item.id, { status: 'loading', error: undefined });
    setBulkDrawerPreviews((prev) => {
      const next = { ...prev };
      delete next[item.url];
      return next;
    });
    await fetchOneDrawerPreview(item.url);
  }

  const kept = items.filter((item) => item.decision === 'KEEP' && item.status !== 'error');
  const undecided = items.filter((item) => !item.decision && item.status !== 'error').length;
  const failedItems = items.filter((item) => item.status === 'error');

  return (
    <div className="graph-link-import">
      <button type="button" className="add-links-tile" disabled={disabled} onClick={() => setDrawerOpen(true)}>
        <span className="add-links-tile-icon"><PlusOutlined /></span>
        <span className="add-links-tile-text">
          <strong>{bulkPasteSummary.finalUrls.length > 0 ? `Dán link bài viết · ${bulkPasteSummary.finalUrls.length} link đang chờ` : 'Dán link bài viết'}</strong>
          <small>Facebook, Threads, TikTok, Reels</small>
        </span>
      </button>

      <div className="quick-sources-toolbar">
        <span className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5 mr-1"><ThunderboltOutlined className="text-sky-400" />Nguồn cào khác:</span>
        <button type="button" disabled={disabled} className="quick-source-chip quick-source-chip-news" onClick={() => sourcesRef.current?.open('NEWS')}><FileTextOutlined /><span>Cào báo & tin tức</span></button>
        <button type="button" disabled={disabled} className="quick-source-chip" onClick={() => setTextBulkOpen(true)}><FontSizeOutlined /><span>Dán nhiều bài chữ</span></button>
        <button type="button" disabled={disabled} className="quick-source-chip quick-source-chip-group" onClick={() => sourcesRef.current?.open('GROUP')}><TeamOutlined /><span>Quét bài Group FB</span></button>
        <button type="button" disabled={disabled} className="quick-source-chip quick-source-chip-tiktok" onClick={() => sourcesRef.current?.open('TIKTOK')}><FireOutlined /><span>Săn kênh TikTok</span></button>
      </div>
      <ScrapeSources ref={sourcesRef} setBulkText={setBulkText} setBulkPreviews={setBulkDrawerPreviews} setBulkOpen={setDrawerOpen} onRows={addScraped} />
      {textBulkOpen && <Suspense fallback={null}><TextBulkModal open onClose={() => setTextBulkOpen(false)} onCreate={addTextPosts} /></Suspense>}

      {items.length > 0 && <div className="graph-link-actionbar">
        {items.length > 0 && (
          <Button
            icon={<FireOutlined />}
            disabled={disabled}
            onClick={() => openReview(undecided > 0)}
          >
            {undecided > 0 ? `Duyệt Tinder (${undecided})` : `Duyệt lại (${items.length})`}
          </Button>
        )}
        {items.length > 0 && (
          <span className="graph-link-summary">
            Đã giữ <b>{kept.length}</b>/{items.length}
            {failedItems.length > 0 && <> · <em>{failedItems.length} lỗi</em></>}
          </span>
        )}
        {failedItems.length > 0 && (
          <Button size="small" disabled={disabled} onClick={() => setItems((list) => list.filter((item) => item.status !== 'error'))}>
            Bỏ lỗi
          </Button>
        )}
        {items.length > 0 && (
          <Popconfirm
            title="Xoá toàn bộ bài?"
            okText="Xoá"
            cancelText="Không"
            onConfirm={() => { setItems([]); setBulkText(''); setBulkFailedLinks([]); }}
          >
            <Button size="small" disabled={disabled}>Xoá hết</Button>
          </Popconfirm>
        )}
      </div>}

      {items.length > 0 && (
        <div className="graph-link-list">
            {items.map((item, index) => (
              <div
                key={item.id}
                className={`graph-link-item${item.approved ? ' is-approved' : ''}${item.status === 'error' ? ' is-error' : ''}`}
              >
                <div className="graph-link-item-head">
                  <span className="graph-link-index">{index + 1}</span>
                  {item.url ? (
                    <a href={item.url} target="_blank" rel="noreferrer" title="Mở bài gốc để so sánh">
                      {shortLink(item.url)} <ExportOutlined />
                    </a>
                  ) : (
                    <span className="graph-link-manual-label">Bài tự soạn</span>
                  )}
                  {item.status === 'loading' && <Tag icon={<LoadingOutlined />}>Đang cào</Tag>}
                  {item.status === 'error' && <Tag color="error">Lỗi</Tag>}
                  {item.status === 'ready' && (item.approved ? <Tag color="success">Đã giữ</Tag> : <Tag>Chưa duyệt</Tag>)}
                </div>

                {item.status === 'error' && <p className="graph-link-error">{item.error}</p>}
                {!!item.sentTo?.length && <small className="graph-link-note">{`Đã gửi lên ${item.sentTo.length} Trang, gửi lại sẽ bỏ qua các Trang này`}</small>}

                {item.status === 'ready' && (
                  <>
                    {item.media.length > 0 && (
                      <div className="graph-link-media">
                        {item.media.map((media, mediaIdx) => (
                          <div key={`${media.url}-${mediaIdx}`} className="graph-link-thumb">
                            {media.kind === 'video'
                              ? <video src={displaySrc(media.url)} muted preload="metadata" controls />
                              : <img src={displaySrc(media.url)} alt="" referrerPolicy="no-referrer" loading="lazy" />}
                            <Tooltip title="Bỏ media này">
                              <button
                                type="button"
                                disabled={disabled}
                                onClick={() => updateItem(item.id, { media: item.media.filter((_, i) => i !== mediaIdx) })}
                              >
                                <CloseOutlined />
                              </button>
                            </Tooltip>
                          </div>
                        ))}
                      </div>
                    )}
                    <small className="graph-link-note">{mediaNote(item)}</small>
                    <Input.TextArea
                      value={item.caption}
                      disabled={disabled}
                      autoSize={{ minRows: 2, maxRows: 8 }}
                      onChange={(event) => updateItem(item.id, { caption: event.target.value })}
                      placeholder="Nội dung bài đăng"
                    />
                  </>
                )}

                <div className="graph-link-actions">
                  {item.status === 'ready' && (
                    <Button
                      size="small"
                      type={item.approved ? 'default' : 'primary'}
                      disabled={disabled || (!item.caption.trim() && item.media.length === 0)}
                      onClick={() => updateItem(item.id, {
                        approved: !item.approved,
                        decision: !item.approved ? 'KEEP' : undefined,
                      })}
                    >
                      {item.approved ? 'Bỏ giữ' : 'Giữ bài'}
                    </Button>
                  )}
                  {item.url && (
                    <Button size="small" icon={<ReloadOutlined />} disabled={disabled || item.status === 'loading'} onClick={() => void retryItem(item)}>
                      Cào lại
                    </Button>
                  )}
                  <Button size="small" icon={<DeleteOutlined />} disabled={disabled} onClick={() => setItems((list) => list.filter((row) => row.id !== item.id))}>
                    Xoá
                  </Button>
                </div>
              </div>
            ))}
          </div>
      )}

      {drawerOpen && (
        <Suspense fallback={null}>
          <BulkPasteDrawer
            bulkModalVisible={drawerOpen}
            setBulkModalVisible={setDrawerOpen}
            hideTwoViasOption
            previewPageName={previewPageName}
            bulkText={bulkText}
            setBulkText={setBulkText}
            bulkPasteSummary={bulkPasteSummary}
            bulkScrapeStats={bulkScrapeStats}
            bulkFailedLinks={bulkFailedLinks}
            retryFailedLink={retryFailedLink}
            handleApplyAndOpenSwipeReview={handleApplyAndOpenSwipeReview}
            handleApplyBulkManualPosts={handleApplyBulkManualPosts}
            scheduleChoice={scheduleChoice}
            setScheduleChoice={setScheduleChoice}
          />
        </Suspense>
      )}

      {reviewOpen && (
        <Suspense fallback={null}>
          <SwipeReviewModal
            isMediaVideo={isMediaVideo}
            setMediaViewer={setMediaViewer as React.Dispatch<React.SetStateAction<{ url: string; kind: 'video' | 'image'; title?: string }>>}
            swipeReviewOpen={reviewOpen}
            setSwipeReviewOpen={setReviewOpenProxy}
            swipeReviewIndex={reviewIndex}
            setSwipeReviewIndex={setReviewIndex}
            swipeMediaIndex={mediaIndex}
            setSwipeMediaIndex={setMediaIndex}
            swipeDecisions={swipeDecisions}
            swipeReviewItems={swipeItems}
            activeSwipeItem={swipeItems[reviewIndex]}
            activeSwipePreview={activePreview}
            activeSwipeMediaUrls={activePreview.mediaUrls || []}
            activeSwipeMediaKinds={activePreview.mediaKinds || []}
            activeSwipeCaption={activeSource?.caption || ''}
            handleSwipeDecision={handleSwipeDecision}
            handleSwipeCaptionChange={(caption) => { if (activeSource) updateItem(activeSource.id, { caption }); }}
            handleApplySwipeReview={finishReview}
            replaceOrAppendCreditText={replaceOrAppendCreditText}
            openCustomCreModal={(id) => {
              const found = id && itemBySwipeId(id);
              if (found) setPrompt({ kind: 'cre', itemId: found.id, value: '' });
            }}
            openHashtagModal={(id) => {
              const found = id && itemBySwipeId(id);
              if (found) setPrompt({ kind: 'hashtag', itemId: found.id, value: '' });
            }}
            onRemoveMedia={(id, idx) => {
              const found = itemBySwipeId(id);
              if (found) updateItem(found.id, { media: found.media.filter((_, i) => i !== idx) });
            }}
            shortcutsPaused={!!prompt || !!mediaViewer}
          />
        </Suspense>
      )}

      <Modal
        open={!!prompt}
        title={prompt?.kind === 'cre' ? 'Chèn Cre tuỳ chỉnh' : 'Chèn Hashtag'}
        okText="Chèn"
        cancelText="Huỷ"
        onOk={applyPrompt}
        onCancel={() => setPrompt(null)}
        destroyOnHidden
      >
        <Input
          autoFocus
          value={prompt?.value || ''}
          onChange={(event) => setPrompt((current) => (current ? { ...current, value: event.target.value } : current))}
          onPressEnter={applyPrompt}
          placeholder={prompt?.kind === 'cre' ? 'Tên nguồn, ví dụ: Beatvn' : '#tintuc #hot hoặc tintuc, hot'}
        />
      </Modal>

      <Modal
        open={!!mediaViewer}
        onCancel={() => setMediaViewer(null)}
        footer={null}
        centered
        title={mediaViewer?.title || 'Xem media'}
        className="poster-media-viewer-modal"
        destroyOnHidden
      >
        <div className="poster-media-viewer-stage">
          {mediaViewer?.kind === 'video'
            ? <video src={mediaViewer.url} controls autoPlay playsInline />
            : mediaViewer ? <img src={mediaViewer.url} alt={mediaViewer.title || 'Media'} referrerPolicy="no-referrer" /> : null}
        </div>
      </Modal>
    </div>
  );
}
