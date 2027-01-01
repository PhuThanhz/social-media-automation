import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import TrendBadge from '../../components/common/TrendBadge';
import { computeTrend, type Trend, type TrendInput } from '../../utils/trendScore';
import { pickWorthPosting, sourceBaselines, type HotInfo } from '../../utils/pickScore';
import { useNavigate } from 'react-router-dom';
import { Button, Checkbox, Dropdown, Empty, Input, Modal, Popconfirm, Popover, Select, Spin, Switch, Tooltip, message } from 'antd';
import {
  ArrowRightOutlined,
  FilterOutlined,
  CloseOutlined,
  CommentOutlined,
  CopyOutlined,
  CompassOutlined,
  DeleteOutlined,
  EllipsisOutlined,
  ExportOutlined,
  HeartFilled,
  PictureOutlined,
  PlayCircleFilled,
  PlusOutlined,
  ReloadOutlined,
  RightOutlined,
  SearchOutlined,
  SettingOutlined,
  ShareAltOutlined,
  ThunderboltOutlined,
  LoadingOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/vi';
import api from '../../config/axios';
import { runtime } from '../../config/runtime';
import AppTabs from '../../components/common/AppTabs';
import type { ScheduleHandoff } from '../GraphApiScheduler';
import GraphWallSwitch from '../../components/common/GraphWallSwitch';
import ScheduleChoice from '../../components/common/ScheduleChoice';
import { schedulePayload, type ScheduleValue } from '../../components/common/postingSchedule';
import { NEWS_AREAS, NEWS_FEEDS, feedName, type NewsArea } from './newsFeeds';
import { OLD_PROVINCES, PROVINCES, PROVINCE_REGIONS, provinceBodies, provinceKeywordQueries, provinceKeywords, type ProvinceRegion } from './provinceSources';
import SourceLogo, { sourceKindLabel } from './SourceLogo';
import ContinuousSources, { isKeywordSource, machineOn } from './ContinuousSources';
import SwipeReview, { type SwipePost } from './SwipeReview';
import { groupSameTitle, mergeInbox, newestFoundAt, shiftServerTime, type InboxChanges } from './inboxSync';
import HotNewsView, { type HotEvent } from './HotNewsView';
import { isTauri } from '../../services/license.service';
import { setKeepAwake } from '../../services/keepAwake';
import { stripSourceHashtags } from '../../utils/scrapedCaption';
import { DEFAULT_REVIEW_LIMIT, buildReviewDeck, type ReviewMedia } from '../../utils/reviewDeck';
import { getStoredGeminiKeys } from '../../components/modals/AiSettingsModal';

dayjs.extend(relativeTime);

/* ──────────────────────────── Kiểu dữ liệu ──────────────────────────── */

interface InboxPost {
  inboxId: number;
  url: string;
  caption?: string;
  /** Bài báo đã cào sẵn toàn văn lúc quét (máy chủ) */
  content?: string;
  /** Bản lite không kèm toàn văn — chỉ có độ dài; mở bài mới tải (/inbox/{id}/content) */
  contentLen?: number;
  sapo?: string;
  fullText?: boolean;
  wordCount?: number;
  author?: string;
  sourceGroup?: string;
  sourceId?: number | null;
  laneId?: number | null;
  images?: string[];
  previewCover?: string;
  mediaType?: 'IMAGE' | 'VIDEO' | 'TEXT' | string;
  mediaCount?: number;
  reactions?: number;
  comments?: number;
  shares?: number;
  foundAt?: string;
  postedAt?: string | null;
  postedTime?: string;
  /** Lúc đo số liệu tương tác (lần quét gần nhất thấy bài) */
  statsAt?: string;
  matchedKeyword?: string;
  /** NEWS = bài báo từ RSS */
  kind?: string;
  title?: string;
  /** Tiêu đề đã dịch sang tiếng Việt (bài nước ngoài) */
  titleVi?: string;
  /** Tóm tắt AI đã lưu trên máy chủ */
  aiSummary?: { gist: string; points: string[] };
  videoUrl?: string;
  /** Kho link: link gửi từ Telegram / dán tay để dành dùng sau (mục "Từ Telegram") */
  fromTelegram?: boolean;
  tgBatchId?: string;
  tgBatchAt?: string;
  tgIndex?: number;
  /** Kho chỉ giữ link (IDLE) → bấm Lấy nội dung: PENDING → OK / FAILED */
  fetchState?: 'PENDING' | 'OK' | 'FAILED' | string;
  fetchError?: string;
}

/** Một đợt link gửi vào kho (GET /viral-sources/telegram-batches). */
interface TgBatch {
  batchId: string;
  at?: string;
  laneName?: string | null;
  total: number;
  unused: number;
  /** Chưa lấy nội dung (chỉ giữ link) */
  idle: number;
  pending: number;
  failed: number;
}

interface Source {
  id: number;
  name: string;
  url: string;
  type: 'GROUP' | 'PAGE' | 'REDDIT' | string;
  category?: string | null;
  laneId?: number | null;
  logoUrl?: string | null;
  autoScan?: boolean;
  lastScannedAt?: string | null;
  lastScanStatus?: string | null;
  lastScanError?: string | null;
  lastNewCount?: number | null;
  lastReadCount?: number | null;
  lastScanNote?: string | null;
  /** Nguồn cào liên tục: null = không, true = đang cào, false = tạm tắt */
  continuous?: boolean | null;
  /** Độ tin cậy 1-5 do người dùng chấm; null = app tự đoán */
  trust?: number | null;
}

/** Tuyến content — lưu ở backend (/api/content-lanes). */
interface Lane {
  id: number;
  name: string;
  keywords?: string | null;
  targetFanpageId?: string | null;
  targetFanpageName?: string | null;
  studioChannelId?: string | null;
  studioChannelName?: string | null;
  scanIntervalHours?: number | null;
  autoScan: boolean;
  reviewMedia?: ReviewMedia;
  keywordMinLikes?: number | null;
  reviewLimit?: number | null;
  lastScanAt?: string | null;
}

interface AutoScanState {
  enabled: boolean;
  intervalHours: number;
  nextRunAt?: string | null;
  running?: boolean;
  currentSource?: string | null;
  newCount?: number;
  /** Nguồn cào liên tục: nhịp quét theo phút (0 = tắt) — vòng riêng, không chờ lịch chung */
  targetMinutes?: number;
  targetParallel?: number;
  targetNicks?: number;
  targetCount?: number;
  targetRunning?: boolean;
  targetNextRunAt?: string | null;
  targetLastRunAt?: string | null;
  targetCurrentSource?: string | null;
  targetLastDurationSec?: number;
  targetSecPerSource?: number;
  targetWaiting?: number;
  nickOpensPerHour?: number;
  /** Công tắc của máy này: false = dừng mọi vòng tự lấy bài */
  machineEnabled?: boolean;
  keywordRunning?: boolean;
  peekMinutes?: number;
  peekIds?: number[];
  /** Lần gần nhất vòng ngó lấy được bài mới */
  peekAddedAt?: string | null;
  keywordPausedUntil?: string | null;
}

const TARGET_SCAN_OPTIONS = [
  { value: 0, label: 'Tắt' },
  { value: 15, label: 'Mỗi 15 phút' },
  { value: 30, label: 'Mỗi 30 phút' },
  { value: 60, label: 'Mỗi 1 giờ' },
];

interface Connection {
  id: number;
  pageName: string;
  platform: string;
  accountType: string;
  platformAccountId: string;
  paused?: boolean | null;
  graphPosting?: boolean | null;
}

interface StudioChannel {
  id: string;
  name: string;
}

type MediaFilter = 'ALL' | 'ARTICLE' | 'IMAGE' | 'VIDEO' | 'TEXT';
/** PICK = Đáng đăng: mỗi tuyến một danh sách ngắn kèm lý do. */
type SortBy = 'PICK' | 'TRENDING' | 'VIRAL' | 'NEW';
type TimeFilter = 'ALL' | '1' | '3' | '7';

const NO_LANE = 'NONE';
/** Mỗi lần bày thêm ngần này thẻ; cuộn gần cuối thì tự bày tiếp */
const PAGE_SIZE = 24;

type OriginFilter = 'ALL' | 'VN' | 'FOREIGN';

/* ── Độ tin cậy nguồn 1-5: nguồn tin cậy cao → bài xếp trên khi xếp "Viral nhất" ── */
const TOP_OUTLETS = /(vnexpress|tuoitre|thanhnien|dantri|vietnamnet|vov\.vn|nhandan|baochinhphu|vtv\.vn|bbc\.|nytimes|reuters|apnews|cnn\.com|bloomberg|nikkei|technologyreview|openai\.com|deepmind|blog\.google)/i;
const TRUST_LABELS: Record<number, string> = { 5: 'Rất tin cậy', 4: 'Tin cậy', 3: 'Bình thường', 2: 'Ít tin cậy', 1: 'Không tin cậy' };
const TRUST_WEIGHT: Record<number, number> = { 1: 0.4, 2: 0.7, 3: 1, 4: 1.4, 5: 2 };
/** Nhóm loại nguồn cho danh sách bên trái (thứ tự = thứ tự hiển thị) */
const SOURCE_GROUP_ORDER = ['Facebook', 'Tin theo từ khoá', 'Báo trong nước', 'Page công an, báo tỉnh', 'Threads', 'TikTok', 'YouTube', 'Instagram', 'Báo nước ngoài', 'Reddit'];
/** Page tỉnh thành có sẵn trong danh mục (tên dạng "FB · Công an An Giang"): gom riêng, khỏi lẫn với page người dùng tự thêm */
const PROVINCE_FB = /^FB · /;
const sourceTitle = (name: string) => name.replace(PROVINCE_FB, '');
const sourceGroupOf = (s: { type?: string; url: string; category?: string | null; name?: string; continuous?: boolean | null }) => {
  if (!s.continuous && PROVINCE_FB.test(s.name || '')) return 'Page công an, báo tỉnh';
  const kind = sourceKindLabel(s.type, s.url);
  if (kind === 'Tin theo từ khoá' || kind === 'Xu hướng Google') return 'Tin theo từ khoá';
  if (kind === 'Fanpage' || kind === 'Group' || kind === 'Facebook') return 'Facebook';
  if (kind === 'Báo') return s.category === 'Báo nước ngoài' ? 'Báo nước ngoài' : 'Báo trong nước';
  return kind;
};
const groupRank = (k: string) => {
  const i = SOURCE_GROUP_ORDER.indexOf(k);
  return i < 0 ? SOURCE_GROUP_ORDER.length : i;
};
/** RETRY = lỗi tạm (mạng / worker bận), app tự thử lại → không tính là nguồn lỗi */
const isSourceErr = (s: { lastScanStatus?: string | null }) => !!s.lastScanStatus && s.lastScanStatus !== 'OK' && s.lastScanStatus !== 'RETRY';
/** Chưa chấm thì đoán: báo lớn 5, báo RSS khác 4, còn lại (fanpage, group, Threads, tin theo từ khoá…) 3 */
const trustOfSource = (s?: { trust?: number | null; url?: string; type?: string } | null) => {
  if (!s) return 3;
  if (s.trust) return s.trust;
  const url = s.url || '';
  if (TOP_OUTLETS.test(url)) return 5;
  if (s.type === 'RSS' && !/:1200\b|rsshub/i.test(url)) return 4;
  return 3;
};
const VN_CHARS = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;
/** Dòng tiêu đề gốc của bài (tiêu đề báo, hoặc dòng đầu caption) */
const inboxIdOf = (p: InboxPost) => p.inboxId;
const headlineOf = (p: { title?: string; caption?: string }) => p.title || (p.caption || '').split('\n').find((l) => l.trim()) || '';
/** Chữ có ít nhất 3 từ Latin mà không có dấu tiếng Việt → bài nước ngoài */
const looksForeign = (text: string) => !VN_CHARS.test(text) && (text.match(/[a-z]{2,}/gi) || []).length >= 3;

/* ── Chuyển tuyến tạm của Bước 1 (localStorage + nhãn nguồn) lên backend, chỉ chạy 1 lần ── */
const OLD_LANES_KEY = 'viralHub.lanes';
const OLD_SOURCE_LANE_KEY = 'viralHub.sourceLane';
const MIGRATED_KEY = 'viralHub.lanesMigrated';
const CATEGORY_NAMES: Record<string, string> = { PHIM: 'Phim', PETS: 'Thú cưng', FOOD: 'Ẩm thực', GENERAL: 'Tổng hợp' };
const STUDIO_CHANNELS_KEY = 'newsCardStudio.customFrames.v1';

// Một lần chuyển dữ liệu cho cả phiên (StrictMode gắn component 2 lần → không được gửi import 2 lần)
let migrationOnce: Promise<Lane[] | null> | null = null;

const readJson = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};

const fmt = (n?: number) => {
  const v = n || 0;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(v);
};

// Ảnh đã lưu trên máy chủ ("/uploads/viral/…") → ghép địa chỉ backend
const mediaUrl = (u?: string) => (u && u.startsWith('/uploads/') ? `${runtime.backendBase}${u}` : u || '');
/**
 * Tải hộp bài (bản gọn). Mặc định chỉ bài 7 ngày gần đây; gom các lần gọi trùng lúc (React dev chạy effect 2 lần,
 * tải lại sau khi thêm nguồn…) thành 1 request — mỗi lần tải vài MB nên tải trùng làm trang khựng.
 */
let inboxInflight: { key: string; promise: Promise<{ data: unknown }> } | null = null;
const fetchInbox = (days: number | null) => {
  const key = String(days);
  if (inboxInflight && inboxInflight.key === key) return inboxInflight.promise;
  const promise = api.get('/viral-sources/inbox', { params: { lite: true, ...(days ? { days } : {}) } }).finally(() => {
    if (inboxInflight?.promise === promise) inboxInflight = null;
  });
  inboxInflight = { key, promise };
  return promise;
};

/** Lần đầu mở trang chỉ chờ bài của ngần này ngày. */
const FIRST_DAYS = 1;

const withMedia = (p: InboxPost): InboxPost => ({
  ...p,
  // Hashtag của kênh nguồn không bày ra, cũng không mang theo khi đăng
  caption: p.caption && stripSourceHashtags(p.caption),
  title: p.title && stripSourceHashtags(p.title),
  // Bản gọn (lite) bỏ ảnh bìa khi trùng ảnh đầu → lấy lại từ images
  previewCover: p.previewCover || p.images?.[0] ? mediaUrl(p.previewCover || p.images?.[0]) : undefined,
  images: p.images?.map((u) => mediaUrl(u)),
});

type AddKind = 'NEWS' | 'PROVINCE' | 'NEWS_SEARCH' | 'THREADS' | 'YOUTUBE' | 'TIKTOK' | 'INSTAGRAM' | 'TELEGRAM' | 'REDDIT' | 'FB_FREE' | 'FACEBOOK' | 'WEB';
/** Nhãn thẻ bài không có số tương tác (báo, YouTube, bài qua RSSHub). */
const KIND_BADGE: Record<string, string> = { NEWS: 'Báo', YOUTUBE: 'YouTube', TIKTOK: 'TikTok', INSTAGRAM: 'Instagram', TELEGRAM: 'Telegram', FACEBOOK: 'Facebook', THREADS: 'Threads', X: 'X', WEB: 'Web' };
/** Loại nguồn đi qua RSSHub tự host (miễn phí, không cần nick) → platform gửi cho backend. */
const HUB_PLATFORM: Partial<Record<AddKind, string>> = { TIKTOK: 'TIKTOK', INSTAGRAM: 'INSTAGRAM', TELEGRAM: 'TELEGRAM', FB_FREE: 'FACEBOOK' };
const KIND_DOMAIN: Partial<Record<AddKind, string>> = { THREADS: 'threads.net', YOUTUBE: 'youtube.com', TIKTOK: 'tiktok.com', INSTAGRAM: 'instagram.com', TELEGRAM: 'telegram.org', REDDIT: 'reddit.com', FB_FREE: 'facebook.com', FACEBOOK: 'facebook.com', NEWS_SEARCH: 'bing.com' };
const ADD_KINDS: { value: AddKind; label: string; placeholder?: string; hint?: string }[] = [
  { value: 'NEWS', label: 'Báo' },
  { value: 'PROVINCE', label: 'Tỉnh thành' },
  { value: 'THREADS', label: 'Threads', placeholder: '@tentaikhoan, link threads.net/@… hoặc từ khoá', hint: 'Quét bằng worker (không cần nick Threads). Tốn worker hơn báo, nên đặt lịch thưa.' },
  { value: 'YOUTUBE', label: 'YouTube', placeholder: 'Link kênh: youtube.com/@tenkenh', hint: 'Tự lấy tên + ảnh đại diện kênh, video mới vào hộp. Miễn phí.' },
  { value: 'TIKTOK', label: 'TikTok', placeholder: '@tenkenh hoặc link tiktok.com/@…', hint: 'Video mới của kênh (ảnh bìa + caption). Miễn phí, không cần nick.' },
  { value: 'INSTAGRAM', label: 'Instagram', placeholder: '@taikhoan hoặc link instagram.com/…', hint: 'Bài mới của tài khoản công khai. Miễn phí, không cần nick.' },
  { value: 'TELEGRAM', label: 'Telegram', placeholder: '@kenh hoặc link t.me/…', hint: 'Kênh công khai (xem được ở t.me/s/tênkênh). Miễn phí.' },
  { value: 'REDDIT', label: 'Reddit', placeholder: 'r/tênsubreddit hoặc từ khoá', hint: 'Cần kết nối Reddit một lần ở tab Kho nguồn.' },
  { value: 'FB_FREE', label: 'Facebook miễn phí', placeholder: 'Link fanpage hoặc group công khai', hint: 'Không tốn nick/worker, lấy bài mới ngay. Không có số like/share nên không xếp được theo độ viral.' },
  { value: 'FACEBOOK', label: 'Facebook (nick)', placeholder: 'Link group hoặc fanpage', hint: 'Quét bằng worker + nick cookie, có số like/share để lọc bài viral. Tốn nhất, quét theo lịch.' },
  { value: 'WEB', label: 'Trang web', placeholder: 'Link trang chủ (https://genk.vn) hoặc link RSS', hint: 'Tự dò link RSS của trang. Miễn phí.' },
];

