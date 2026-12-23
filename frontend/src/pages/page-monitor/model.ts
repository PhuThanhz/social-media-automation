import dayjs from 'dayjs';

/** Kiểu dữ liệu và cách hiển thị số của trang Theo dõi Page. Phép tính tăng trưởng nằm ở backend (PageGrowth.java). */

export type Period = 'd7' | 'd30';
export type Metric = 'followers' | 'views';
export type RankBy = 'amount' | 'percent';

export interface Delta { current: number | null; previous: number | null; pct: number | null; days: number; previousDays: number }
export interface FollowerDelta {
  now: number | null; start: number | null; gained: number | null;
  follows: number | null; unfollows: number | null; pct: number | null; days: number;
}
export interface GrowthWindow {
  length: number; from: string; to: string;
  followers: FollowerDelta; views: Delta; engagements: Delta;
  enoughFollowers: boolean; enoughViews: boolean;
}
export interface PageAlert { code: string; level: 'error' | 'warn'; text: string }

export interface PageRow {
  key: string;
  name: string;
  cookiePageId?: string | null;
  graphPageId?: string | null;
  connectionIds: number[];
  mode: 'GRAPH' | 'COOKIE' | 'TOKEN_ONLY';
  hasToken: boolean;
  tokenStatus?: string | null;
  paused: boolean;
  ambiguous: boolean;
  followers: number | null;
  dataEnd: string | null;
  hasViews: boolean;
  growth: Record<Period, GrowthWindow | null>;
  posts7: number;
  posts30: number;
  lastPublishedAt: string | null;
  alerts: PageAlert[];
  spark: (number | null)[];
  publishedToday: number;
  pendingToday: number;
  failedToday: number;
  nextAt: string | null;
}

interface PeriodTotal {
  views: number | null; viewsPct: number | null;
  engagements: number | null; engagementsPct: number | null;
  gained: number | null;
  pagesWithViews: number; pagesWithFollowers: number; pagesCompared: number;
}

export interface Overview {
  pages: PageRow[];
  total: { followers: number | null; pagesWithFollowerCount: number } & Record<Period, PeriodTotal>;
  daily: { date: string; views: number | null; engagements: number | null; netFollows: number | null; pages: number }[];
  postsDaily: Record<string, number>;
  dataUpdatedAt: string | null;
  collecting: boolean;
  lastCollect: { finishedAt: string; ok: number; total: number; deadTokens: number; error: string | null } | null;
}

export interface SeriesPoint {
  date: string; views: number | null; viewers: number | null; engagements: number | null;
  newFollows: number | null; unfollows: number | null; followers: number | null;
}

export interface Detail extends PageRow {
  series: SeriesPoint[];
  postsDaily: Record<string, number>;
  toolPosts: { id: number; publishedAt: string; message: string; url: string | null }[];
}

export interface FbPost {
  id: string; createdTime: string; message: string; url?: string | null; picture?: string | null;
  views: number | null; viewers: number | null; reactions: number; comments: number; shares: number;
}

export interface DetailPosts {
  posts: FbPost[];
  goldenHours: { hour: number; posts: number; avgViews: number }[];
  error: string | null;
}

export const NO_DATA = 'Chưa có dữ liệu';
export const PERIOD_DAYS: Record<Period, number> = { d7: 7, d30: 30 };

const nf = new Intl.NumberFormat('vi-VN');
const nf1 = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
export const full = (n: number) => nf.format(n);
export const compact = (n: number) => {
  const a = Math.abs(n);
  if (a >= 1_000_000) return `${nf1.format(n / 1_000_000)}M`;
  if (a >= 10_000) return `${nf1.format(n / 1000)}K`;
  return nf.format(n);
};
export const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${compact(Math.abs(n))}`;
/** Trên 1.000% thì con số không còn nói lên gì → ghi gấp mấy lần. */
export const pctText = (p: number) => (p >= 1000 ? `gấp ${nf.format(Math.round(p / 100 + 1))} lần` : `${p > 0 ? '+' : p < 0 ? '−' : ''}${nf1.format(Math.abs(p))}%`);
export const tone = (n: number | null | undefined) => (n == null || n === 0 ? 'pm-flat' : n > 0 ? 'pm-up' : 'pm-down');
export const dm = (d: string) => dayjs(d).format('DD/MM');

/** Số tăng/giảm và % của một page trong kỳ; null = không đủ dữ liệu để xếp hạng. */
export function growthOf(p: PageRow, period: Period, metric: Metric): { amount: number | null; pct: number | null; base: number | null } | null {
  const w = p.growth?.[period];
  if (!w) return null;
  if (metric === 'followers') {
    return w.enoughFollowers ? { amount: w.followers.gained, pct: w.followers.pct, base: w.followers.start } : null;
  }
  const v = w.views;
  if (!w.enoughViews || v.previous == null || v.days !== v.previousDays) return null;
  return { amount: v.current! - v.previous, pct: v.pct, base: v.previous };
}

/** Điền đủ ngày liên tục, ngày thiếu là null để biểu đồ đứt nét thay vì nối liền hoặc rơi về 0. */
export function fillDays<T extends { date: string }>(rows: T[], length: number, pick: (r: T) => number | null, endDate?: string) {
  if (!rows.length) return [];
  const by = new Map(rows.map((r) => [r.date, r]));
  const end = dayjs(endDate ?? rows[rows.length - 1].date);
  return Array.from({ length }, (_, i) => {
    const date = end.subtract(length - 1 - i, 'day').format('YYYY-MM-DD');
    const r = by.get(date);
    return { date, value: r ? pick(r) : null };
  });
}
