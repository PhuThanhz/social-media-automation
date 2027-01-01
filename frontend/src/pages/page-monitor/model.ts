import dayjs from 'dayjs';

/** Kiểu dữ liệu và cách hiển thị số của trang Theo dõi Page. Phép tính tăng trưởng nằm ở backend (PageGrowth.java). */

/** sel = kỳ người dùng đang chọn; d7 và d30 backend luôn kèm để xét cảnh báo. */
export type Period = 'd7' | 'd30' | 'sel';
/** Chỉ có days = số ngày gần nhất; có from/to = đúng các ngày đó. */
export interface DateRange { days: number; from?: string; to?: string }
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
/** Tiền ước tính của 1 kỳ; currency null = Facebook không ghi loại tiền. */
export interface Earnings { amount: number; previous: number | null; pct: number | null; currency: string | null; days: number; to: string }
export interface EarningsTotal { amount: number; currency: string | null; pages: number }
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
  earnings?: Record<Period, Earnings | null>;
  posts7: number;
  posts30: number;
  postsSel?: number;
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
  range: DateRange;
  pages: PageRow[];
  total: { followers: number | null; pagesWithFollowerCount: number; earnings7?: EarningsTotal | null; earnings30?: EarningsTotal | null; earningsSel?: EarningsTotal | null } & Record<Period, PeriodTotal>;
  daily: { date: string; views: number | null; engagements: number | null; netFollows: number | null; pages: number }[];
  postsDaily: Record<string, number>;
  dataUpdatedAt: string | null;
  /** Số page không có token Graph còn sống (mặc định ẩn), trong đó deadTokenPages là token đã hết hiệu lực. */
  withoutGraph?: number;
  deadTokenPages?: number;
  showingAll?: boolean;
  collecting: boolean;
  lastCollect: { finishedAt: string; ok: number; total: number; deadTokens: number; error: string | null } | null;
}

export interface SeriesPoint {
  date: string; views: number | null; viewers: number | null; engagements: number | null;
  newFollows: number | null; unfollows: number | null; followers: number | null;
  earnings?: number | null;
}

export interface Detail extends PageRow {
  range: DateRange;
  series: SeriesPoint[];
  postsDaily: Record<string, number>;
  toolPosts: { id: number; publishedAt: string; message: string; url: string | null }[];
}

export interface FbPost {
  id: string; createdTime: string; message: string; url?: string | null; picture?: string | null;
  views: number | null; viewers: number | null; reactions: number; comments: number; shares: number;
  earnings?: number | null; earningsCurrency?: string | null;
}

export interface DetailPosts {
  posts: FbPost[];
  goldenHours: { hour: number; posts: number; avgViews: number }[];
  error: string | null;
}

export const NO_DATA = 'Chưa có dữ liệu';
export const MAX_RANGE_DAYS = 90;
export const yesterday = () => dayjs().subtract(1, 'day').format('YYYY-MM-DD');
export const rangeOf = (from: string, to: string): DateRange => ({ days: dayjs(to).diff(dayjs(from), 'day') + 1, from, to });
/** Chữ trên nút chọn kỳ. */
export const rangeText = (r: DateRange) => {
  if (!r.from || !r.to) return `${r.days} ngày qua`;
  if (r.from !== r.to) return `${dm(r.from)} - ${dm(r.to)}`;
  return r.from === yesterday() ? 'Hôm qua' : dayjs(r.from).format('DD/MM/YYYY');
};
/** Chữ ngắn gắn vào tên cột và thẻ: "Tiền 7 ngày", "Tiền hôm qua", "Tiền 28/12". */
export const rangeLabel = (r: DateRange) => (r.days > 1 ? `${r.days} ngày` : r.from === yesterday() ? 'hôm qua' : r.from ? dm(r.from) : '1 ngày');
/** Xem 1 ngày thì biểu đồ vẫn vẽ 7 ngày tới ngày đó, 1 điểm không thành đường. */
export const chartDays = (r: DateRange) => (r.days === 1 ? 7 : r.days);

/** Gắn kỳ đang xem vào dữ liệu. Backend cũ chưa biết kỳ tự chọn thì lấy tạm số 7/30 ngày có sẵn. */
export function withRange(data: Overview, range: DateRange): Overview {
  const old = !range.from && (range.days === 7 ? 'd7' : range.days === 30 ? 'd30' : null);
  if (!data.total || data.total.sel || !old) return { ...data, range };
  const sum = old === 'd7' ? data.total.earnings7 : data.total.earnings30;
  const total = { ...data.total, sel: data.total[old], earningsSel: sum && { ...sum, amount: fromCents(sum.amount, sum.currency) } };
  return { ...data, range, total, pages: data.pages.map((p) => pageWithRange(p, old)) };
}
/** Backend cũ trả tiền theo xu (274 = 2,74 $); backend mới đã tự đổi nên chỉ dùng trong nhánh backend cũ. */
export const fromCents = (n: number, currency: string | null | undefined) => (currency === 'USD' ? n / 100 : n);
export function pageWithRange<T extends PageRow>(p: T, old: 'd7' | 'd30'): T {
  const e = p.earnings?.[old];
  return {
    ...p, growth: { ...p.growth, sel: p.growth[old] }, postsSel: old === 'd7' ? p.posts7 : p.posts30,
    earnings: p.earnings && {
      ...p.earnings,
      sel: e ? { ...e, amount: fromCents(e.amount, e.currency), previous: e.previous == null ? null : fromCents(e.previous, e.currency) } : null,
    },
  };
}

const nf = new Intl.NumberFormat('vi-VN');
const nf1 = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
export const full = (n: number) => nf.format(n);
/** Chỉ dùng cho trục biểu đồ; bảng và thẻ luôn ghi số đầy đủ. */
export const compact = (n: number) => {
  const a = Math.abs(n);
  if (a >= 1_000_000) return `${nf1.format(n / 1_000_000)}M`;
  if (a >= 10_000) return `${nf1.format(n / 1000)}K`;
  return nf.format(n);
};
/** Tiền: có loại tiền thì ghi ký hiệu, không thì chỉ ghi con số Facebook trả (đơn vị chưa rõ). */
export const money = (n: number, currency: string | null | undefined) => new Intl.NumberFormat('vi-VN', currency
  ? { style: 'currency', currency, currencyDisplay: 'narrowSymbol' } : { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
export const MONEY_NOTE = 'Số ước tính của Facebook, tiền trả thật có thể khác';
export const NO_UNIT = 'Facebook không ghi đơn vị tiền, hãy đối chiếu với trang Kiếm tiền';
export const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${full(Math.abs(n))}`;
/** Trên 1.000% thì con số không còn nói lên gì → ghi gấp mấy lần. */
export const pctText = (p: number) => (p >= 1000 ? `gấp ${nf.format(Math.round(p / 100 + 1))} lần` : `${p > 0 ? '+' : p < 0 ? '−' : ''}${nf1.format(Math.abs(p))}%`);
export const tone = (n: number | null | undefined) => (n == null || n === 0 ? 'pm-flat' : n > 0 ? 'pm-up' : 'pm-down');
export const dm = (d: string) => dayjs(d).format('DD/MM');

/** Số tăng/giảm và % của một page trong kỳ; null = không đủ dữ liệu để xếp hạng. */
export function growthOf(p: PageRow, metric: Metric): { amount: number | null; pct: number | null; base: number | null } | null {
  const w = p.growth?.sel;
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