const coverOf = (p: InboxPost) => p.previewCover || p.images?.[0] || '';
/** Bài trong hộp: số liệu đo lúc quét (foundAt), giờ đăng postedAt hoặc nhãn "2 giờ". */
const trendInputOf = (p: InboxPost): TrendInput => ({
  reactions: p.reactions,
  comments: p.comments,
  shares: p.shares,
  // Máy chủ thật ra trả mốc số mili-giây dù kiểu ghi string — trendScore nhận cả hai
  postedAt: p.postedAt || undefined,
  postedTime: p.postedTime,
  statsAt: p.statsAt || p.foundAt,
});
const viralOf = (p: InboxPost) => (p.reactions || 0) + (p.comments || 0) * 2 + (p.shares || 0) * 3;
/** Mốc thời gian dùng để xếp "Mới nhất": giờ bài đăng (nếu hợp lệ), không thì lúc tìm thấy. */
const timeOf = (p: InboxPost) => {
  const found = p.foundAt ? dayjs(p.foundAt).valueOf() : 0;
  const posted = p.postedAt && dayjs(p.postedAt).year() >= 2000 ? dayjs(p.postedAt).valueOf() : 0;
  // Giờ đăng không thể sau lúc tìm thấy (báo ghi sai múi giờ) → lấy mốc nhỏ hơn
  return posted && found ? Math.min(posted, found) : posted || found;
};
const isFuture = (t: string | number) => dayjs(t).valueOf() > Date.now() + 10 * 60_000;
const whenOf = (p: InboxPost) => {
  // Bỏ ngày đăng sai (VD năm 0026 do báo ghi năm 2 chữ số) → dùng lúc tìm thấy
  // hoặc giờ ở tương lai (báo ghi sai múi giờ)
  const posted = p.postedAt && dayjs(p.postedAt).year() >= 2000 && !isFuture(p.postedAt) ? p.postedAt : null;
  const t = posted || p.foundAt;
  return t ? dayjs(t).locale('vi').fromNow() : p.postedTime || '';
};
const laneKey = (id?: number | null) => (id ? String(id) : NO_LANE);
/** Bài đã bấm lấy đi đăng: nhớ trên máy 14 ngày để không lấy nhầm lần hai trong lúc chưa lên lịch xong. */
const TAKEN_KEY = 'viralHub.taken';
const TAKEN_DAYS = 14;
const loadTaken = (): Map<number, number> => {
  try {
    const rows = JSON.parse(localStorage.getItem(TAKEN_KEY) || '[]') as [number, number][];
    return new Map(rows.filter(([, at]) => Date.now() - at < TAKEN_DAYS * 86_400_000));
  } catch {
    return new Map();
  }
};
const takenText = (at: number) => `Đã lấy ${dayjs(at).format(dayjs(at).isSame(dayjs(), 'day') ? 'HH:mm' : 'DD/MM HH:mm')}`;

interface CardActions { open: (id: number) => void; toggle: (id: number) => void; broken: (url: string) => void }

/** Thẻ bài trong lưới. memo: bấm một thẻ hay gõ tìm thì chỉ thẻ thật sự đổi mới vẽ lại. */
const PostCard = memo(function PostCard({ p, source, cover, isActive, isChecked, takenAt, reason, byKeyword, dupCount, dupNames, actions }: {
  p: InboxPost; source?: Source; cover: string; isActive: boolean; isChecked: boolean; takenAt?: number; reason?: string;
  byKeyword: boolean; dupCount: number; dupNames: string; actions: CardActions;
}) {
  return (
    <article
      data-id={p.inboxId}
      className={`ch-card ${isActive ? 'is-active' : ''} ${isChecked ? 'is-checked' : ''} ${takenAt ? 'is-taken' : ''}`}
      onClick={() => actions.open(p.inboxId)}
    >
      <div className="ch-card-media">
        {cover ? (
          <img src={cover} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => actions.broken(cover)} />
        ) : p.fromTelegram && p.fetchState === 'PENDING' ? (
          <div className="ch-card-text tg-state"><LoadingOutlined /> Đang lấy nội dung…</div>
        ) : p.fromTelegram && (!p.fetchState || p.fetchState === 'IDLE') && !p.caption ? (
          <div className="ch-card-text tg-state">Chưa lấy nội dung — chỉ giữ link</div>
        ) : p.fromTelegram && p.fetchState === 'FAILED' && !p.caption ? (
          <div className="ch-card-text tg-state is-failed">Chưa lấy được nội dung{p.fetchError ? `: ${p.fetchError}` : ''}</div>
        ) : (
          <div className="ch-card-text">{(p.caption || '').slice(0, 160)}</div>
        )}
        {p.mediaType === 'VIDEO' && <PlayCircleFilled className="ch-card-play" />}
        {(p.mediaCount || p.images?.length || 0) > 1 && (
          <span className="ch-card-count"><PictureOutlined /> {p.mediaCount || p.images?.length}</span>
        )}
        {!!takenAt && <span className="ch-card-taken">{takenText(takenAt)}</span>}
        <Checkbox
          className="ch-card-check"
          aria-label="Chọn bài này"
          checked={isChecked}
          onClick={(e) => e.stopPropagation()}
          onChange={() => actions.toggle(p.inboxId)}
        />
      </div>
      <div className="ch-card-body">
        {KIND_BADGE[p.kind || ''] && !p.reactions ? (
          <div className="ch-card-stats"><span className="ch-news-badge">{KIND_BADGE[p.kind || '']} · {p.author}</span></div>
        ) : (
          <div className="ch-card-stats">
            <span className="is-like"><HeartFilled /> {fmt(p.reactions)}</span>
            <span><CommentOutlined /> {fmt(p.comments)}</span>
            <span><ShareAltOutlined /> {fmt(p.shares)}</span>
            {!byKeyword && <TrendBadge post={trendInputOf(p)} compact />}
          </div>
        )}
        {p.titleVi ? (
          <Tooltip title={`Bản gốc: ${headlineOf(p)}`} placement="topLeft">
            <p className={`ch-card-caption ${p.kind === 'NEWS' ? 'is-news' : ''}`}>
              <span className="ch-vi-tag">Dịch</span>{p.titleVi}
            </p>
          </Tooltip>
        ) : (
          <p className={`ch-card-caption ${p.kind === 'NEWS' ? 'is-news' : ''}`}>{p.title || p.caption || (p.fromTelegram && p.fetchState !== 'OK' ? p.url : 'Bài không có chữ')}</p>
        )}
        {reason && <p className="ch-card-why">{reason}</p>}
        <div className="ch-card-src">
          <span className="ch-card-srcname">
            <SourceLogo url={source?.url || p.url} type={source?.type} logoUrl={source?.logoUrl} name={source?.name || p.sourceGroup} size={16} />
            <span>{sourceTitle(source?.name || p.sourceGroup || p.author || '') || 'Không rõ nguồn'}</span>
          </span>
          {dupNames && (
            <Tooltip title={`Cùng tiêu đề: ${dupNames}`}>
              <span className="ch-card-dups">+{dupCount} bản trùng</span>
            </Tooltip>
          )}
          <span>{whenOf(p)}</span>
        </div>
      </div>
    </article>
  );
});

const connValue = (c: Connection) => `${c.platformAccountId}:${c.accountType}:${c.id}`;

/** Phân loại thứ người dùng dán vào ô nhập chung. */
const isRssUrl = (s: string) => /^https?:\/\//i.test(s) && /(\.rss$|\/rss\/|\/rss$|\/feed\/?$|\.xml$)/i.test(s);

const isYoutubeChannel = (s: string) => /youtube\.com\/(@|channel\/|c\/|user\/)/i.test(s) && !/\/(watch|shorts)/i.test(s);
// Trang chủ một website (không có đường dẫn bài) → backend tự dò link RSS của trang
const isSiteHome = (s: string) => /^https?:\/\/[^/]+\/?$/i.test(s) && !/facebook\.com|reddit\.com|youtube\.com/i.test(s);

const classifyInput = (raw: string): 'KEYWORD' | 'SOURCE' | 'REDDIT_SOURCE' | 'RSS_SOURCE' | 'YOUTUBE_SOURCE' | 'THREADS_SOURCE' | 'SITE_SOURCE' | 'ARTICLE' => {
  const s = raw.trim();
  if (isRssUrl(s)) return 'RSS_SOURCE';
  if (isYoutubeChannel(s)) return 'YOUTUBE_SOURCE';
  if (/threads\.(net|com)\/@/i.test(s) && !/\/post\//i.test(s)) return 'THREADS_SOURCE';
  if (isSiteHome(s)) return 'SITE_SOURCE';
  if (/^\/?r\/[A-Za-z0-9_]{2,21}\/?$/.test(s)) return 'REDDIT_SOURCE';
  if (!/^https?:\/\//i.test(s) && !/^(www\.)?[a-z0-9-]+\.[a-z]{2,}\//i.test(s)) return 'KEYWORD';
  if (/reddit\.com\/r\/[^/]+\/?(hot|new|top)?\/?$/i.test(s) || /reddit\.com\/search/i.test(s)) return 'REDDIT_SOURCE';
  if (/facebook\.com\//i.test(s)) {
    const isPost = /\/(posts|permalink|videos|reel|photos?|story\.php)|story_fbid|\/p\//i.test(s);
    return isPost ? 'ARTICLE' : 'SOURCE';
  }
  return 'ARTICLE';
};

/* ──────────────────────────── Component ──────────────────────────── */

interface ContentHubProps {
  /** Hàng tab chế độ của trang (đặt trên cùng). */
  modeTabs: ReactNode;
  /** Gõ từ khoá → chuyển sang chế độ săn bài theo từ khoá và chạy luôn. */
  onKeywordHunt: (keyword: string) => void;
  /** "Tìm nguồn mới" → chuyển sang chế độ Khám phá Group với từ khoá gợi ý. */
  onFindSources: (keyword: string) => void;
}

/** Tin xổ số / soi cầu… — máy chủ đã bỏ khi quét, đây ẩn nốt bài cũ còn trong hộp. */
const JUNK_RE = /x[oổ] s[oố]|\bxs(mb|mn|mt|kt|td)\b|vietlott|soi c[aầ]u|l[oô] [dđ][eề]|d[uự] [dđ]o[aá]n x[oổ]|k[eế]t qu[aả] (power|mega)|xo so|xoso/i;
const isJunkPost = (p: InboxPost) =>
  JUNK_RE.test(`${p.title || ''} ${(p.url || '').replace(/-/g, ' ')} ${(p.caption || '').slice(0, 200)}`);

/**
 * Tóm tắt nhanh không cần AI: chấm điểm từng câu theo độ phổ biến của các từ trong bài
 * (câu chứa nhiều từ khoá lặp lại = câu ý chính), lấy 3 câu cao điểm nhất, giữ thứ tự gốc.
 */
const quickSummary = (p: InboxPost): string[] => {
  const raw = p.content || p.caption || '';
  if (raw.length < 300) return [];
  const sapo = (p.sapo || '').trim();
  // Tách theo đoạn trước (bỏ dòng ngắn như tên tác giả / địa danh), rồi tách câu chỉ khi sau dấu chấm là chữ HOA
  // → không gãy ở tên viết tắt kiểu "bé H.", "TP.HCM", "9.12".
  const sentences = raw
    .split(/\n+/)
    .map((x) => x.replace(/\s+/g, ' ').trim())
    .filter((x) => x.length >= 40)
    .flatMap((x) => x.split(/(?<=[.!?…])\s+(?=["“(]?\p{Lu})/u))
    .map((x) => x.trim())
    .filter((x) => x.length >= 40 && x.length <= 320 && /^["“(]?[\p{Lu}\d]/u.test(x) && /[.!?…"”)]$/.test(x) && !sapo.includes(x));
  if (sentences.length < 4) return [];
  const words = (x: string): string[] => x.toLowerCase().match(/[\p{L}\d]+/gu) || [];
  const freq = new Map<string, number>();
  sentences.forEach((x) => new Set(words(x)).forEach((w) => w.length > 2 && freq.set(w, (freq.get(w) || 0) + 1)));
  const scored = sentences.map((x, idx) => {
    const ws = words(x).filter((w) => w.length > 2);
    const score = ws.reduce((a, w) => a + ((freq.get(w) || 1) - 1), 0) / Math.max(6, ws.length)
      + (/\d/.test(x) ? 0.6 : 0) + (idx < 3 ? 0.4 : 0);
    return { x, idx, score };
  });
  return scored.sort((a, b) => b.score - a.score).slice(0, 3).sort((a, b) => a.idx - b.idx).map((s2) => s2.x);
};

const ContentHub = ({ modeTabs, onKeywordHunt, onFindSources }: ContentHubProps) => {
  const navigate = useNavigate();

  const [posts, setPosts] = useState<InboxPost[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [lanes, setLanes] = useState<Lane[]>([]);
  const [autoScan, setAutoScan] = useState<AutoScanState | null>(null);
  const [loading, setLoading] = useState(true);
  const [connections, setConnections] = useState<Connection[]>([]);

  const [laneFilter, setLaneFilter] = useState<string>('ALL');
  const [sourceFilter, setSourceFilter] = useState<number | null>(null);
  /** Đã tự chuyển sang "Mới" vì chọn một nguồn → bỏ chọn thì trả lại "Đáng đăng" */
  const autoNew = useRef(false);
  /** Lúc hộp bài được tải lần gần nhất — bấm vào nguồn khi dữ liệu đã cũ thì tự tải lại (nguồn có thể vừa quét xong). */
  const inboxLoadedAt = useRef(0);
  /** Mốc giờ máy chủ của lần đồng bộ gần nhất → lần sau chỉ xin phần thay đổi. null = chưa tải đủ hộp. */
  const syncedAt = useRef<string | null>(null);
  /** Lượt tải cả hộp mới nhất — lượt cũ về trễ thì bỏ. */
  const loadSeq = useRef(0);
  /** Bài vừa xử lý trong 1 phút qua: dữ liệu máy chủ dựng trước lúc bấm có thể vẫn còn chúng. */
  const justRemoved = useRef<Map<number, number>>(new Map());
  const [loadingMore, setLoadingMore] = useState(false);

  const [query, setQuery] = useState('');
  // Ô tìm hiện chữ ngay, danh sách lọc theo sau → gõ nhanh không khựng
  const slowQuery = useDeferredValue(query);
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('ALL');
  const [originFilter, setOriginFilter] = useState<OriginFilter>('ALL');
  const [sourceQuery, setSourceQuery] = useState('');
  const [toggledSourceGroups, setToggledSourceGroups] = useState<Set<string>>(new Set());
  useEffect(() => setToggledSourceGroups(new Set()), [laneFilter]);
  /** Bài = lưới từng bài; HOT = gộp sự kiện nhiều nguồn cùng đưa, xếp theo độ hot. */
  const [view, setView] = useState<'POSTS' | 'HOT' | 'TELEGRAM'>('POSTS');
  /** Kho link Telegram: các đợt đã gửi + đợt đang xem + ô dán nhiều link */
  const [tgBatches, setTgBatches] = useState<TgBatch[]>([]);
  const [tgBatch, setTgBatch] = useState<string>('ALL');
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteLane, setPasteLane] = useState<number | null>(null);
  const [pasteBusy, setPasteBusy] = useState(false);
  const [pasteFetch, setPasteFetch] = useState(false);
  const [hotEvents, setHotEvents] = useState<HotEvent[]>([]);
  const [hotLoading, setHotLoading] = useState(false);
  const [hotWindow, setHotWindow] = useState(48);
  const [sortBy, setSortBy] = useState<SortBy>('PICK');
  const [minReactions, setMinReactions] = useState(0);
  const [timeFilter, setTimeFilter] = useState<TimeFilter>('7');
  /** Chỉ tải bài 7 ngày; chọn "Cả bài cũ" mới tải hết hộp (14 ngày). */
  const inboxDays = timeFilter === 'ALL' ? null : 7;
  const [limit, setLimit] = useState(PAGE_SIZE);

  const [activeId, setActiveId] = useState<number | null>(null);
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [taken, setTaken] = useState(loadTaken);
  const [imgIdx, setImgIdx] = useState(0);
  // Link ảnh FB có hạn dùng — ảnh hỏng thì hiện chữ của bài thay vì ô đen
  const [brokenImg, setBrokenImg] = useState<Set<string>>(new Set());
  const markBroken = (u: string) => setBrokenImg((prev) => (prev.has(u) ? prev : new Set(prev).add(u)));

  const [entry, setEntry] = useState('');
  const [entryBusy, setEntryBusy] = useState(false);
  const [queueTarget, setQueueTarget] = useState<InboxPost[] | null>(null);
  const [queueSchedule, setQueueSchedule] = useState<ScheduleValue>({ mode: 'QUEUE' });
  const [queueFanpage, setQueueFanpage] = useState<string | undefined>();
  const [queueBusy, setQueueBusy] = useState(false);
  const [newLaneOpen, setNewLaneOpen] = useState(false);
  const [newLaneName, setNewLaneName] = useState('');
  const [editLane, setEditLane] = useState<Lane | null>(null);
  const [laneSaving, setLaneSaving] = useState(false);
  // Danh bạ báo: tick chọn chuyên mục báo để thêm vào tuyến
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogArea, setCatalogArea] = useState<NewsArea | 'ALL'>('ALL');
  const [catalogQuery, setCatalogQuery] = useState('');
  const [catalogPick, setCatalogPick] = useState<Set<string>>(new Set());
  const [catalogLane, setCatalogLane] = useState<number | null>(null);
  const [catalogBusy, setCatalogBusy] = useState(false);
  const [addKind, setAddKind] = useState<AddKind>('NEWS');
  // Tab "Tỉnh thành": tick tỉnh → thêm đủ bộ nguồn (tin theo tên tỉnh, báo/đài tỉnh, fanpage chính thống)
  const [provPick, setProvPick] = useState<Set<string>>(new Set());
  const [provRegion, setProvRegion] = useState<ProvinceRegion | 'ALL'>('ALL');
  const [provQuery, setProvQuery] = useState('');
  const [provWithMerged, setProvWithMerged] = useState(true);
  const [provOwnLane, setProvOwnLane] = useState(false);
  const [addInput, setAddInput] = useState('');

  const gridRef = useRef<HTMLDivElement>(null);

  const studioChannels: StudioChannel[] = useMemo(
    () => readJson<any[]>(STUDIO_CHANNELS_KEY, []).filter((c) => c?.id && c?.name).map((c) => ({ id: String(c.id), name: String(c.name) })),
    // đọc lại mỗi lần mở cài đặt tuyến (kênh Studio có thể vừa được thêm)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editLane],
  );

  /* ── Chuyển tuyến tạm (Bước 1) lên backend nếu CSDL chưa có tuyến nào ── */
  const migrateIfNeeded = (srcList: Source[], laneList: Lane[]): Promise<Lane[] | null> => {
    if (migrationOnce) return migrationOnce;
    if (laneList.length > 0 || localStorage.getItem(MIGRATED_KEY)) return Promise.resolve(null);
    migrationOnce = runMigration(srcList);
    return migrationOnce;
  };

  const runMigration = async (srcList: Source[]): Promise<Lane[] | null> => {
    try {
      const custom = readJson<{ key: string; name: string }[]>(OLD_LANES_KEY, []);
      const assigned = readJson<Record<string, string>>(OLD_SOURCE_LANE_KEY, {});
      const nameOfKey = (k: string) => custom.find((c) => c.key === k)?.name || CATEGORY_NAMES[k];
      const groups = new Map<string, { key: string; name: string; sourceIds: number[] }>();
      custom.forEach((c) => groups.set(c.key, { key: c.key, name: c.name, sourceIds: [] }));
      srcList.forEach((s) => {
        const k = assigned[String(s.id)] || s.category || '';
        const name = k ? nameOfKey(k) : undefined;
        if (!k || !name) return;
        if (!groups.has(k)) groups.set(k, { key: k, name, sourceIds: [] });
        groups.get(k)!.sourceIds.push(s.id);
      });
      const payload = [...groups.values()];
      if (payload.length === 0) {
        localStorage.setItem(MIGRATED_KEY, '1');
        return null;
      }
      const res = await api.post('/content-lanes/import', payload);
      localStorage.setItem(MIGRATED_KEY, '1');
      localStorage.removeItem(OLD_LANES_KEY);
      localStorage.removeItem(OLD_SOURCE_LANE_KEY);
      message.success(`Đã lưu ${payload.length} tuyến content lên máy chủ.`);
      return Array.isArray(res.data?.lanes) ? res.data.lanes : null;
    } catch {
      return null;
    }
  };

  /* ── Template nguồn theo công ty ── */
  const templateInput = useRef<HTMLInputElement>(null);
  const exportTemplate = async () => {
    try {
      const { data } = await api.get('/source-template/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `template-nguon-${dayjs().format('YYYYMMDD-HHmm')}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      message.success(`Đã xuất ${data.lanes?.length || 0} tuyến. Tải file này lên trang admin key → Template nguồn.`, 6);
    } catch {
      message.error('Không xuất được template');
    }
  };
  const addedText = (a?: Record<string, number>) =>
    a ? `${a.lanes} tuyến, ${a.sources} nguồn, ${a.topics} chủ đề, ${a.groups} nhóm FB` : '';
  const importTemplate = async (file: File) => {
    try {
      const data = JSON.parse(await file.text());
      const res = await api.post('/source-template/import', data);
      message.success(`Đã thêm ${addedText(res.data.added)}`, 6);
      loadAll();
    } catch (e) {
      const err = e as { response?: { data?: { message?: string } } };
      message.error(err.response?.data?.message || 'File không phải template nguồn PhuSocial');
    }
  };
  const applyDefaultTemplate = async () => {
    try {
      const res = await api.post('/source-template/default');
      message.success(`Đã thêm ${addedText(res.data.added)}`, 6);
      loadAll();
    } catch {
      message.error('Không nạp được bộ nguồn mặc định');
    }
  };
  const syncCompanyTemplate = async () => {
    try {
      const { data } = await api.post('/desktop/template/sync');
      const text: Record<string, string> = {
        APPLIED: `Đã nạp template "${data.name}": thêm ${addedText(data.added)}`,
        UP_TO_DATE: `Template "${data.name}" đã là bản mới nhất`,
        NONE: 'Công ty của bạn chưa được gán template',
        UNSUPPORTED: 'Máy chủ bản quyền chưa hỗ trợ template',
        UNAVAILABLE: 'Chưa kích hoạt bản quyền',
      };
      message.info(text[data.status] || 'Đã đồng bộ', 6);
      if (data.status === 'APPLIED') loadAll();
    } catch (e) {
      const err = e as { response?: { data?: { message?: string } } };
      message.error(err.response?.data?.message || 'Không đồng bộ được template');
    }
  };

  /* ── Tải dữ liệu ── */
  const recentlyRemoved = () => {
    const now = Date.now();
    justRemoved.current.forEach((at, id) => { if (now - at > 60_000) justRemoved.current.delete(id); });
    return new Set(justRemoved.current.keys());
  };
  const applyFull = (data: unknown) => {
    const gone = recentlyRemoved();
    const list = (Array.isArray(data) ? (data as InboxPost[]) : []).filter((p) => !gone.has(p.inboxId)).map(withMedia);
    setPosts(list);
    syncedAt.current = newestFoundAt(list);
    inboxLoadedAt.current = Date.now();
  };

  const loadAll = useCallback(async () => {
    const seq = ++loadSeq.current;
    // Lần đầu mở trang: hiện bài 1 ngày gần đây trước, phần còn lại tải nền
    const quickFirst = syncedAt.current === null;
    setLoading(true);
    try {
      const [inbox, src, scan, laneRes] = await Promise.all([
        fetchInbox(quickFirst ? FIRST_DAYS : inboxDays),
        api.get('/viral-sources'),
        api.get('/viral-sources/auto-scan').catch(() => null),
        api.get('/content-lanes').catch(() => ({ data: [] })),
      ]);
      const srcList: Source[] = Array.isArray(src.data) ? src.data : [];
      let laneList: Lane[] = Array.isArray(laneRes.data) ? laneRes.data : [];
      const migrated = await migrateIfNeeded(srcList, laneList);
      if (migrated) {
        laneList = migrated;
        // nguồn + bài vừa được gán tuyến ở backend → tải lại để có laneId
        const [inbox2, src2] = await Promise.all([fetchInbox(inboxDays), api.get('/viral-sources')]);
        if (seq !== loadSeq.current) return;
        applyFull(inbox2.data);
        setSources(Array.isArray(src2.data) ? src2.data : []);
      } else {
        if (seq !== loadSeq.current) return;
        applyFull(inbox.data);
        setSources(srcList);
      }
      setLanes(laneList);
      if (scan?.data) setAutoScan(scan.data);
      if (quickFirst && !migrated) {
        syncedAt.current = null; // mới có 1 ngày, chưa được xin phần thay đổi
        setLoading(false);
        setLoadingMore(true);
        const rest = await fetchInbox(inboxDays);
        if (seq === loadSeq.current) applyFull(rest.data);
      }
    } catch {
      if (seq === loadSeq.current) message.error('Không tải được hộp bài. Kiểm tra backend đang chạy.');
    } finally {
      if (seq === loadSeq.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inboxDays]);

  /** Chỉ tải lại danh sách nguồn (nhẹ) — dùng sau khi thêm nguồn, chưa cần tải lại cả hộp bài. */
  const reloadSources = useCallback(async () => {
    try {
      const r = await api.get('/viral-sources');
      setSources(Array.isArray(r.data) ? r.data : []);
    } catch { /* giữ danh sách cũ */ }
  }, []);

  /** Xin phần thay đổi của hộp bài; false = máy chủ bảo tải lại cả hộp hoặc không trả lời được. */
  const syncChanges = async (): Promise<boolean> => {
    const from = syncedAt.current;
    if (!from) return false;
    const seq = loadSeq.current;
    try {
      // Lùi 2 phút: bài lưu dở lúc đồng bộ trước không bị hụt (gộp lại lần nữa cũng không trùng)
      const { data } = await api.get<InboxChanges<InboxPost>>('/viral-sources/inbox/changes', { params: { since: shiftServerTime(from, 120_000) } });
      if (data.full || !Array.isArray(data.items)) return false;
      if (seq !== loadSeq.current) return true; // đang có lượt tải cả hộp mới hơn
      const gone = recentlyRemoved();
      data.removedIds.forEach((id) => gone.add(id));
      setPosts((prev) => mergeInbox(prev, data.items.map(withMedia), gone, inboxDays));
      syncedAt.current = data.serverTime;
      inboxLoadedAt.current = Date.now();
      return true;
    } catch {
      return false;
    }
  };

  /** Cập nhật hộp bài (chỉ phần thay đổi) + nguồn sau khi quét — không tải lại tuyến/cài đặt. */
  const reloadInboxAndSources = useCallback(async () => {
    try {
      const inboxJob = async () => {
        if (await syncChanges()) return;
        const seq = ++loadSeq.current;
        const inbox = await fetchInbox(inboxDays);
        if (seq === loadSeq.current) {
          applyFull(inbox.data);
          setLoading(false);
          setLoadingMore(false);
        }
      };
      const [, src] = await Promise.all([inboxJob(), api.get('/viral-sources')]);
      setSources(Array.isArray(src.data) ? src.data : []);
    } catch {
      message.error('Không tải lại được hộp bài.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inboxDays]);

  const loadConnections = useCallback(() => {
    api.get('/connections').then((r) => setConnections(Array.isArray(r.data) ? r.data : [])).catch(() => {});
  }, []);
  useEffect(() => {
    loadAll();
    loadConnections();
  }, [loadAll, loadConnections]);

  /* ── Tuyến ── */
  const laneById = useMemo(() => new Map(lanes.map((l) => [l.id, l])), [lanes]);
  const sourceById = useMemo(() => new Map(sources.map((s) => [s.id, s])), [sources]);
  const laneOfSource = (s: Source) => laneKey(s.laneId);
  // Tên nguồn hiện tại (nguồn đổi tên thì bài cũ trong hộp hiện theo tên mới)
  const logoOf = (p: InboxPost) => {
    const src = p.sourceId ? sourceById.get(p.sourceId) : undefined;
    return { url: src?.url || p.url, type: src?.type, logoUrl: src?.logoUrl, name: src?.name || p.sourceGroup };
  };
  const srcName = (p: InboxPost) => sourceTitle((p.sourceId ? sourceById.get(p.sourceId)?.name : undefined) || p.sourceGroup || p.author || '');
  // Bài lấy tuyến theo nguồn hiện tại (nguồn vừa chuyển tuyến thì bài đi theo ngay, không cần tải lại)
  const laneOfPost = useCallback(
    (p: InboxPost) => {
      const s = p.sourceId ? sourceById.get(p.sourceId) : undefined;
      return laneKey(s ? s.laneId : p.laneId);
    },
    [sourceById],
  );
  // Bài nước ngoài: nguồn xếp loại "Báo nước ngoài", hoặc chữ không có dấu tiếng Việt
  const isForeign = useCallback(
    (p: InboxPost) => {
      const s = p.sourceId ? sourceById.get(p.sourceId) : undefined;
      if (s?.category === 'Báo nước ngoài') return true;
      return looksForeign(`${p.title || ''} ${p.caption || ''}`.slice(0, 400));
    },
    [sourceById],
  );
  const trustOfPost = useCallback((p: InboxPost) => trustOfSource(p.sourceId ? sourceById.get(p.sourceId) : undefined), [sourceById]);
  const laneName = (key: string) => (key === NO_LANE ? 'Chưa xếp tuyến' : laneById.get(Number(key))?.name || 'Tuyến đã xoá');
  const loadHot = useCallback(async (quiet = false) => {
    setHotLoading(true);
    try {
      const res = await api.get('/viral-sources/inbox/hot');
      setHotEvents(Array.isArray(res.data?.events) ? res.data.events : []);
      if (res.data?.windowHours) setHotWindow(res.data.windowHours);
    } catch {
      if (!quiet) message.error('Không tải được tin hot.');
    } finally {
      setHotLoading(false);
    }
  }, []);
  useEffect(() => {
    if (view === 'HOT') loadHot();
  }, [view, loadHot]);
  // "Đáng đăng" cần biết mỗi tin có mấy nguồn cùng đưa → lấy lại 5 phút một lần khi đang xem
  const picking = view === 'POSTS' && sortBy === 'PICK';
  useEffect(() => {
    if (!picking) return undefined;
    loadHot(true);
    const t = window.setInterval(() => loadHot(true), 300_000);
    return () => window.clearInterval(t);
  }, [picking, loadHot]);

  /* ── Kho link Telegram ── */
  const loadTg = useCallback(async () => {
    try {
      const [items, batches] = await Promise.all([
        api.get('/viral-sources/telegram-items'),
        api.get('/viral-sources/telegram-batches'),
      ]);
      const fresh: InboxPost[] = Array.isArray(items.data) ? items.data.map(withMedia) : [];
      setPosts((prev) => [...prev.filter((p) => !p.fromTelegram), ...fresh]);
      setTgBatches(Array.isArray(batches.data) ? batches.data : []);
    } catch { /* giữ dữ liệu cũ */ }
  }, []);
  useEffect(() => {
    if (view === 'TELEGRAM') loadTg();
  }, [view, loadTg]);
  // Còn link đang lấy nội dung ở nền → 8 giây tải lại kho một lần (chỉ kho, không tải cả hộp bài)
  const tgPending = useMemo(() => posts.some((p) => p.fromTelegram && p.fetchState === 'PENDING'), [posts]);
  useEffect(() => {
    if (view !== 'TELEGRAM' || !tgPending) return undefined;
    const t = window.setInterval(loadTg, 8000);
    return () => window.clearInterval(t);
  }, [view, tgPending, loadTg]);
  const tgCount = useMemo(() => posts.reduce((n, p) => n + (p.fromTelegram ? 1 : 0), 0), [posts]);

  const submitPaste = async () => {
    const text = pasteText.trim();
    if (!text) return;
    setPasteBusy(true);
    try {
      const r = await api.post('/viral-sources/telegram-import', { text, laneId: pasteLane, fetchNow: pasteFetch });
      const n = (r.data?.added || 0) + (r.data?.moved || 0);
      message.success(`Đã lưu ${n} link vào kho${r.data?.laneName ? ` · ${r.data.laneName}` : ''}.${pasteFetch ? ' Đang lấy nội dung ở nền.' : ''}`);
      setPasteOpen(false);
      setPasteText('');
      setTgBatch(r.data?.batchId || 'ALL');
      setView('TELEGRAM');
      await loadTg();
    } catch (err: any) {
      message.error(err?.response?.data?.error || 'Không lưu được link.');
    } finally {
      setPasteBusy(false);
    }
  };

  /** Cào nội dung (ảnh, caption) cho cả đợt hoặc các bài đang chọn — kho mặc định chỉ giữ link cho nhẹ máy. */
  const fetchTgBatch = async (batchId: string) => {
    try {
      const r = await api.post(`/viral-sources/telegram-batches/${encodeURIComponent(batchId)}/fetch`);
      message.info(r.data?.started ? `Đang lấy nội dung ${r.data.started} link.` : 'Đợt này đã lấy hết nội dung.');
      await loadTg();
    } catch {
      message.error('Không bắt đầu lấy nội dung được.');
    }
  };
  const fetchTgPosts = async (list: InboxPost[]) => {
    const ids = list.filter((p) => p.fromTelegram && p.fetchState !== 'OK' && p.fetchState !== 'PENDING').map((p) => p.inboxId);
    if (ids.length === 0) {
      message.info('Các bài đã chọn đều đã có nội dung.');
      return;
    }
    try {
      const r = await api.post('/viral-sources/telegram-fetch', { ids });
      message.info(`Đang lấy nội dung ${r.data?.started ?? ids.length} link.`);
      await loadTg();
    } catch {
      message.error('Không bắt đầu lấy nội dung được.');
    }
  };

  const currentLane = laneFilter !== 'ALL' && laneFilter !== NO_LANE ? laneById.get(Number(laneFilter)) || null : null;

  const moveSourceToLane = async (s: Source, key: string) => {
    const laneId = key === NO_LANE ? null : Number(key);
    try {
      await api.patch(`/viral-sources/${s.id}`, { laneId });
      setSources((prev) => prev.map((x) => (x.id === s.id ? { ...x, laneId } : x)));
      message.success(`Đã chuyển "${s.name}" sang ${laneName(key)}.`);
    } catch {
      message.error('Không chuyển được tuyến.');
    }
  };

  const setSourceTrust = async (s: Source, trust: number | null) => {
    try {
      await api.patch(`/viral-sources/${s.id}`, { trust });
      setSources((prev) => prev.map((x) => (x.id === s.id ? { ...x, trust } : x)));
      message.success(trust ? `"${s.name}": tin cậy ${trust}/5 · ${TRUST_LABELS[trust]}.` : `"${s.name}": để app tự chọn độ tin cậy.`);
    } catch {
      message.error('Không đổi được độ tin cậy.');
    }
  };

  const createLane = async () => {
    const name = newLaneName.trim();
    if (!name) return;
    try {
      const res = await api.post('/content-lanes', { name });
      const lane: Lane = res.data;
      setLanes((prev) => [...prev, lane]);
      setNewLaneName('');
      setNewLaneOpen(false);
      setLaneFilter(String(lane.id));
      setSourceFilter(null);
      setEditLane(lane);
      message.success(`Đã tạo tuyến "${name}". Đặt từ khoá, Fanpage và lịch quét cho tuyến bên dưới.`);
    } catch {
      message.error('Không tạo được tuyến.');
    }
  };

  const saveLane = async () => {
    if (!editLane) return;
    setLaneSaving(true);
    try {
      const res = await api.put(`/content-lanes/${editLane.id}`, {
        name: editLane.name,
        keywords: editLane.keywords || '',
        targetFanpageId: editLane.targetFanpageId || null,
        targetFanpageName: editLane.targetFanpageName || null,
        studioChannelId: editLane.studioChannelId || null,
        studioChannelName: editLane.studioChannelName || null,
        scanIntervalHours: editLane.scanIntervalHours ?? null,
        autoScan: editLane.autoScan,
      });
      setLanes((prev) => prev.map((l) => (l.id === editLane.id ? res.data : l)));
      setEditLane(null);
      message.success('Đã lưu cài đặt tuyến.');
    } catch {
      message.error('Không lưu được tuyến.');
    } finally {
      setLaneSaving(false);
    }
  };

  const deleteLane = async (lane: Lane) => {
    try {
      await api.delete(`/content-lanes/${lane.id}`);
      setLanes((prev) => prev.filter((l) => l.id !== lane.id));
      setSources((prev) => prev.map((s) => (s.laneId === lane.id ? { ...s, laneId: null } : s)));
      setEditLane(null);
      if (laneFilter === String(lane.id)) setLaneFilter('ALL');
      message.success(`Đã xoá tuyến "${lane.name}". Nguồn của tuyến chuyển về "Chưa xếp tuyến".`);
    } catch {
      message.error('Không xoá được tuyến.');
    }
  };

  const scanLane = async (lane: Lane) => {
    try {
      const res = await api.post(`/content-lanes/${lane.id}/scan`);
      setAutoScan((s) => ({ ...(s || ({} as AutoScanState)), ...res.data }));
      message.success(res.data?.started ? `Đang quét tuyến ${lane.name}. Bài mới sẽ vào hộp.` : 'Đang có lượt quét khác chạy, đợi xong nhé.');
    } catch {
      message.error('Không bắt đầu quét được.');
    }
  };

  /* ── Danh bạ báo ── */
  const openCatalog = () => {
    setCatalogLane(currentLane?.id ?? null);
    setCatalogPick(new Set());
    setCatalogQuery('');
    setCatalogArea('ALL');
    setAddInput('');
    setCatalogOpen(true);
  };

  const existingUrls = useMemo(() => new Set(sources.map((s) => s.url)), [sources]);
  const existingNames = useMemo(() => new Set(sources.map((s) => s.name)), [sources]);

  const catalogList = useMemo(() => {
    const q = catalogQuery.trim().toLowerCase();
    return NEWS_FEEDS.filter(
      (f) => (catalogArea === 'ALL' || f.area === catalogArea) && (!q || `${f.outlet} ${f.label}`.toLowerCase().includes(q)),
    );
  }, [catalogArea, catalogQuery]);

  const catalogGroups = useMemo(() => {
    const m = new Map<string, typeof NEWS_FEEDS>();
    catalogList.forEach((f) => m.set(f.outlet, [...(m.get(f.outlet) || []), f]));
    return [...m.entries()];
  }, [catalogList]);

  const togglePick = (url: string) =>
    setCatalogPick((prev) => {
      const n = new Set(prev);
      if (n.has(url)) n.delete(url);
      else n.add(url);
      return n;
    });

  const submitCatalog = async () => {
    const picked = NEWS_FEEDS.filter((f) => catalogPick.has(f.url));
    if (picked.length === 0) return;
    setCatalogBusy(true);
    const ids: number[] = [];
    try {
      for (const f of picked) {
        const res = await api.post('/viral-sources', {
          url: f.url,
          type: 'RSS',
          name: feedName(f),
          description: f.area === 'YOUTUBE' ? 'Kênh YouTube' : 'Báo (RSS)',
          ...(catalogLane ? { laneId: catalogLane } : {}),
        });
        if (res.data?.id) ids.push(res.data.id);
      }
      const laneLabel = catalogLane ? laneById.get(catalogLane)?.name : null;
      message.success(`Đã thêm ${ids.length} nguồn báo${laneLabel ? ` vào ${laneLabel}` : ''}. Đang lấy bài lần đầu…`);
      setCatalogOpen(false);
      await reloadSources();
      // Đọc RSS rất nhẹ (không qua worker) → lấy bài ngay cho từng nguồn mới
      let added = 0;
      for (const id of ids) {
        try {
          const r = await api.post(`/viral-sources/${id}/scan`);
          added += r.data?.added || 0;
        } catch {
          /* nguồn lỗi sẽ hiện chấm đỏ ở danh sách nguồn */
        }
      }
      message.success(`Lấy xong: ${added} bài báo mới vào hộp.`);
      reloadInboxAndSources();
    } catch (err: any) {
      message.error(err?.response?.data?.error || 'Không thêm được nguồn báo.');
    } finally {
      setCatalogBusy(false);
    }
  };

  const provList = useMemo(() => {
    const q = provQuery.trim().toLowerCase();
    return PROVINCES.filter((p) => (provRegion === 'ALL' || p.region === provRegion)
      && (!q || `${p.name} ${p.merged.join(' ')}`.toLowerCase().includes(q)));
  }, [provRegion, provQuery]);

  /** Nhận cả nguồn kiểu cũ "Tin: <tỉnh>" và bộ từ khoá mới "Tin mới · <tỉnh>". */
  const provAdded = useMemo(() => new Set(PROVINCES.filter((p) =>
    existingNames.has(`Tin: ${p.keyword || p.name}`)
    || provinceKeywordQueries(p).some((it) => existingNames.has(it.name)),
  ).map((p) => p.name)), [existingNames]);

  const toggleProv = (name: string) => setProvPick((prev) => {
    const next = new Set(prev);
    if (next.has(name)) next.delete(name); else next.add(name);
    return next;
  });

  const submitProvinces = async () => {
    const picked = PROVINCES.filter((p) => provPick.has(p.name));
    if (picked.length === 0) return;
    setCatalogBusy(true);
    const key = 'add-provinces';
    const toScan: { id: number; name: string }[] = [];
    let added = 0;
    let failed = 0;
    let laneList = lanes;
    try {
      for (let i = 0; i < picked.length; i++) {
        const p = picked[i];
        message.loading({ key, content: `Đang thêm nguồn ${p.name} (${i + 1}/${picked.length})…`, duration: 0 });
        const keywords = provinceKeywords(p, provWithMerged);
        let laneId: number | null = catalogLane;
        if (provOwnLane) {
          let lane = laneList.find((l) => l.name.trim().toLowerCase() === p.name.toLowerCase());
          if (!lane) {
            const res = await api.post('/content-lanes', { name: p.name, keywords: keywords.join('\n') });
            lane = res.data as Lane;
            laneList = [...laneList, lane];
          }
          laneId = lane.id;
        }
        // Bỏ nguồn đã có (thêm lại tỉnh cũ chỉ bổ sung nguồn mới trong danh mục)
        const bodies = provinceBodies(p, provWithMerged).filter((b) => {
          const n = String(b.name || (b.type === 'NEWS_SEARCH' && !String(b.keyword).startsWith('site:') ? `Tin: ${b.keyword}` : ''));
          if (n.startsWith('Tin: ')) return false; // đã bỏ tin theo từ khoá
          return !existingNames.has(n);
        });
        for (const body of bodies) {
          try {
            const res = await api.post('/viral-sources', { ...body, ...(laneId ? { laneId } : {}) });
            added++;
            // Fanpage (RSSHub) đã đọc thử 1 bài lúc thêm, để lượt quét sau lấy; báo + tin từ khoá lấy bài ngay
            if (res.data?.id && body.type !== 'SOCIAL') toScan.push({ id: res.data.id, name: String(res.data.name || p.name) });
          } catch {
            failed++;
          }
        }
      }
      if (provOwnLane) setLanes(laneList);
      setCatalogOpen(false);
      setProvPick(new Set());
      await reloadSources();
      let fresh = 0;
      for (let i = 0; i < toScan.length; i++) {
        message.loading({ key, content: `Đang lấy bài lần đầu: ${toScan[i].name} (${i + 1}/${toScan.length})…`, duration: 0 });
        try {
          const r = await api.post(`/viral-sources/${toScan[i].id}/scan`);
          fresh += r.data?.added || 0;
        } catch {
          /* nguồn lỗi hiện chấm đỏ ở danh sách nguồn */
        }
      }
      message.success({ key, content: `Đã thêm ${added} nguồn cho ${picked.length} tỉnh${failed ? ` (${failed} nguồn lỗi)` : ''}, ${fresh} bài mới vào hộp.`, duration: 6 });
      reloadInboxAndSources();
    } catch (err: any) {
      message.error({ key, content: err?.response?.data?.error || 'Không thêm được nguồn tỉnh.' });
    } finally {
      setCatalogBusy(false);
    }
  };

  /** Thêm 1 nguồn loại khác (từ khoá, Threads, YouTube, Reddit, Facebook, web). */
  const submitOther = async () => {
    const raw = addInput.trim();
    if (!raw) return;
    let payload: Record<string, unknown>;
    switch (addKind) {
      case 'NEWS_SEARCH': payload = { type: 'NEWS_SEARCH', keyword: raw }; break;
      case 'THREADS': payload = { type: 'THREADS', url: raw }; break;
      case 'YOUTUBE': payload = { url: /^https?:/i.test(raw) ? raw : `https://www.youtube.com/${raw.startsWith('@') ? raw : `@${raw}`}` }; break;
      case 'REDDIT': payload = { type: 'REDDIT', url: raw, description: 'Subreddit Reddit' }; break;
      case 'TIKTOK': case 'INSTAGRAM': case 'TELEGRAM': case 'FB_FREE': payload = { type: 'SOCIAL', platform: HUB_PLATFORM[addKind], url: raw }; break;
      case 'FACEBOOK': payload = { url: raw, type: raw.includes('/groups/') ? 'GROUP' : 'PAGE', description: 'Nguồn người dùng lưu' }; break;
      default: payload = { url: /^https?:/i.test(raw) ? raw : `https://${raw}`, type: isRssUrl(raw) ? 'RSS' : 'SITE' };
    }
    setCatalogBusy(true);
    try {
      const res = await api.post('/viral-sources', { ...payload, ...(catalogLane ? { laneId: catalogLane } : {}) });
      const saved: Source = res.data;
      setCatalogOpen(false);
      setAddInput('');
      await reloadSources();
      // Facebook quét bằng worker + nick → để lịch quét lo; còn lại lấy bài ngay
      if (addKind === 'FACEBOOK') {
        message.success(`Đã thêm "${saved.name}". Nguồn sẽ được quét ở lượt quét tới.`);
        return;
      }
      const hide = message.loading(`Đang lấy bài từ ${saved.name}…`, 0);
      try {
        const r = await api.post(`/viral-sources/${saved.id}/scan`);
        if (r.data?.success === false) message.warning(r.data?.error || `Chưa lấy được bài từ ${saved.name}.`);
        else message.success(`${saved.name}: ${r.data?.added ?? 0} bài mới vào hộp.`);
      } finally {
        hide();
      }
      reloadInboxAndSources();
    } catch (err: any) {
      message.error(err?.response?.data?.error || 'Không thêm được nguồn.');
    } finally {
      setCatalogBusy(false);
    }
  };

  /* ── Lọc bài ── */
  const scoped = useMemo(
    () =>
      posts.filter((p) => {
        // Link kho Telegram chỉ hiện ở mục "Từ Telegram", không lẫn với bài quét được
        if (view === 'TELEGRAM') {
          if (!p.fromTelegram) return false;
          if (tgBatch !== 'ALL' && p.tgBatchId !== tgBatch) return false;
        } else if (p.fromTelegram) return false;
        if (sourceFilter !== null) return p.sourceId === sourceFilter;
        if (laneFilter !== 'ALL') return laneOfPost(p) === laneFilter;
        return true;
      }),
    [posts, laneFilter, sourceFilter, laneOfPost, view, tgBatch],
  );

  /**
   * Giá trị tính sẵn cho từng bài (nước ngoài, rác, mốc giờ, điểm viral, chữ để tìm).
   * Trước đây sort gọi regex + dayjs trong hàm so sánh (~280K lần với 19K bài) → khựng ~700ms mỗi lần đổi lọc.
   * WeakMap theo object bài: bài không đổi thì không tính lại; đổi danh sách nguồn thì làm mới cache.
   */
  const derivedOf = useMemo(() => {
    const cache = new WeakMap<InboxPost, { foreign: boolean; junk: boolean; found: number; time: number; score: number; trend: number; rise: Trend | null; hay: string }>();
    return (p: InboxPost) => {
      let d = cache.get(p);
      if (!d) {
        const rise = computeTrend(trendInputOf(p));
        d = {
          foreign: isForeign(p),
          junk: isJunkPost(p),
          found: p.foundAt ? Date.parse(p.foundAt) || 0 : 0,
          time: timeOf(p),
          score: (viralOf(p) + 1) * TRUST_WEIGHT[trustOfPost(p)],
          // Đang lên: số liệu đo lúc quét (foundAt); bài thiếu số liệu = -1 → xuống cuối
          trend: rise?.score ?? -1,
          rise,
          hay: `${p.titleVi || ''} ${p.caption || ''} ${p.sourceGroup || ''} ${p.author || ''}`.toLowerCase(),
        };
        cache.set(p, d);
      }
      return d;
    };
  }, [isForeign, trustOfPost]);

  const originCounts = useMemo(() => {
    let foreign = 0;
    scoped.forEach((p) => { if (derivedOf(p).foreign) foreign += 1; });
    return { ALL: scoped.length, VN: scoped.length - foreign, FOREIGN: foreign };
  }, [scoped, derivedOf]);

  const mediaCounts = useMemo(() => {
    const c = { ALL: scoped.length, ARTICLE: 0, IMAGE: 0, VIDEO: 0, TEXT: 0 };
    scoped.forEach((p) => {
      const t = (p.mediaType || 'TEXT') as 'ARTICLE' | 'IMAGE' | 'VIDEO' | 'TEXT';
      if (t in c) c[t] += 1;
    });
    return c;
  }, [scoped]);

  /** Mức tương tác thường thấy của từng nguồn — tính trên cả hộp, không theo bộ lọc đang chọn. */
  const baselines = useMemo(
    () => (picking ? sourceBaselines(posts, (p) => String(p.sourceId ?? p.sourceGroup), (p) => derivedOf(p).rise) : new Map<string, number>()),
    [picking, posts, derivedOf],
  );
  const hotByPost = useMemo(() => {
    const m = new Map<number, HotInfo>();
    hotEvents.forEach((ev) => {
      const info = { key: ev.key, count: ev.participantCount, handled: ev.items.some((i) => !!i.status && i.status !== 'NEW') };
      ev.items.forEach((i) => m.set(i.inboxId, info));
    });
    return m;
  }, [hotEvents]);

  const keywordIds = useMemo(() => new Set(sources.filter(isKeywordSource).map((s) => s.id)), [sources]);
  const { list: visible, dups, reasons } = useMemo(() => {
    const q = slowQuery.trim().toLowerCase();
    const since = timeFilter === 'ALL' ? 0 : dayjs().subtract(Number(timeFilter), 'day').valueOf();
    const list = scoped.filter((p) => {
      const d = derivedOf(p);
      if (d.junk) return false;
      if (mediaFilter !== 'ALL' && (p.mediaType || 'TEXT') !== mediaFilter) return false;
      if (originFilter !== 'ALL' && d.foreign !== (originFilter === 'FOREIGN')) return false;
      if ((p.reactions || 0) < minReactions) return false;
      if (since && view !== 'TELEGRAM' && (!d.found || d.found < since)) return false;
      if (q && !d.hay.includes(q)) return false;
      return true;
    });
    // Tab "Tất cả": bài tiếng Việt lên trước, bài nước ngoài xếp sau
    if (view === 'TELEGRAM') {
      list.sort((a, b) => (b.tgBatchAt || '').localeCompare(a.tgBatchAt || '') || (a.tgIndex ?? 0) - (b.tgIndex ?? 0));
      return { list, dups: new Map<number, InboxPost[]>(), reasons: new Map<number, string>() };
    }
    const groupForeign = originFilter === 'ALL';
    const key = sortBy === 'VIRAL' ? 'score' : sortBy === 'TRENDING' ? 'trend' : 'time';
    list.sort((a, b) => {
      const da = derivedOf(a);
      const db = derivedOf(b);
      if (groupForeign && da.foreign !== db.foreign) return da.foreign ? 1 : -1;
      // Đang lên: tương tác mỗi giờ × độ mới; Viral: điểm = tương tác × hệ số tin cậy nguồn; Mới nhất: giờ bài đăng
      // Tin báo không có số tương tác nên bằng điểm nhau → bài mới hơn lên trước
      return db[key] - da[key] || db.time - da.time;
    });
    const grouped = groupSameTitle(list, laneOfPost, trustOfPost);
    if (sortBy !== 'PICK') return { ...grouped, reasons: new Map<number, string>() };
    const picked = pickWorthPosting<InboxPost>({
      posts: grouped.list,
      now: Date.now(),
      idOf: inboxIdOf,
      laneOf: laneOfPost,
      sourceOf: (p) => String(p.sourceId ?? p.sourceGroup),
      sourceNameOf: srcName,
      trustOf: trustOfPost,
      timeOf: (p) => derivedOf(p).time,
      captionOf: headlineOf,
      engagementOf: viralOf,
      trendOf: (p) => derivedOf(p).rise,
      baselines,
      hot: hotByPost,
      keywordOf: (p) => p.sourceId != null && keywordIds.has(p.sourceId),
      keywordLimitOf: (k) => (k === NO_LANE ? null : laneById.get(Number(k))?.reviewLimit) || DEFAULT_REVIEW_LIMIT,
    });
    // Đang xem lẫn cả hai loại: bài tiếng Việt trước, giữ nguyên thứ hạng trong từng nhóm
    const ordered = groupForeign ? [...picked.list.filter((p) => !derivedOf(p).foreign), ...picked.list.filter((p) => derivedOf(p).foreign)] : picked.list;
    return { list: ordered, dups: grouped.dups, reasons: picked.reasons };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baselines, hotByPost, keywordIds, laneById, scoped, slowQuery, mediaFilter, originFilter, derivedOf, minReactions, timeFilter, sortBy, view, laneOfPost, trustOfPost]);
  /** Bài đang hiện + các bản trùng tiêu đề đã gộp vào nó → xử lý 1 bài là xong cả nhóm. */
  const idsWithDups = (ids: number[]) => [...new Set(ids.flatMap((id) => [id, ...(dups.get(id) || []).map((d) => d.inboxId)]))];

  useEffect(() => {
    setLimit(PAGE_SIZE);
    gridRef.current?.scrollTo({ top: 0 });
  }, [laneFilter, sourceFilter, slowQuery, mediaFilter, originFilter, minReactions, timeFilter, sortBy, view]);

  const moreRef = useRef<HTMLDivElement>(null);
  const hasMore = visible.length > limit;
  useEffect(() => {
    const el = moreRef.current;
    if (!el || !hasMore) return undefined;
    const io = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) setLimit((l) => l + PAGE_SIZE); }, { root: gridRef.current, rootMargin: '900px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, limit, view]);

  const shown = visible.slice(0, limit);

  /** "Duyệt bài": bài từ các nguồn người dùng tự cài, theo tuyến đang chọn, không phụ thuộc bộ lọc của danh sách. */
  const reviewDeck = useMemo(() => {
    // Đang chọn một nguồn: mọi bài chưa lấy của đúng nguồn đó, mới nhất trước
    if (sourceFilter !== null) {
      return posts
        .filter((p) => p.sourceId === sourceFilter && !taken.has(p.inboxId) && !derivedOf(p).junk)
        .sort((a, b) => derivedOf(b).time - derivedOf(a).time);
    }
    const own = new Map(sources.filter((s) => s.continuous === true).map((s) => [s.id, { id: s.id, keyword: isKeywordSource(s) }]));
    if (own.size === 0) return [];
    return buildReviewDeck<InboxPost>({
      posts: posts.filter((p) => !p.fromTelegram && !taken.has(p.inboxId) && !derivedOf(p).junk && (laneFilter === 'ALL' || laneOfPost(p) === laneFilter)),
      now: Date.now(),
      sourceOf: (p) => (p.sourceId != null && own.get(p.sourceId)) || null,
      laneOf: laneOfPost,
      laneRule: (k) => {
        const l = k === NO_LANE ? undefined : laneById.get(Number(k));
        return { media: l?.reviewMedia, limit: l?.reviewLimit };
      },
      mediaOf: (p) => p.mediaType || 'TEXT',
      timeOf: (p) => derivedOf(p).time,
      captionOf: headlineOf,
      engagementOf: viralOf,
      trendOf: (p) => derivedOf(p).trend,
    });
  }, [posts, sources, laneFilter, sourceFilter, laneOfPost, laneById, derivedOf, taken]);

  /* ── Tự dịch tiêu đề bài nước ngoài đang hiện (Gemini, mỗi lượt 30 bài, mỗi bài dịch 1 lần, lưu trên máy chủ) ── */
  const translateTried = useRef<Set<number>>(new Set());
  const translateWarned = useRef(false);
  const [translating, setTranslating] = useState(false);
  useEffect(() => {
    // Chỉ dịch khi đang xem tab "Nước ngoài" → không tốn lượt AI cho bài không ai xem
    if (translating || originFilter !== 'FOREIGN') return;
    const apiKey = getStoredGeminiKeys();
    if (!apiKey) return;
    const need = shown.filter((p) => !p.titleVi && !translateTried.current.has(p.inboxId) && isForeign(p)).slice(0, 30);
    if (need.length === 0) return;
    const timer = window.setTimeout(async () => {
      need.forEach((p) => translateTried.current.add(p.inboxId));
      setTranslating(true);
      try {
        const res = await api.post('/viral-sources/inbox/translate-titles', { ids: need.map((p) => p.inboxId), apiKey });
        const titles: Record<string, string> = res.data?.titles || {};
        if (res.data?.success === false && !translateWarned.current) {
          translateWarned.current = true;
          message.warning(`Chưa dịch được tiêu đề bài nước ngoài: ${res.data?.error || 'lỗi AI'}`);
        }
        if (Object.keys(titles).length > 0) {
          setPosts((prev) => prev.map((p) => (titles[p.inboxId] ? { ...p, titleVi: titles[p.inboxId] } : p)));
        }
      } catch {
        /* mạng lỗi → bỏ qua, lần sau mở lại hộp sẽ thử tiếp */
      } finally {
        setTranslating(false);
      }
    }, 700);
    return () => window.clearTimeout(timer);
  }, [shown, isForeign, translating, originFilter]);
  const active = visible.find((p) => p.inboxId === activeId) || null;

  /** Tải toàn văn cho các bài còn thiếu (hộp tải bản lite), gộp vào danh sách; trả về bản đã đủ nội dung. */
  const ensureContent = useCallback(async (list: InboxPost[]): Promise<InboxPost[]> => {
    const missing = list.filter((p) => p.contentLen && p.content == null);
    if (missing.length === 0) return list;
    const got = new Map<number, string>();
    for (let i = 0; i < missing.length; i += 6) {
      const res = await Promise.all(
        missing.slice(i, i + 6).map((p) =>
          api.get(`/viral-sources/inbox/${p.inboxId}/content`).then((r) => [p.inboxId, r.data?.content || ''] as const).catch(() => null)
        )
      );
      res.forEach((x) => { if (x) got.set(x[0], x[1]); });
    }
    if (got.size === 0) return list;
    setPosts((prev) => prev.map((p) => (got.has(p.inboxId) ? { ...p, content: got.get(p.inboxId) } : p)));
    return list.map((p) => (got.has(p.inboxId) ? { ...p, content: got.get(p.inboxId) } : p));
  }, []);

  // Mở bài nào thì tải toàn văn bài đó (để xem trước / tóm tắt)
  useEffect(() => {
    if (active?.contentLen && active.content == null) void ensureContent([active]);
  }, [active, ensureContent]);

  /* ── Tin hot: lọc theo tuyến / nguồn / chữ đang chọn ── */
  const hotShown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return hotEvents.filter((ev) => {
      const its = ev.items as InboxPost[];
      if (sourceFilter !== null && !its.some((i) => i.sourceId === sourceFilter)) return false;
      if (laneFilter !== 'ALL' && !its.some((i) => laneOfPost(i) === laneFilter)) return false;
      if (q && !ev.title.toLowerCase().includes(q) && !its.some((i) => (i.title || i.caption || '').toLowerCase().includes(q))) return false;
      return true;
    });
  }, [hotEvents, sourceFilter, laneFilter, query, laneOfPost]);
  const dropHot = (ids: number[]) => {
    const gone = new Set(ids);
    setHotEvents((evs) => evs.map((ev) => ({ ...ev, items: ev.items.map((i) => (gone.has(i.inboxId) ? { ...i, status: 'QUEUED' } : i)) })).filter((ev) => ev.items.some((i) => i.status === 'NEW')));
  };

  useEffect(() => {
    if (!active && visible.length > 0) setActiveId(visible[0].inboxId);
  }, [active, visible]);

  useEffect(() => setImgIdx(0), [activeId]);

  const countByLane = useMemo(() => {
    const m: Record<string, number> = {};
    posts.forEach((p) => {
      if (!!p.fromTelegram !== (view === 'TELEGRAM')) return;
      const k = laneOfPost(p);
      m[k] = (m[k] || 0) + 1;
    });
    return m;
  }, [posts, laneOfPost, view]);

  const countBySource = useMemo(() => {
    const m: Record<number, number> = {};
    posts.forEach((p) => {
      if (!!p.fromTelegram !== (view === 'TELEGRAM')) return;
      if (p.sourceId) m[p.sourceId] = (m[p.sourceId] || 0) + 1;
    });
    return m;
  }, [posts, view]);

  // Nguồn tiếng Việt lên đầu, nguồn nước ngoài xuống cuối; trong từng nhóm nguồn tin cậy cao lên trước
  const srcQ = sourceQuery.trim().toLowerCase();
  const laneSources = sources
    // Kho link Telegram là nguồn ảo, đã có tab "Từ Telegram" riêng
    .filter((s) => s.type !== 'TELEGRAM')
    // Tin theo từ khoá đã bỏ: nguồn tắt thì không bày ra nữa
    .filter((s) => s.autoScan || sourceKindLabel(s.type, s.url) !== 'Tin theo từ khoá')
    // Page tỉnh thành đã tắt cũng vậy; bật lại trong Kho nguồn thì hiện lại
    .filter((s) => s.autoScan || s.continuous || !PROVINCE_FB.test(s.name))
    .filter((s) => laneFilter === 'ALL' || laneOfSource(s) === laneFilter)
    .filter((s) => !srcQ || `${s.name} ${s.url}`.toLowerCase().includes(srcQ))
    // Nguồn lỗi lên đầu (để thấy mà sửa) → nguồn Việt → tin cậy cao
    .map((s, i) => ({ s, i, e: isSourceErr(s) ? 0 : 1, f: s.category === 'Báo nước ngoài' ? 1 : 0, t: trustOfSource(s) }))
    .sort((a, b) => a.e - b.e || a.f - b.f || b.t - a.t || a.i - b.i)
    .map((x) => x.s);
  const hasUnassigned = sources.some((s) => !s.laneId) || (countByLane[NO_LANE] || 0) > 0;

  /* ── Hành động ── */
  const removeLocal = (ids: number[]) => {
    const done = new Set(ids);
    ids.forEach((id) => justRemoved.current.set(id, Date.now()));
    dropHot(ids);
    const idx = visible.findIndex((p) => p.inboxId === activeId);
    const nextActive = visible.slice(idx + 1).find((p) => !done.has(p.inboxId)) || visible.find((p) => !done.has(p.inboxId));
    setPosts((prev) => prev.filter((p) => !done.has(p.inboxId)));
    setChecked((prev) => new Set([...prev].filter((id) => !done.has(id))));
    setActiveId(nextActive?.inboxId ?? null);
  };

  const mark = async (list: InboxPost[], status: 'QUEUED' | 'DISMISSED') => {
    const ids = idsWithDups(list.map((p) => p.inboxId));
    if (ids.length === 0) return;
    try {
      const res = await api.post('/viral-sources/inbox/mark', { ids, status });
      if (typeof res.data?.newCount === 'number') setAutoScan((s) => (s ? { ...s, newCount: res.data.newCount } : s));
      removeLocal(ids);
    } catch {
      message.error('Không cập nhật được trạng thái bài.');
    }
  };

  const targetList = (): InboxPost[] => {
    if (checked.size > 0) return posts.filter((p) => checked.has(p.inboxId));
    return active ? [active] : [];
  };

  const laneOfList = (list: InboxPost[]): Lane | null => {
    const keys = new Set(list.map(laneOfPost));
    if (keys.size !== 1) return null;
    const k = [...keys][0];
    return k === NO_LANE ? null : laneById.get(Number(k)) || null;
  };

  const toStudio = async (input: InboxPost[]) => {
    if (input.length === 0) return;
    const list = await ensureContent(input);
    const articles = list.map((p) => {
      // Video YouTube: làm ảnh tin từ ảnh bìa (không tải video về)
      const isVideo = p.mediaType === 'VIDEO' && p.kind !== 'YOUTUBE';
      const images = isVideo ? (p.previewCover ? [p.previewCover] : []) : p.images?.length ? p.images : p.previewCover ? [p.previewCover] : [];
      const firstLine = p.title || (p.caption || '').split('\n').find((l) => l.trim()) || p.url;
      const k = laneOfPost(p);
      const lane = k === NO_LANE ? null : laneById.get(Number(k));
      return {
        url: p.url,
        title: firstLine.slice(0, 200),
        content: p.fullText && p.content ? p.content : p.caption || '',
        sapo: p.fullText ? p.sapo : undefined,
        source: p.sourceGroup || '',
        images,
        coverImage: images[0],
        // Bài báo: để Studio tự cào toàn văn + đủ ảnh từ link; bài mạng xã hội đã có sẵn nội dung
        // Bài báo đã cào sẵn toàn văn lúc quét → Studio dùng luôn, không mở trình duyệt cào lại
        preScraped: p.kind !== 'NEWS' || !!(p.fullText && p.content),
        isVideo,
        // Tuyến có kênh Studio → bài vào Studio đã gán sẵn khung/logo/màu của kênh đó
        channelId: lane?.studioChannelId || undefined,
      };
    });
    mark(list, 'QUEUED');
    navigate('/dashboard/news-studio', { state: { studioArticles: articles } });
  };

  /* ── Duyệt nhanh kiểu quẹt thẻ ── */
  const [swipeOpen, setSwipeOpen] = useState(false);
  /** REVIEW = bài từ nguồn tự cài; FILTER = đúng danh sách đang lọc */
  const [swipeMode, setSwipeMode] = useState<'REVIEW' | 'FILTER'>('FILTER');
  const openSwipe = (mode: 'REVIEW' | 'FILTER') => { setSwipeMode(mode); setSwipeOpen(true); };
  const swipeCard = (p: InboxPost): SwipePost => ({
    inboxId: p.inboxId,
    url: p.url,
    title: p.titleVi || headlineOf(p),
    text: p.content || p.caption || p.sapo || '',
    source: srcName(p),
    author: p.author,
    when: whenOf(p),
    images: p.images?.length ? p.images : p.previewCover ? [p.previewCover] : [],
    isVideo: p.mediaType === 'VIDEO',
    videoUrl: p.videoUrl,
    canRefreshVideo: p.kind === 'THREADS',
    mediaCount: p.mediaCount,
    stats: [reasons.get(p.inboxId), p.kind === 'NEWS' ? '' : `${fmt(p.reactions)} thích · ${fmt(p.comments)} bình luận · ${fmt(p.shares)} chia sẻ`]
      .filter(Boolean).join(' · ') || undefined,
    needsContent: !!p.contentLen && p.content == null,
  });
  const endSwipe = (picked: number[], dismissed: number[], next: 'NONE' | 'QUEUE' | 'COMPOSE' | 'SCHEDULE') => {
    setSwipeOpen(false);
    if (dismissed.length > 0) {
      const all = idsWithDups(dismissed);
      const own = new Set(dismissed);
      const extra = all.filter((id) => !own.has(id)); // bài chính đã lưu ngay lúc quẹt, còn các bản trùng
      if (extra.length > 0) {
        api.post('/viral-sources/inbox/mark', { ids: extra, status: 'DISMISSED' })
          .catch(() => message.error('Chưa bỏ qua được các bản trùng, chúng sẽ hiện lại lần sau.'));
      }
      removeLocal(all);
    }
    setChecked(new Set(picked));
    const ids = new Set(picked);
    if (next === 'QUEUE') openQueue(posts.filter((p) => ids.has(p.inboxId)));
    if (next === 'COMPOSE') toCompose(posts.filter((p) => ids.has(p.inboxId)));
    if (next === 'SCHEDULE') toSchedule(posts.filter((p) => ids.has(p.inboxId)));
  };

  /** Ghi dấu "Đã lấy" để biết bài đang được soạn dở ở trang khác. */
  const markTaken = (list: InboxPost[]) => {
    const next = new Map(taken);
    idsWithDups(list.map((p) => p.inboxId)).forEach((id) => next.set(id, Date.now()));
    setTaken(next);
    try { localStorage.setItem(TAKEN_KEY, JSON.stringify([...next])); } catch { /* bộ nhớ trình duyệt đầy → chỉ mất dấu "Đã lấy" */ }
  };

  /** Sang Đăng bằng Graph API: Facebook giữ lịch và tự đăng. Bài chỉ rời Hộp bài khi Facebook đã nhận lịch. */
  const toSchedule = (list: InboxPost[]) => {
    if (list.length === 0) return;
    markTaken(list);
    const schedule: ScheduleHandoff = {
      posts: list.map((p) => ({ url: p.url, inboxIds: idsWithDups([p.inboxId]) })),
      target: laneOfList(list)?.targetFanpageId,
    };
    navigate('/dashboard/graph-api', { state: { schedule } });
  };

  /** Sang form đăng để chọn nhiều page và nhóm. Bài chỉ rời Hộp bài khi đã vào hàng đợi (máy chủ tự đánh dấu). */
  const toCompose = (list: InboxPost[]) => {
    if (list.length === 0) return;
    localStorage.setItem('toolzutter_prefill_playwright_urls', list.map((p) => p.url).join('\n'));
    markTaken(list);
    navigate('/dashboard/playwright');
  };

  const openQueue = (list: InboxPost[]) => {
    if (list.length === 0) return;
    setQueueFanpage(laneOfList(list)?.targetFanpageId || undefined);
    setQueueTarget(list);
  };

  const submitQueue = async () => {
    if (!queueTarget || queueTarget.length === 0) return;
    setQueueBusy(true);
    try {
      const res = await api.post('/queue/add-from-urls', {
        urls: queueTarget.map((p) => p.url),
        ...schedulePayload(queueSchedule),
        ...(queueFanpage ? { targetFanpageId: queueFanpage } : {}),
        customCaptions: queueTarget.map((p) => (p.fromTelegram ? p.caption || '' : p.caption || `Bài đăng từ ${p.sourceGroup || 'Facebook'}`)),
        // Bài video: để trống → máy chủ cào lại link lấy video thật (ảnh bìa không phải video). YouTube chỉ dùng ảnh bìa.
        customMediaUrls: queueTarget.map((p) => (p.mediaType === 'VIDEO' && p.kind !== 'YOUTUBE'
          ? ''
          : (p.images?.length ? p.images : p.previewCover ? [p.previewCover] : []).join(','))),
      });
      message.success(res.data?.message || `Đã đưa ${queueTarget.length} bài vào hàng đợi.`);
      await mark(queueTarget, 'QUEUED');
      setQueueTarget(null);
    } catch (err: any) {
      message.error(err?.response?.data?.error || 'Không thêm được vào hàng đợi.');
    } finally {
      setQueueBusy(false);
    }
  };

  const dismiss = (list: InboxPost[]) => {
    if (list.length === 0) return;
    mark(list, 'DISMISSED');
    if (list.length > 1) message.info(`Đã bỏ qua ${list.length} bài.`);
  };

  const [continuousOpen, setContinuousOpen] = useState(false);
  const setContinuous = async (s: Source, on: boolean) => {
    try {
      await api.patch(`/viral-sources/${s.id}`, { continuous: on ? true : null });
      await reloadSources();
      message.success(on
        ? `Đã đưa "${s.name}" vào nguồn cào liên tục.${autoScan?.targetMinutes ? '' : ' Nhịp quét đang tắt, bấm "Thêm page, group" để bật.'}`
        : `Đã bỏ "${s.name}" khỏi nguồn cào liên tục.`);
    } catch {
      message.error('Không lưu được thay đổi.');
    }
  };

  const setTargetMinutes = async (minutes: number) => {
    try {
      const res = await api.put('/viral-sources/auto-scan', { targetMinutes: minutes });
      setAutoScan((s) => ({ ...(s || ({} as AutoScanState)), ...res.data }));
      void setKeepAwake(minutes > 0 && res.data?.machineEnabled !== false);
      message.success(minutes > 0
        ? `Đã bật cào liên tục mỗi ${minutes >= 60 ? `${minutes / 60} giờ` : `${minutes} phút`}. Lượt đầu chạy trong ~1 phút.${isTauri() ? ' Máy sẽ không tự ngủ khi app đang mở.' : ''}`
        : 'Đã tắt cào liên tục.');
    } catch {
      message.error('Không lưu được cài đặt quét.');
    }
  };

  const setMachine = async (on: boolean) => {
    try {
      const res = await api.put('/viral-sources/auto-scan', { machineEnabled: on });
      setAutoScan(res.data);
      void setKeepAwake(on && Number(res.data?.targetMinutes) > 0);
      message.success(on ? `Máy này sẽ tự lấy bài.${isTauri() ? ' Máy không tự ngủ khi app đang mở.' : ''}` : 'Đã dừng tự lấy bài trên máy này. Lịch đăng vẫn chạy.');
    } catch {
      message.error('Không đổi được công tắc.');
    }
  };

  const setTargetParallel = async (n: number) => {
    try {
      const res = await api.put('/viral-sources/auto-scan', { targetParallel: n });
      setAutoScan(res.data);
    } catch {
      message.error('Không lưu được số nguồn cào cùng lúc.');
    }
  };

  const scanTargetsNow = async () => {
    try {
      const res = await api.post('/viral-sources/scan-targets-now');
      setAutoScan((s) => ({ ...(s || ({} as AutoScanState)), ...res.data }));
      message.success(res.data?.started ? 'Đang quét các nguồn cào liên tục. Bài mới sẽ vào hộp.' : 'Đang có lượt cào liên tục chạy, đợi xong nhé.');
    } catch {
      message.error('Không bắt đầu quét được.');
    }
  };

  // Đang bật quét mục tiêu: cập nhật trạng thái mỗi 30s, lượt quét vừa xong thì tải lại hộp bài để thấy bài mới
  const targetWasRunning = useRef(false);
  useEffect(() => {
    if (!autoScan?.targetMinutes && !autoScan?.targetRunning && !autoScan?.keywordRunning) return;
    const t = window.setInterval(async () => {
      try {
        const res = await api.get('/viral-sources/auto-scan');
        setAutoScan((s) => ({ ...(s || ({} as AutoScanState)), ...res.data }));
        if (continuousOpen) reloadSources(); // đang xem danh sách nguồn thì giờ cào phải đúng
      } catch { /* bỏ qua, lần sau thử lại */ }
    }, 30_000);
    return () => window.clearInterval(t);
  }, [autoScan?.targetMinutes, autoScan?.targetRunning, autoScan?.keywordRunning, continuousOpen, reloadSources]);
  useEffect(() => { if (continuousOpen) reloadSources(); }, [continuousOpen, reloadSources]);
  useEffect(() => {
    const now = !!autoScan?.targetRunning || !!autoScan?.keywordRunning;
    if (targetWasRunning.current && !now) reloadInboxAndSources();
    targetWasRunning.current = now;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoScan?.targetRunning, autoScan?.keywordRunning]);

  // Vòng ngó vừa lấy được bài mới → hiện ngay, khỏi chờ lượt quét của nick
  const lastPeekAdded = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!autoScan) return;
    const at = autoScan.peekAddedAt ?? null;
    if (lastPeekAdded.current !== undefined && at && at !== lastPeekAdded.current) reloadInboxAndSources();
    lastPeekAdded.current = at;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoScan?.peekAddedAt]);

  const scanAll = async () => {
    try {
      const res = await api.post('/viral-sources/scan-now');
      setAutoScan((s) => ({ ...(s || ({} as AutoScanState)), ...res.data }));
      message.success(res.data?.started ? 'Đã bắt đầu quét toàn bộ nguồn. Bài mới sẽ vào hộp.' : 'Đang có lượt quét chạy, đợi xong nhé.');
    } catch {
      message.error('Không bắt đầu quét được.');
    }
  };

  const [scanningOne, setScanningOne] = useState<number | null>(null);
  const scanOne = async (s: Source) => {
    const name = sourceTitle(s.name);
    const hide = message.loading(`Đang cào ${name}…`, 0);
    setScanningOne(s.id);
    try {
      const { data } = await api.post(`/viral-sources/${s.id}/scan`);
      if (data?.success === false) message.error(`Chưa cào được ${name}: ${data.error || 'thử lại sau ít phút'}`);
      else message.success(data?.added > 0 ? `${name}: có ${data.added} bài mới.` : `${name}: chưa có bài mới.`);
      reloadInboxAndSources();
    } catch (err: any) {
      message.error(err?.response?.data?.error || `Không cào được ${name}.`);
    } finally {
      hide();
      setScanningOne(null);
    }
  };

  /* ── Ô nhập chung ── */
  const submitEntry = async () => {
    const raw = entry.trim();
    if (!raw) return;
    const kind = classifyInput(raw);
    if (kind === 'KEYWORD') {
      onKeywordHunt(raw);
      return;
    }
    if (kind === 'ARTICLE') {
      navigate('/dashboard/news-studio', {
        state: { studioArticles: [{ url: raw, channelId: currentLane?.studioChannelId || undefined }] },
      });
      return;
    }
    setEntryBusy(true);
    try {
      const isReddit = kind === 'REDDIT_SOURCE';
      const isRss = kind === 'RSS_SOURCE';
      const url = isReddit && !/^https?:/i.test(raw) ? raw.replace(/^\/?/, '').replace(/\/$/, '') : raw;
      const res = await api.post('/viral-sources', {
        url,
        type: isReddit ? 'REDDIT' : isRss ? 'RSS' : kind === 'SITE_SOURCE' ? 'SITE' : kind === 'YOUTUBE_SOURCE' ? 'RSS' : kind === 'THREADS_SOURCE' ? 'THREADS' : url.includes('/groups/') ? 'GROUP' : 'PAGE',
        description: isReddit ? 'Subreddit Reddit' : isRss ? 'Báo (RSS)' : 'Nguồn người dùng lưu',
        ...(currentLane ? { laneId: currentLane.id } : {}),
      });
      const saved: Source = res.data;
      message.success(`Đã thêm nguồn "${saved?.name || url}"${currentLane ? ` vào tuyến ${currentLane.name}` : ''}. Bấm "Quét" để lấy bài ngay.`);
      setEntry('');
      loadAll();
    } catch (err: any) {
      message.error(err?.response?.data?.error || 'Không thêm được nguồn.');
    } finally {
      setEntryBusy(false);
    }
  };

  /** Lịch tự quét của tuyến: tuyến có chu kỳ riêng → lần trước + chu kỳ; không thì theo lịch chung. */
  const laneScanText = (lane: Lane) => {
    if (!lane.autoScan) return 'Đang tắt';
    const last = lane.lastScanAt ? dayjs(lane.lastScanAt) : null;
    const lastTxt = '';
    if (lane.scanIntervalHours) {
      const next = last ? last.add(lane.scanIntervalHours, 'hour') : null;
      const nextTxt = !next || next.isBefore(dayjs()) ? 'sắp quét' : `tiếp lúc ${next.format('HH:mm')}`;
      return `Mỗi ${lane.scanIntervalHours} giờ · ${nextTxt}${lastTxt}`;
    }
    if (!autoScan?.enabled) return `Lịch chung đang tắt${lastTxt}`;
    const next = autoScan.nextRunAt ? dayjs(autoScan.nextRunAt) : null;
    return `Mỗi ${autoScan.intervalHours} giờ (lịch chung)${next ? ` · tiếp lúc ${next.format('HH:mm')}` : ''}${lastTxt}`;
  };

  const entryKind = entry.trim() ? classifyInput(entry) : null;
  const entryHint =
    entryKind === 'KEYWORD'
      ? 'Enter: săn bài theo từ khoá'
      : entryKind && entryKind.endsWith('SOURCE')
        ? `Enter: thêm nguồn${currentLane ? ` vào ${currentLane.name}` : ''}`
        : entryKind === 'ARTICLE'
          ? 'Enter: mở bài trong Studio'
          : '';

  /* ── Phím tắt: J/K lướt, A sang Studio, Q hàng đợi, X bỏ qua, Space chọn ── */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (swipeOpen || queueTarget || newLaneOpen || editLane || e.metaKey || e.ctrlKey || e.altKey) return;
      const idx = visible.findIndex((p) => p.inboxId === activeId);
      const go = (d: number) => {
        const next = visible[Math.min(visible.length - 1, Math.max(0, idx + d))];
        if (!next) return;
        setActiveId(next.inboxId);
        if (visible.indexOf(next) >= limit) setLimit((l) => l + PAGE_SIZE);
        requestAnimationFrame(() =>
          gridRef.current?.querySelector(`[data-id="${next.inboxId}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }),
        );
      };
      const k = e.key.toLowerCase();
      if (k === 'j' || e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); go(1); }
      else if (k === 'k' || e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); go(-1); }
      else if (k === 'a') { e.preventDefault(); toStudio(targetList()); }
      else if (k === 'q') { e.preventDefault(); openQueue(targetList()); }
      else if (k === 'x') { e.preventDefault(); dismiss(targetList()); }
      else if (e.key === ' ' && active) {
        e.preventDefault();
        setChecked((prev) => {
          const n = new Set(prev);
          if (n.has(active.inboxId)) n.delete(active.inboxId);
          else n.add(active.inboxId);
          return n;
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Hàm cho thẻ bài giữ nguyên suốt vòng đời trang, thẻ mới khỏi vẽ lại vô ích
  const cardActions = useMemo<CardActions>(() => ({
    open: setActiveId,
    broken: (u) => setBrokenImg((prev) => (prev.has(u) ? prev : new Set(prev).add(u))),
    toggle: (id) => setChecked((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    }),
  }), []);
  const toggleCheck = (id: number) =>
    setChecked((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  /* ── Giao diện ── */
  const reviewSource = sourceFilter !== null ? sourceTitle(sourceById.get(sourceFilter)?.name || '') : '';
  const [aiSums, setAiSums] = useState<Record<number, { gist: string; points: string[] }>>({});
  const [summarizing, setSummarizing] = useState<number | null>(null);
  const summarizeActive = async () => {
    if (!active) return;
    // Key trên máy (Cấu hình AI) nếu có; không có thì máy chủ dùng key của nó
    const apiKey = getStoredGeminiKeys() || undefined;
    const id = active.inboxId;
    setSummarizing(id);
    try {
      const res = await api.post(`/viral-sources/inbox/${id}/summary`, { apiKey });
      if (res.data?.success) setAiSums((m) => ({ ...m, [id]: res.data.summary }));
      else message.error(res.data?.error || 'Không tóm tắt được');
    } catch (e: any) {
      message.error(e?.response?.data?.error || 'Không tóm tắt được');
    } finally {
      setSummarizing((cur) => (cur === id ? null : cur));
    }
  };
  const activeAiSum = active ? aiSums[active.inboxId] || active.aiSummary : undefined;
  const activeQuickSum = useMemo(() => (active && !activeAiSum ? quickSummary(active) : []), [active, activeAiSum]);
  const activeImages = active ? (active.images?.length ? active.images : active.previewCover ? [active.previewCover] : []) : [];
  const fanpageOptions = connections
    .filter((c) => !c.paused)
    .map((c) => ({
      value: connValue(c),
      label: `${c.pageName} · ${c.platform === 'FACEBOOK_GROUP' ? 'Nhóm' : c.platform === 'FACEBOOK_PROFILE' ? 'Trang cá nhân' : 'Fanpage'} #${c.id}${c.accountType === 'PAGE_TOKEN' || c.graphPosting ? ' · Graph API' : ''}`,
    }));
  const queueLane = queueTarget ? laneOfList(queueTarget) : null;

  const backToPick = () => {
    if (autoNew.current) setSortBy('PICK');
    autoNew.current = false;
  };
  const renderSource = (s: Source) => {
  const isErr = isSourceErr(s);
  const isRetry = s.lastScanStatus === 'RETRY';
  // Đọc được nhưng cần xem lại (báo ngừng cập nhật link, có thể sót bài)
  const warning = !s.lastScanError && s.lastScanNote ? s.lastScanNote : '';
  const title = sourceTitle(s.name);
  // Nguồn tự thêm: một dòng tên + số bài; giờ quét, loại nguồn xem ở "Thêm page, group"
  const own = typeof s.continuous === 'boolean';
  const watched = !!autoScan?.peekIds?.includes(s.id);
  return (
    <div key={s.id} className={`ch-source ${own ? 'is-own' : ''} ${own && !s.continuous ? 'is-off' : ''} ${sourceFilter === s.id ? 'is-active' : ''}`}>
      <button type="button" className="ch-source-main" onClick={() => {
        const next = sourceFilter === s.id ? null : s.id;
        setSourceFilter(next);
        // "Đáng đăng" chỉ giữ vài bài nổi nhất; đã chọn đúng một nguồn thì bày hết bài của nguồn đó
        if (next !== null && sortBy === 'PICK') { autoNew.current = true; setSortBy('NEW'); }
        else if (next === null) backToPick();
        // Hộp bài tải đã hơn 2 phút → nguồn có thể vừa quét thêm bài: tải lại nền (bản lite có cache, nhanh)
        if (next !== null && Date.now() - inboxLoadedAt.current > 120_000) reloadInboxAndSources();
      }} title={s.lastScanError ? `${s.name}\n${isRetry ? 'Tạm hoãn' : 'Lỗi quét'}: ${s.lastScanError}` : warning ? `${s.name}\n${warning}` : s.name}>
        <span className="ch-source-logo">
          <SourceLogo url={s.url} type={s.type} logoUrl={s.logoUrl} name={s.name} size={26} />
          <i className={`ch-dot ${own && watched ? 'is-ok' : isErr ? 'is-err' : isRetry || warning ? 'is-retry' : s.autoScan ? 'is-ok' : ''}`} />
        </span>
        {/* "Báo · Chuyên mục": tên báo dòng trên, chuyên mục dòng dưới → các mục cùng báo không bị trông giống hệt nhau */}
        <span className="ch-source-name">
          {title.includes(' · ') ? title.slice(0, title.lastIndexOf(' · ')) : title}
        </span>
        {own ? (
          <span className="ch-source-meta">{!s.continuous ? 'Đang tắt' : isErr && !watched ? <span className="ch-src-bad">Lỗi</span> : !s.lastScannedAt && s.type === 'GROUP' ? <span title="Lần cào đầu lấy tới 100 bài, mỗi group mất vài phút">{scanningOne === s.id || autoScan?.targetCurrentSource?.includes(s.name) ? 'Đang cào' : 'Chờ cào'}</span> : fmt(countBySource[s.id] || 0)}</span>
        ) : <span className="ch-source-meta">
          {title.includes(' · ') ? <span className="ch-source-section">{title.slice(title.lastIndexOf(' · ') + 3)}</span> : sourceKindLabel(s.type, s.url)}
          {countBySource[s.id] ? <> · <b>{fmt(countBySource[s.id])}</b> bài</> : null}
          {s.lastScannedAt ? ` · ${dayjs(s.lastScannedAt).isSame(dayjs(), 'day') ? dayjs(s.lastScannedAt).format('HH:mm') : dayjs(s.lastScannedAt).format('DD/MM')}` : ''}
        </span>}
      </button>
      <Dropdown
        trigger={['click']}
        menu={{
          items: [
            { key: 'scan', icon: <ReloadOutlined />, label: 'Quét nguồn này ngay' },
            { key: 'open', icon: <ExportOutlined />, label: 'Mở link nguồn' },
            { key: 'continuous', icon: <ThunderboltOutlined />, label: s.continuous ? 'Bỏ cào liên tục' : 'Cào liên tục' },
            { type: 'divider' },
            {
              key: 'lane',
              label: 'Chuyển sang tuyến',
              children: [
                ...lanes.map((l) => ({ key: `lane:${l.id}`, label: l.name, disabled: s.laneId === l.id })),
                { key: `lane:${NO_LANE}`, label: 'Chưa xếp tuyến', disabled: !s.laneId },
              ],
            },
            {
              key: 'trust',
              label: `Độ tin cậy · ${trustOfSource(s)}/5`,
              children: [
                ...[5, 4, 3, 2, 1].map((t) => ({ key: `trust:${t}`, label: `${t} · ${TRUST_LABELS[t]}`, disabled: s.trust === t })),
                { key: 'trust:auto', label: 'Để app tự chọn', disabled: !s.trust },
              ],
            },
          ],
          onClick: ({ key }) => {
            if (key === 'scan') scanOne(s);
            else if (key === 'continuous') setContinuous(s, !s.continuous);
            else if (key === 'open') window.open(s.url.startsWith('http') ? s.url : `https://www.reddit.com/${s.url}`, '_blank', 'noopener');
            else if (key.startsWith('lane:')) moveSourceToLane(s, key.slice(5));
            else if (key.startsWith('trust:')) setSourceTrust(s, key === 'trust:auto' ? null : Number(key.slice(6)));
          },
        }}
      >
        <Button type="text" size="small" className="ch-source-more" icon={<EllipsisOutlined />} />
      </Dropdown>
    </div>
  );
  };
  const laneRows: { key: string; name: string; lane?: Lane }[] = [
    ...lanes.map((l) => ({ key: String(l.id), name: l.name, lane: l })),
    ...(hasUnassigned ? [{ key: NO_LANE, name: 'Chưa xếp tuyến' }] : []),
  ];
  // Gom nguồn theo LOẠI (báo trong nước, Facebook, Threads…) — tuyến đã có danh sách riêng ở trên.
  // "Tất cả": mặc định gập; trong một tuyến: mặc định mở. Đang gõ tìm thì hiện phẳng.
  // Page, group, từ khoá người dùng tự thêm bày sẵn; báo và kênh có sẵn trong danh mục gập vào một dòng
  const ownSources = laneSources.filter((s) => typeof s.continuous === 'boolean').sort((a, b) => Number(!!b.continuous) - Number(!!a.continuous) || a.name.localeCompare(b.name, 'vi'));
  const builtInSources = laneSources.filter((s) => typeof s.continuous !== 'boolean');
  const groupedSources = srcQ
    ? null
    : (() => {
        const map = new Map<string, Source[]>();
        builtInSources.forEach((s) => {
          const k = sourceGroupOf(s);
          if (!map.has(k)) map.set(k, []);
          map.get(k)!.push(s);
        });
        return [...map.entries()]
          .sort((a, b) => groupRank(a[0]) - groupRank(b[0]))
          .map(([key, items]) => ({ key, name: key, items, errors: items.filter(isSourceErr).length }));
      })();
  const isGroupOpen = (key: string) => toggledSourceGroups.has(key);
  const toggleSourceGroup = (key: string) =>
    setToggledSourceGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });


  const BUILT_IN = '__co_san';
  const builtInOpen = isGroupOpen(BUILT_IN);

  // Nguồn của tuyến đang chọn, bày ngay dưới tên tuyến
  const laneTree = (
    <div className="ch-tree">
      {(ownSources.length > 12 || builtInOpen || srcQ) && (
        <Input
          allowClear
          size="small"
          className="ch-src-search"
          prefix={<SearchOutlined />}
          placeholder="Tìm nguồn"
          value={sourceQuery}
          onChange={(e) => setSourceQuery(e.target.value)}
        />
      )}
      {ownSources.map(renderSource)}
      {!srcQ && (
        <button type="button" className="ch-src-add" onClick={() => setContinuousOpen(true)}>
          <PlusOutlined /> Thêm page, group
        </button>
      )}
      {srcQ && builtInSources.map(renderSource)}
      {srcQ && laneSources.length === 0 && <div className="ch-muted">{`Không có nguồn nào khớp "${sourceQuery.trim()}".`}</div>}
      {!srcQ && builtInSources.length > 0 && (
        <button type="button" className={`ch-src-group-head ch-src-builtin ${builtInOpen ? 'is-open' : ''}`} aria-expanded={builtInOpen} onClick={() => toggleSourceGroup(BUILT_IN)}>
          <RightOutlined className="ch-src-group-caret" />
          <span className="ch-src-group-name">Báo và kênh có sẵn</span>
          <em>{builtInSources.length}</em>
        </button>
      )}
      {builtInOpen && groupedSources
        ? groupedSources.map((g) => {
            const open = isGroupOpen(g.key);
            return (
              <div key={g.key} className={`ch-src-group ${open ? 'is-open' : ''}`}>
                <button type="button" className="ch-src-group-head" onClick={() => toggleSourceGroup(g.key)}>
                  <RightOutlined className="ch-src-group-caret" />
                  <span className="ch-src-group-name">{g.name}</span>
                  {g.errors > 0 && <span className="ch-src-group-err">{g.errors} lỗi</span>}
                  <em>{g.items.length}</em>
                </button>
                {open && g.items.map(renderSource)}
              </div>
            );
          })
        : null}
    </div>
  );

  return (
    <div className="ch">
      <div className="ch-top">{modeTabs}</div>

      <div className="ch-body">
        {/* ── TRÁI: tuyến + nguồn ── */}
        <aside className="ch-side">
          <div className="ch-side-head">
            <span>Tuyến content</span>
            <span>
              <Tooltip title="Tạo tuyến mới">
                <Button type="text" size="small" icon={<PlusOutlined />} onClick={() => setNewLaneOpen(true)} />
              </Tooltip>
              <Dropdown
                trigger={['click']}
                menu={{
                  items: [
                    { key: 'catalog', label: 'Thêm từ kho nguồn', onClick: openCatalog },
                    { key: 'scanAll', label: autoScan?.running ? 'Đang quét tất cả…' : 'Quét tất cả nguồn ngay', disabled: !!autoScan?.running, onClick: scanAll },
                    { type: 'divider' as const },
                    { key: 'export', label: 'Xuất template (tuyến + nguồn)', onClick: exportTemplate },
                    { key: 'import', label: 'Nhập template từ file', onClick: () => templateInput.current?.click() },
                    { key: 'default', label: 'Nạp bộ nguồn mặc định', onClick: applyDefaultTemplate },
                    ...(isTauri() ? [{ key: 'sync', label: 'Đồng bộ template công ty', onClick: syncCompanyTemplate }] : []),
                  ],
                }}
              >
                <Button type="text" size="small" icon={<EllipsisOutlined />} />
              </Dropdown>
              <input
                ref={templateInput}
                type="file"
                accept=".json,application/json"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) importTemplate(f);
                }}
              />
            </span>
          </div>
          <div className="ch-lanes">
            <button type="button" className={`ch-lane ${laneFilter === 'ALL' && sourceFilter === null ? 'is-active' : ''}`} onClick={() => { setLaneFilter('ALL'); setSourceFilter(null); backToPick(); }}>
              <span>Tất cả</span>
              <em>{fmt(view === 'TELEGRAM' ? tgCount : posts.length - tgCount)}</em>
            </button>
            {laneRows.map((r) => (
              <div key={r.key} className="ch-lane-node">
                <div className={`ch-lane-row ${laneFilter === r.key && sourceFilter === null ? 'is-active' : ''}`}>
                  <button type="button" className="ch-lane" aria-expanded={laneFilter === r.key} onClick={() => { setLaneFilter(r.key); setSourceFilter(null); setSourceQuery(''); backToPick(); }}>
                    <span>{r.name}</span>
                    <em>{fmt(countByLane[r.key] || 0)}</em>
                  </button>
                </div>
                {laneFilter === r.key && laneTree}
              </div>
            ))}
          </div>

          <div className="ch-scan">
            <div className="ch-machine">
              <span>Máy này tự lấy bài</span>
              <Switch size="small" checked={machineOn(autoScan)} disabled={!autoScan} onChange={setMachine} aria-label="Máy này tự lấy bài" />
            </div>
            {autoScan && autoScan.machineEnabled === undefined && (
              <div className="ch-old-backend">Máy chủ còn chạy bản cũ nên thiếu nguồn mới. Tắt app rồi mở lại bằng start.bat (Mac: start.sh).</div>
            )}
            <Button block type="primary" className="ch-review-btn" disabled={reviewDeck.length === 0} onClick={() => openSwipe('REVIEW')} title={reviewSource ? `Chỉ duyệt bài của ${reviewSource}` : undefined}>
              <span>{reviewSource ? `Duyệt ${reviewSource}` : 'Duyệt bài'}</span>{reviewDeck.length > 0 ? ` (${reviewDeck.length})` : ''}
            </Button>
            {sourceFilter !== null && sourceById.get(sourceFilter) && (
              <Button block icon={<ReloadOutlined />} loading={scanningOne === sourceFilter} onClick={() => scanOne(sourceById.get(sourceFilter)!)}>
                Cào nguồn này ngay
              </Button>
            )}
            <div className="ch-scan-line">
              <span>
                {autoScan?.targetRunning
                  ? `Đang cào ${autoScan.targetCurrentSource || '…'}`
                  : autoScan?.keywordRunning ? 'Đang tìm theo từ khoá'
                  : machineOn(autoScan) && autoScan?.targetMinutes
                    ? `${autoScan.targetCount ?? 0} group, page · mỗi ${autoScan.targetMinutes} phút${autoScan.targetNextRunAt ? ` · ${dayjs(autoScan.targetNextRunAt).format('HH:mm')}` : ''}`
                    : 'Cào group, page đang tắt'}
              </span>
              {!!autoScan?.targetMinutes && !autoScan.targetRunning && (
                <Tooltip title="Cào ngay">
                  <Button type="text" size="small" icon={<ReloadOutlined />} onClick={scanTargetsNow} aria-label="Cào group, page ngay" />
                </Tooltip>
              )}
            </div>
            {laneFilter === 'ALL' && <Button block onClick={() => setContinuousOpen(true)}>Thêm page, group</Button>}
          </div>
        </aside>

        {/* ── GIỮA: ô nhập chung + hộp bài ── */}
        <section className="ch-main">
          <div className="ch-entry">
            <Input
              size="large"
              allowClear
              prefix={<SearchOutlined />}
              placeholder="Dán link nguồn, bài báo hoặc gõ từ khoá để săn bài"
              value={entry}
              onChange={(e) => setEntry(e.target.value)}
              onPressEnter={submitEntry}
              suffix={entryHint ? <span className="ch-entry-hint">{entryHint}</span> : undefined}
            />
            {(entryKind || entryBusy) && (
              <Button type="primary" size="large" loading={entryBusy} onClick={submitEntry}>
                {entryKind === 'KEYWORD' ? 'Săn bài' : entryKind === 'ARTICLE' ? 'Mở Studio' : 'Thêm nguồn'}
              </Button>
            )}
            {view === 'POSTS' && !entryKind && !entryBusy && (
              <Button size="large" disabled={visible.length === 0} onClick={() => openSwipe('FILTER')}>Duyệt nhanh</Button>
            )}
          </div>

          {view !== 'HOT' && checked.size > 0 && (
            <div className="ch-bulk">
              <span>Đã chọn {checked.size} bài</span>
              <Button size="small" type="primary" onClick={() => toCompose(targetList())}>Chọn page và nhóm</Button>
              <Button size="small" onClick={() => toSchedule(targetList())}>Đăng bằng Graph API</Button>
              <Button size="small" onClick={() => toStudio(targetList())}>Sang Studio</Button>
              <Button size="small" onClick={() => openQueue(targetList())}>Vào hàng đợi</Button>
              {view === 'TELEGRAM' && <Button size="small" onClick={() => fetchTgPosts(targetList())}>Lấy nội dung</Button>}
              <Button size="small" danger onClick={() => dismiss(targetList())}>Bỏ qua</Button>
              <Button size="small" type="text" onClick={() => setChecked(new Set())}>Bỏ chọn</Button>
            </div>
          )}

          {currentLane && (view === 'HOT' || checked.size === 0) && (
            <div className="ch-lane-bar">
              <div className="ch-lane-head">
                <b>{currentLane.name}</b>
                <span title={currentLane.lastScanAt ? `Lần quét trước: ${dayjs(currentLane.lastScanAt).format('HH:mm DD/MM')}` : undefined}>
                  {currentLane.targetFanpageName ? `Đăng lên ${currentLane.targetFanpageName}` : 'Chưa chọn trang đăng'}
                  {currentLane.studioChannelName ? ` · Studio ${currentLane.studioChannelName}` : ''}
                  {` · Báo: ${laneScanText(currentLane).replace(' (lịch chung)', '').replace(/^M/, 'm').replace(/^Đ/, 'đ').replace(/^L/, 'l')}`}
                </span>
              </div>
              <span className="ch-lane-bar-actions">
                <Button size="small" icon={<ReloadOutlined />} onClick={() => scanLane(currentLane)} loading={!!autoScan?.running}>Quét tuyến</Button>
                <Tooltip title="Cài đặt tuyến"><Button size="small" icon={<SettingOutlined />} onClick={() => setEditLane({ ...currentLane })} aria-label="Cài đặt tuyến" className="ch-icon-btn" /></Tooltip>
              </span>
            </div>
          )}

          {(() => {
            const activeFilters =
              (originFilter !== 'ALL' ? 1 : 0) + (mediaFilter !== 'ALL' ? 1 : 0) + (minReactions !== 0 ? 1 : 0) + (timeFilter !== '7' ? 1 : 0);
            const resetFilters = () => { setOriginFilter('ALL'); setMediaFilter('ALL'); setMinReactions(0); setTimeFilter('7'); };
            const filterPanel = (
              <div className="ch-filter-panel">
                <div className="ch-filter-row">
                  <span>Nguồn</span>
                  <AppTabs<OriginFilter>
                    size="small"
                    value={originFilter}
                    onChange={setOriginFilter}
                    items={[
                      { value: 'ALL', label: `Tất cả · ${fmt(originCounts.ALL)}` },
                      { value: 'VN', label: `Trong nước · ${fmt(originCounts.VN)}` },
                      { value: 'FOREIGN', label: `Nước ngoài · ${fmt(originCounts.FOREIGN)}` },
                    ]}
                  />
                </div>
                <div className="ch-filter-row">
                  <span>Loại bài</span>
                  <Select<MediaFilter>
                    size="small"
                    value={mediaFilter}
                    onChange={setMediaFilter}
                    popupMatchSelectWidth={false}
                    getPopupContainer={(n) => n.parentElement || document.body}
                    options={[
                      { value: 'ALL', label: `Mọi loại · ${fmt(mediaCounts.ALL)}` },
                      { value: 'ARTICLE', label: `Báo · ${fmt(mediaCounts.ARTICLE)}` },
                      { value: 'IMAGE', label: `Ảnh · ${fmt(mediaCounts.IMAGE)}` },
                      { value: 'VIDEO', label: `Video · ${fmt(mediaCounts.VIDEO)}` },
                      { value: 'TEXT', label: `Chữ · ${fmt(mediaCounts.TEXT)}` },
                    ]}
                  />
                </div>
                <div className="ch-filter-row">
                  <span>Lượt thích</span>
                  <Select<number>
                    size="small"
                    value={minReactions}
                    onChange={setMinReactions}
                    getPopupContainer={(n) => n.parentElement || document.body}
                    options={[
                      { value: 0, label: 'Không giới hạn' },
                      { value: 100, label: '≥ 100 thích' },
                      { value: 1000, label: '≥ 1K thích' },
                      { value: 5000, label: '≥ 5K thích' },
                      { value: 10000, label: '≥ 10K thích' },
                    ]}
                  />
                </div>
                <div className="ch-filter-row">
                  <span>Thời gian</span>
                  <Select<TimeFilter>
                    size="small"
                    value={timeFilter}
                    onChange={setTimeFilter}
                    getPopupContainer={(n) => n.parentElement || document.body}
                    options={[
                      { value: '1', label: '24 giờ qua' },
                      { value: '3', label: '3 ngày qua' },
                      { value: '7', label: '7 ngày qua' },
                      { value: 'ALL', label: 'Cả bài cũ (14 ngày)' },
                    ]}
                  />
                </div>
                {activeFilters > 0 && (
                  <div className="ch-filter-foot">
                    <Button size="small" type="link" onClick={resetFilters}>Xóa lọc</Button>
                  </div>
                )}
              </div>
            );
            return (
              <div className="ch-filters">
                <AppTabs<SortBy | 'HOT' | 'TELEGRAM'>
                  size="small"
                  value={view === 'POSTS' ? sortBy : view}
                  onChange={(v) => {
                    if (v === 'HOT' || v === 'TELEGRAM') { setView(v); setChecked(new Set()); return; }
                    if (view === 'TELEGRAM') setChecked(new Set());
                    setView('POSTS');
                    autoNew.current = false;
                    setSortBy(v);
                  }}
                  items={[
                    { value: 'PICK', label: 'Đáng đăng' },
                    { value: 'TRENDING', label: 'Đang lên' },
                    { value: 'NEW', label: 'Mới' },
                    { value: 'VIRAL', label: 'Viral' },
                    { value: 'HOT', label: 'Tin hot' },
                    { value: 'TELEGRAM', label: tgCount ? `Telegram · ${fmt(tgCount)}` : 'Telegram' },
                  ]}
                />
                <Input allowClear size="small" className="ch-search" prefix={<SearchOutlined />} placeholder="Lọc bài" title={view === 'POSTS' ? `Lọc trong ${fmt(visible.length)} bài đang hiện` : 'Lọc theo chữ'} value={query} onChange={(e) => setQuery(e.target.value)} />
                {view === 'POSTS' && (
                  <Popover trigger="click" placement="bottomLeft" content={filterPanel} arrow={false}>
                    <Button size="small" icon={<FilterOutlined />} className={activeFilters > 0 ? 'ch-filter-btn is-on' : 'ch-filter-btn'}>
                      Bộ lọc{activeFilters > 0 ? ` · ${activeFilters}` : ''}
                    </Button>
                  </Popover>
                )}
                {view === 'HOT' && <span className="hot-hint">{hotShown.length} sự kiện · gộp bài cùng sự việc trong {hotWindow} giờ</span>}
                {view === 'TELEGRAM' && (() => {
                  const cur = tgBatches.find((b) => b.batchId === tgBatch);
                  return (
                    <>
                      <Select
                        size="small"
                        className="tg-batch-select"
                        value={tgBatch}
                        onChange={setTgBatch}
                        popupMatchSelectWidth={false}
                        getPopupContainer={(n) => n.parentElement || document.body}
                        options={[
                          { value: 'ALL', label: 'Tất cả đợt' },
                          ...tgBatches.map((b) => ({
                            value: b.batchId,
                            label: `Đợt ${b.at ? dayjs(b.at).format('HH:mm DD/MM') : b.batchId}${b.laneName ? ` · ${b.laneName}` : ''} · ${b.unused}/${b.total} chưa dùng`,
                          })),
                        ]}
                      />
                      {cur && (
                        <span className="hot-hint">
                          {cur.total} link · chưa dùng {cur.unused}
                          {cur.idle > 0 && <> · chưa lấy nội dung {cur.idle}</>}
                          {cur.pending > 0 && <> · đang lấy {cur.pending}</>}
                          {cur.failed > 0 && <> · lỗi {cur.failed}</>}
                        </span>
                      )}
                      {!cur && <span className="hot-hint">{fmt(visible.length)} link{tgPending ? ' · đang lấy nội dung…' : ''}</span>}
                      {cur && cur.idle + cur.failed > 0 && cur.pending === 0 && (
                        <Tooltip title="Cào ảnh, video, caption của các link chưa lấy (và link lỗi) trong đợt này">
                          <Button size="small" onClick={() => fetchTgBatch(cur.batchId)}>Lấy nội dung ({cur.idle + cur.failed})</Button>
                        </Tooltip>
                      )}
                      <Button size="small" icon={<PlusOutlined />} onClick={() => { setPasteLane(currentLane?.id ?? null); setPasteOpen(true); }}>Dán nhiều link</Button>
                    </>
                  );
                })()}
                <Tooltip title={view === 'HOT' ? 'Tính lại tin hot' : 'Tải bài mới về'}>
                  <Button
                    size="small"
                    icon={<ReloadOutlined />}
                    onClick={view === 'HOT' ? () => loadHot() : view === 'TELEGRAM' ? loadTg : loadAll}
                    loading={view === 'HOT' ? hotLoading : loading || loadingMore}
                  />
                </Tooltip>
              </div>
            );
          })()}

          <div className="ch-grid-wrap" ref={gridRef}>
            {view === 'HOT' ? (
              <HotNewsView<InboxPost>
                events={hotShown}
                loading={hotLoading}
                windowHours={hotWindow}
                mediaUrl={mediaUrl}
                onOpen={(it) => (visible.some((p) => p.inboxId === it.inboxId) ? setActiveId(it.inboxId) : window.open(it.url, '_blank', 'noopener'))}
                onStudio={(rep, rest) => {
                  if (rest.length) mark(rest.map(withMedia), 'QUEUED');
                  toStudio([withMedia(rep)]);
                }}
                onDismiss={(items) => {
                  dismiss(items.map(withMedia));
                  dropHot(items.map((i) => i.inboxId));
                }}
              />
            ) : loading && posts.length === 0 ? (
              <div className="ch-center"><Spin /></div>
            ) : visible.length === 0 ? (
              <div className="ch-center">
                <Empty
                  description={view === 'TELEGRAM'
                    ? (tgCount === 0
                      ? 'Kho link đang trống. Gửi hàng loạt link (trên 20 link) cho bot Telegram, hoặc bấm "Dán nhiều link".'
                      : 'Không có link khớp bộ lọc.')
                    : posts.length === 0 ? 'Hộp bài đang trống. Bấm "Thêm page, group" để thêm nguồn và cào bài.' : picking ? 'Chưa có bài nào nổi bật trong 24 giờ qua. Xem "Mới nhất" để thấy mọi bài.' : sourceFilter !== null && !countBySource[sourceFilter] ? 'Nguồn này chưa có bài. Bấm "Cào nguồn này ngay" ở cột trái.' : 'Không có bài khớp bộ lọc.'}
                />
              </div>
            ) : (
              <>
                <div className="ch-grid">
                  {shown.map((p) => {
                    const rawCover = coverOf(p);
                    const same = dups.get(p.inboxId);
                    return (
                      <PostCard
                        key={p.inboxId}
                        p={p}
                        source={p.sourceId ? sourceById.get(p.sourceId) : undefined}
                        cover={rawCover && !brokenImg.has(rawCover) ? rawCover : ''}
                        isActive={p.inboxId === activeId}
                        isChecked={checked.has(p.inboxId)}
                        takenAt={taken.get(p.inboxId)}
                        reason={reasons.get(p.inboxId)}
                        byKeyword={p.sourceId != null && keywordIds.has(p.sourceId)}
                        dupCount={same?.length || 0}
                        dupNames={same ? [...new Set(same.map((d) => d.author || srcName(d)))].slice(0, 8).join(', ') : ''}
                        actions={cardActions}
                      />
                    );
                  })}
                </div>
                {visible.length > limit && (
                  <div className="ch-more" ref={moreRef}>
                    <Button onClick={() => setLimit((l) => l + PAGE_SIZE)}>Xem thêm ({visible.length - limit} bài)</Button>
                  </div>
                )}
              </>
            )}
          </div>
        </section>

        {/* ── PHẢI: xem nhanh ── */}
        <aside className="ch-preview">
          {!active ? (
            <div className="ch-center ch-muted">Chọn một bài để xem</div>
          ) : (
            <>
              <div className="ch-preview-scroll">
                {/* Thông tin chính lên đầu: tiêu đề, nguồn · tuyến · giờ, số chữ / ảnh, mở & sao chép link */}
                <div className="ch-preview-head">
                  {headlineOf(active) && <h3 className="ch-preview-title">{active.titleVi || headlineOf(active)}</h3>}
                  {active.titleVi && headlineOf(active) && <div className="ch-preview-orig">{headlineOf(active)}</div>}
                  <div className="ch-preview-meta">
                    <span className="ch-preview-srcname"><SourceLogo {...logoOf(active)} size={18} />{srcName(active)}</span>
                    <span>{laneName(laneOfPost(active))}</span>
                    <span>{whenOf(active)}</span>
                    {active.wordCount ? <span>{fmt(active.wordCount)} chữ</span> : null}
                    {activeImages.length > 0 && <span>{activeImages.length} ảnh</span>}
                    {active.matchedKeyword ? <span>khớp “{active.matchedKeyword}”</span> : null}
                  </div>
                  {active.kind !== 'NEWS' && (
                    <div className="ch-preview-stats">
                      <span className="is-like"><HeartFilled /> {fmt(active.reactions)}</span>
                      <span><CommentOutlined /> {fmt(active.comments)}</span>
                      <span><ShareAltOutlined /> {fmt(active.shares)}</span>
                      {!(active.sourceId != null && keywordIds.has(active.sourceId)) && <TrendBadge post={trendInputOf(active)} />}
                    </div>
                  )}
                  <div className="ch-preview-links">
                    <a href={active.url} target="_blank" rel="noreferrer"><ExportOutlined /> Mở bài gốc</a>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(active.url)
                          .then(() => message.success('Đã sao chép link bài'))
                          .catch(() => message.error('Không sao chép được — mở bài gốc rồi copy link'));
                      }}
                    >
                      <CopyOutlined /> Sao chép link
                    </button>
                  </div>
                  {(activeAiSum || activeQuickSum.length > 0 || (active.content || active.caption || '').length > 300) && (
                    <div className="ch-sum">
                      <div className="ch-sum-head">
                        <span>{activeAiSum ? 'Tóm tắt (AI)' : 'Tóm tắt nhanh'}</span>
                        {!activeAiSum && (
                          <button type="button" onClick={summarizeActive} disabled={summarizing === active.inboxId}>
                            {summarizing === active.inboxId ? <LoadingOutlined /> : <ThunderboltOutlined />}
                            {summarizing === active.inboxId ? 'Đang tóm tắt…' : 'Tóm tắt bằng AI'}
                          </button>
                        )}
                      </div>
                      {activeAiSum ? (
                        <>
                          {activeAiSum.gist && <p className="ch-sum-gist">{activeAiSum.gist}</p>}
                          <ul>{activeAiSum.points.map((x, k) => <li key={k}>{x}</li>)}</ul>
                        </>
                      ) : activeQuickSum.length > 0 ? (
                        <ul>{activeQuickSum.map((x, k) => <li key={k}>{x}</li>)}</ul>
                      ) : (
                        <p className="ch-sum-empty">Bấm "Tóm tắt bằng AI" để lấy ý chính của bài.</p>
                      )}
                    </div>
                  )}
                </div>

                <div className={`ch-preview-media ${active.kind === 'NEWS' ? 'is-news' : ''}`}>
                  {activeImages.length > 0 && !brokenImg.has(activeImages[Math.min(imgIdx, activeImages.length - 1)]) ? (
                    <img
                      src={activeImages[Math.min(imgIdx, activeImages.length - 1)]}
                      alt=""
                      referrerPolicy="no-referrer"
                      onError={() => markBroken(activeImages[Math.min(imgIdx, activeImages.length - 1)])}
                    />
                  ) : (
                    <div className="ch-card-text">
                      {activeImages.length > 0
                        ? 'Ảnh đã hết hạn trên Facebook — mở bài gốc để xem.'
                        : active.fromTelegram && active.fetchState === 'PENDING'
                          ? 'Đang lấy nội dung của link…'
                          : active.fromTelegram && (!active.fetchState || active.fetchState === 'IDLE')
                            ? 'Mới giữ link, chưa lấy nội dung. Bấm "Lấy nội dung bài này" để xem trước ảnh và caption.'
                          : active.fromTelegram && active.fetchState === 'FAILED'
                            ? `Chưa lấy được nội dung${active.fetchError ? `: ${active.fetchError}` : ''}. Mở bài gốc để xem; "Vào hàng đợi" vẫn cào lại link lúc đăng.`
                            : active.mediaType === 'VIDEO' ? 'Video — mở bài gốc để xem.' : 'Bài chỉ có chữ'}
                    </div>
                  )}
                  {active.mediaType === 'VIDEO' && <PlayCircleFilled className="ch-card-play" />}
                </div>
                {active.fromTelegram && active.fetchState !== 'OK' && active.fetchState !== 'PENDING' && (
                  <Button block size="small" className="tg-fetch-one" onClick={() => fetchTgPosts([active])}>
                    {active.fetchState === 'FAILED' ? 'Thử lấy lại nội dung' : 'Lấy nội dung bài này'}
                  </Button>
                )}
                {activeImages.length > 1 && (
                  <div className="ch-thumbs">
                    {activeImages.slice(0, 10).map((u, i) => (
                      <button key={u + i} type="button" className={i === imgIdx ? 'is-active' : ''} onClick={() => setImgIdx(i)}>
                        <img src={u} alt="" referrerPolicy="no-referrer" loading="lazy" />
                      </button>
                    ))}
                  </div>
                )}
                {active.sapo && active.sapo !== headlineOf(active) && <p className="ch-preview-sapo">{active.sapo}</p>}
                <p className="ch-preview-caption">{(active.content || active.caption || 'Bài không có chữ.').slice(0, 1500)}{(active.content || active.caption || '').length > 1500 ? '…' : ''}</p>
              </div>
              <div className="ch-preview-actions">
                {active.kind !== 'NEWS' && <Button type="primary" block onClick={() => toCompose([active])}>Chọn page và nhóm</Button>}
                {active.kind !== 'NEWS' && (
                  <Tooltip title="Facebook giữ lịch và tự đăng lên tường Trang, tắt máy vẫn lên bài">
                    <Button block onClick={() => toSchedule([active])}>Đăng bằng Graph API</Button>
                  </Tooltip>
                )}
                <Tooltip title="Phím A">
                  <Button type={active.kind === 'NEWS' ? 'primary' : 'default'} block icon={<ArrowRightOutlined />} onClick={() => toStudio([active])}>Sang Studio Ảnh Tin</Button>
                </Tooltip>
                <div className="ch-preview-actions-row">
                  <Tooltip title="Phím Q">
                    <Button block onClick={() => openQueue([active])}>Vào hàng đợi</Button>
                  </Tooltip>
                  <Tooltip title="Phím X">
                    <Button block danger icon={<CloseOutlined />} onClick={() => dismiss([active])}>Bỏ qua</Button>
                  </Tooltip>
                </div>
                <div className="ch-keys">J/K lướt · A Studio · Q hàng đợi · X bỏ qua · Space chọn</div>
              </div>
            </>
          )}
        </aside>
      </div>

      <Modal
        title={`Đưa ${queueTarget?.length || 0} bài vào hàng đợi`}
        open={!!queueTarget}
        onCancel={() => setQueueTarget(null)}
        onOk={submitQueue}
        confirmLoading={queueBusy}
        okText="Thêm vào hàng đợi"
        cancelText="Huỷ"
      >
        <div className="ch-form">
          <label className="ch-form-label">Đăng lên</label>
          <Select
            showSearch
            allowClear
            optionFilterProp="label"
            placeholder="Mặc định của hệ thống"
            value={queueFanpage}
            onChange={setQueueFanpage}
            options={fanpageOptions}
          />
          {queueLane?.targetFanpageId && <div className="ch-muted">Đang dùng Fanpage mặc định của tuyến {queueLane.name}.</div>}
          <GraphWallSwitch targets={[queueFanpage]} onChanged={loadConnections} />
          <ScheduleChoice value={queueSchedule} onChange={setQueueSchedule} />
        </div>
      </Modal>

      <Modal
        title="Dán nhiều link vào kho"
        open={pasteOpen}
        onCancel={() => setPasteOpen(false)}
        onOk={submitPaste}
        confirmLoading={pasteBusy}
        okText="Lưu vào kho"
        cancelText="Huỷ"
        okButtonProps={{ disabled: !/https?:\/\//i.test(pasteText) }}
      >
        <div className="ch-form">
          <label className="ch-form-label">Link (mỗi dòng một link, tối đa 300)</label>
          <Input.TextArea
            rows={8}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder={'https://www.facebook.com/reel/...\nhttps://www.tiktok.com/@.../video/...'}
          />
          <div className="ch-muted">
            {(pasteText.match(/https?:\/\/\S+/gi) || []).length} link. Link nằm riêng ở mục "Từ Telegram".
          </div>
          <label className="ch-form-label">Gắn vào tuyến</label>
          <Select
            allowClear
            placeholder="Không gắn tuyến"
            value={pasteLane ?? undefined}
            onChange={(v) => setPasteLane(v ?? null)}
            options={lanes.map((l) => ({ value: l.id, label: l.name }))}
          />
          <Checkbox checked={pasteFetch} onChange={(e) => setPasteFetch(e.target.checked)}>
            Lấy nội dung (ảnh, caption) luôn — tốn máy hơn; bỏ trống thì chỉ giữ link, cần lúc nào bấm Lấy nội dung
          </Checkbox>
        </div>
      </Modal>

      <SwipeReview
        open={swipeOpen}
        posts={swipeMode === 'REVIEW' ? reviewDeck : visible.filter((p) => !taken.has(p.inboxId))}
        title={swipeMode === 'REVIEW' ? (reviewSource ? `Duyệt ${reviewSource}` : 'Duyệt bài') : 'Duyệt nhanh'}
        storageKey={swipeMode === 'REVIEW' ? `viralHub.reviewPicked${sourceFilter ?? ''}` : undefined}
        toCard={swipeCard}
        idOf={inboxIdOf}
        onClose={(picked, dismissed) => endSwipe(picked, dismissed, 'NONE')}
        onQueue={(picked, dismissed) => endSwipe(picked, dismissed, 'QUEUE')}
        onCompose={(picked, dismissed) => endSwipe(picked, dismissed, 'COMPOSE')}
        onSchedule={(picked, dismissed) => endSwipe(picked, dismissed, 'SCHEDULE')}
      />

      <ContinuousSources
        open={continuousOpen}
        onClose={() => setContinuousOpen(false)}
        sources={sources}
        lanes={lanes}
        defaultLaneId={currentLane?.id ?? null}
        scan={autoScan}
        intervalOptions={TARGET_SCAN_OPTIONS}
        onIntervalChange={setTargetMinutes}
        onMachineChange={setMachine}
        onLaneSaved={(lane) => setLanes((prev) => prev.map((l) => (l.id === lane.id ? { ...l, ...lane } : l)))}
        onOpenNicks={() => navigate('/dashboard/connections')}
        onParallelChange={setTargetParallel}
        onScanNow={scanTargetsNow}
        onScanSource={(id) => { const src = sources.find((x) => x.id === id); if (src) scanOne(src); }}
        onReload={reloadSources}
      />

      <Modal
        title="Thêm nguồn"
        open={catalogOpen}
        onCancel={() => setCatalogOpen(false)}
        width={760}
        footer={
          <div className="ch-modal-foot">
            <span className="ch-cat-lane">
              Thêm vào
              <Select<number | 'NONE'>
                size="small"
                value={catalogLane ?? 'NONE'}
                onChange={(v) => setCatalogLane(v === 'NONE' ? null : v)}
                options={[...lanes.map((l) => ({ value: l.id, label: l.name })), { value: 'NONE' as const, label: 'Chưa xếp tuyến' }]}
                style={{ minWidth: 180 }}
              />
            </span>
            <span>
              <Button onClick={() => setCatalogOpen(false)}>Huỷ</Button>
              {addKind === 'PROVINCE' ? (
                <Button type="primary" loading={catalogBusy} disabled={provPick.size === 0} onClick={submitProvinces}>
                  Thêm {provPick.size || ''} tỉnh
                </Button>
              ) : addKind === 'NEWS' ? (
                <Button type="primary" loading={catalogBusy} disabled={catalogPick.size === 0} onClick={submitCatalog}>
                  Thêm {catalogPick.size || ''} nguồn
                </Button>
              ) : (
                <Button type="primary" loading={catalogBusy} disabled={!addInput.trim()} onClick={submitOther}>
                  Thêm nguồn
                </Button>
              )}
            </span>
          </div>
        }
      >
        <div className="ch-add-kinds">
          <AppTabs<AddKind> size="small" value={addKind} onChange={setAddKind} items={ADD_KINDS.map((k) => ({ value: k.value, label: k.label }))} />
        </div>
        {addKind === 'PROVINCE' ? (
          <>
            <div className="ch-cat-tools">
              <AppTabs<ProvinceRegion | 'ALL'>
                size="small"
                value={provRegion}
                onChange={setProvRegion}
                items={[
                  { value: 'ALL', label: 'Tất cả', count: PROVINCES.length },
                  ...PROVINCE_REGIONS.map((r) => ({ value: r.value, label: r.label, count: PROVINCES.filter((p) => p.region === r.value).length })),
                ]}
              />
              <Input allowClear size="small" prefix={<SearchOutlined />} placeholder="Tìm tỉnh (cả tên tỉnh cũ)" value={provQuery} onChange={(e) => setProvQuery(e.target.value)} />
            </div>
            <div className="ch-cat-list ch-prov-list">
              {(catalogOpen ? provList : []).map((p) => {
                const has = provAdded.has(p.name);
                const papers = p.sources.filter((x) => x.kind !== 'FANPAGE').length;
                const pages = p.sources.filter((x) => x.kind === 'FANPAGE').length
                  + p.merged.reduce((n, m) => n + (p.oldSources?.[m]?.length || 0), 0);
                return (
                  <label key={p.name} className={`ch-prov-row${provPick.has(p.name) ? ' is-on' : ''}`}>
                    <Checkbox checked={provPick.has(p.name)} onChange={() => toggleProv(p.name)} />
                    <span className="ch-prov-name">
                      {p.name}
                      {has && <em className="ch-cat-has">đã thêm</em>}
                    </span>
                    <span className="ch-muted ch-prov-meta">
                      {p.merged.length > 0 && <>gộp {p.merged.join(', ')} · </>}
                      {papers} báo · {pages} fanpage
                    </span>
                  </label>
                );
              })}
              {provList.length === 0 && <div className="ch-muted">Không có tỉnh khớp.</div>}
            </div>
            <div className="ch-prov-opts">
              <Checkbox checked={provWithMerged} onChange={(e) => setProvWithMerged(e.target.checked)}>Kèm tin riêng từng tỉnh cũ — đủ {OLD_PROVINCES.length} tỉnh cũ (VD Tiền Giang, Bình Dương)</Checkbox>
              <Checkbox checked={provOwnLane} onChange={(e) => setProvOwnLane(e.target.checked)}>Mỗi tỉnh 1 tuyến riêng (bỏ qua ô "Thêm vào")</Checkbox>
            </div>
            <div className="ch-muted">Mỗi tỉnh có 3 cụm săn tin: Tin mới, Dân sinh, Phát triển; kèm báo/đài tỉnh, fanpage báo, cổng thông tin và công an tỉnh. Tỉnh đã thêm chỉ bổ sung nguồn còn thiếu. Tất cả miễn phí, không tốn nick.</div>
          </>
        ) : addKind !== 'NEWS' ? (
          <div className="ch-add-other">
            <Input
              size="large"
              autoFocus
              prefix={<SourceLogo url={KIND_DOMAIN[addKind] || addInput || 'example.com'} size={20} />}
              placeholder={ADD_KINDS.find((k) => k.value === addKind)?.placeholder}
              value={addInput}
              onChange={(e) => setAddInput(e.target.value)}
              onPressEnter={submitOther}
            />
            <div className="ch-muted">{ADD_KINDS.find((k) => k.value === addKind)?.hint}</div>
          </div>
        ) : (
        <>
        <div className="ch-cat-tools">
          <AppTabs<NewsArea | 'ALL'>
            size="small"
            value={catalogArea}
            onChange={setCatalogArea}
            items={[
              { value: 'ALL', label: 'Tất cả', count: NEWS_FEEDS.length },
              ...NEWS_AREAS.map((a) => ({ value: a.value, label: a.label, count: NEWS_FEEDS.filter((f) => f.area === a.value).length })),
            ]}
          />
          <Input allowClear size="small" prefix={<SearchOutlined />} placeholder="Tìm báo / chuyên mục" value={catalogQuery} onChange={(e) => setCatalogQuery(e.target.value)} />
        </div>
        <div className="ch-cat-list">
          {(catalogOpen ? catalogGroups : []).map(([outlet, feeds]) => (
            <div key={outlet} className="ch-cat-group">
              <div className="ch-cat-outlet"><SourceLogo url={feeds[0].url} name={outlet} size={22} />{outlet}</div>
              <div className="ch-cat-feeds">
                {feeds.map((f) => {
                  const has = existingUrls.has(f.url) || existingNames.has(feedName(f));
                  return (
                    <Checkbox key={f.url} disabled={has} checked={has || catalogPick.has(f.url)} onChange={() => togglePick(f.url)}>
                      {f.label}
                      {has && <em className="ch-cat-has">đã có</em>}
                    </Checkbox>
                  );
                })}
              </div>
            </div>
          ))}
          {catalogGroups.length === 0 && <div className="ch-muted">Không có báo khớp. Báo chưa có trong danh bạ: dán link RSS của báo vào ô nhập ở Hộp bài.</div>}
        </div>
        <div className="ch-muted">Báo đọc qua RSS: không tốn worker, không cần nick. Báo chưa có trong danh bạ: chọn tab "Trang web" và dán link trang chủ của báo.</div>
        </>
        )}
      </Modal>

      <Modal
        title="Tạo tuyến content mới"
        open={newLaneOpen}
        onCancel={() => setNewLaneOpen(false)}
        onOk={createLane}
        okText="Tạo tuyến"
        cancelText="Huỷ"
        okButtonProps={{ disabled: !newLaneName.trim() }}
      >
        <Input autoFocus placeholder="VD: Tin kinh tế, Mẹo vặt, Bóng đá…" value={newLaneName} onChange={(e) => setNewLaneName(e.target.value)} onPressEnter={createLane} maxLength={60} />
      </Modal>

      <Modal
        title={editLane ? `Cài đặt tuyến "${editLane.name}"` : ''}
        open={!!editLane}
        onCancel={() => setEditLane(null)}
        width={560}
        footer={
          editLane && (
            <div className="ch-modal-foot">
              <Popconfirm
                title={`Xoá tuyến "${editLane.name}"?`}
                description="Nguồn và bài của tuyến không bị xoá, chỉ chuyển về Chưa xếp tuyến."
                okText="Xoá tuyến"
                cancelText="Huỷ"
                okButtonProps={{ danger: true }}
                onConfirm={() => deleteLane(editLane)}
              >
                <Button danger type="text" icon={<DeleteOutlined />}>Xoá tuyến</Button>
              </Popconfirm>
              <span>
                <Button onClick={() => setEditLane(null)}>Huỷ</Button>
                <Button type="primary" loading={laneSaving} onClick={saveLane} disabled={!editLane.name.trim()}>Lưu</Button>
              </span>
            </div>
          )
        }
      >
        {editLane && (
          <div className="ch-form">
            <label className="ch-form-label">Tên tuyến</label>
            <Input value={editLane.name} maxLength={60} onChange={(e) => setEditLane({ ...editLane, name: e.target.value })} />

            <label className="ch-form-label">Từ khoá săn bài (mỗi dòng 1 từ khoá)</label>
            <Input.TextArea
              autoSize={{ minRows: 2, maxRows: 6 }}
              placeholder={'VD:\nreview phim\nphim chiếu rạp'}
              value={editLane.keywords || ''}
              onChange={(e) => setEditLane({ ...editLane, keywords: e.target.value })}
            />

            <label className="ch-form-label">Fanpage đăng mặc định</label>
            <Select
              showSearch
              allowClear
              optionFilterProp="label"
              placeholder="Chưa chọn — dùng mặc định của hệ thống"
              value={editLane.targetFanpageId || undefined}
              options={fanpageOptions}
              onChange={(v, opt) => setEditLane({ ...editLane, targetFanpageId: v || null, targetFanpageName: v ? String((opt as any)?.label || '').split(' · ')[0] : null })}
            />
            <GraphWallSwitch targets={[editLane.targetFanpageId]} onChanged={loadConnections} />

            <label className="ch-form-label">Kênh Studio Ảnh Tin (khung, logo, màu)</label>
            <Select
              allowClear
              placeholder={studioChannels.length ? 'Chưa chọn' : 'Chưa có kênh nào trong Studio'}
              value={editLane.studioChannelId || undefined}
              options={studioChannels.map((c) => ({ value: c.id, label: c.name }))}
              onChange={(v, opt) => setEditLane({ ...editLane, studioChannelId: v || null, studioChannelName: v ? String((opt as any)?.label || '') : null })}
            />

            <label className="ch-form-label">Lịch quét</label>
            <div className="ch-form-row">
              <Switch checked={editLane.autoScan} onChange={(v) => setEditLane({ ...editLane, autoScan: v })} />
              <span>{editLane.autoScan ? 'Tự quét' : 'Tắt tự quét (vẫn quét tay được)'}</span>
              <Select<number>
                disabled={!editLane.autoScan}
                value={editLane.scanIntervalHours ?? 0}
                onChange={(v) => setEditLane({ ...editLane, scanIntervalHours: v || null })}
                options={[
                  { value: 0, label: `Theo lịch chung${autoScan ? ` (${autoScan.intervalHours} giờ)` : ''}` },
                  { value: 1, label: 'Mỗi 1 giờ' },
                  { value: 2, label: 'Mỗi 2 giờ' },
                  { value: 3, label: 'Mỗi 3 giờ' },
                  { value: 6, label: 'Mỗi 6 giờ' },
                  { value: 12, label: 'Mỗi 12 giờ' },
                  { value: 24, label: 'Mỗi ngày' },
                ]}
                style={{ minWidth: 200 }}
              />
            </div>
            {editLane.lastScanAt && <div className="ch-muted">Lần quét tuyến gần nhất: {dayjs(editLane.lastScanAt).format('HH:mm DD/MM')}</div>}
          </div>
        )}
      </Modal>
    </div>
  );
};

export default ContentHub;
