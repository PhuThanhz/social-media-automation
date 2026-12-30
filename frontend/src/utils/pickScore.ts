import type { Trend } from './trendScore';

/**
 * Chọn "Đáng đăng": mỗi tuyến một danh sách ngắn, kèm lý do.
 *
 * Bài có số tương tác (group, page, Threads) được so với mức thường của CHÍNH nguồn đó, nên page nhỏ có bài nổi
 * bật vẫn lên được. Tin báo không có số tương tác nên xếp theo số nguồn cùng đưa, rồi độ tin cậy và giờ đăng.
 * Hai loại điểm không so được với nhau → xếp riêng rồi trộn xen kẽ.
 */
export const PICK_MAX_AGE_HOURS = 24;
export const PICK_PER_LANE = 20;
/** Ít hơn ngần này bài thì mức thường của nguồn chưa đáng tin → dùng ngưỡng chung. */
const MIN_BASELINE_POSTS = 10;
const MIN_RATIO = 1.5;
const DEFAULT_PER_HOUR = 60;
/** Vài chục lượt thích thì gấp mấy lần mức thường cũng chưa nói lên gì. */
const MIN_ENGAGEMENT = 100;
const MIN_HOT_SOURCES = 3;
const MIN_NEWS_TRUST = 4;

export interface HotInfo {
  key: number;
  /** Số nguồn khác nhau cùng đưa */
  count: number;
  /** Đã có bài của sự kiện này được dùng hoặc bỏ qua → không gợi ý lại sự kiện đó */
  handled: boolean;
}

export interface PickInput<T> {
  posts: T[];
  now: number;
  idOf: (p: T) => number;
  laneOf: (p: T) => string;
  sourceOf: (p: T) => string;
  sourceNameOf: (p: T) => string;
  trustOf: (p: T) => number;
  timeOf: (p: T) => number;
  captionOf: (p: T) => string;
  engagementOf: (p: T) => number;
  trendOf: (p: T) => Trend | null;
  /** Mức tương tác mỗi giờ thường thấy của từng nguồn (xem sourceBaselines). */
  baselines: Map<string, number>;
  hot: Map<number, HotInfo>;
  /** Bài tìm theo từ khoá người dùng cài: thường đã đăng vài ngày nên không theo luật 24 giờ, xếp theo tương tác. */
  keywordOf?: (p: T) => boolean;
  /** Số bài từ khoá tối đa của tuyến */
  keywordLimitOf?: (lane: string) => number;
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Trung vị tương tác mỗi giờ của từng nguồn; nguồn chưa đủ bài thì không có mặt trong kết quả. */
export function sourceBaselines<T>(posts: T[], sourceOf: (p: T) => string, trendOf: (p: T) => Trend | null): Map<string, number> {
  const bySource = new Map<string, number[]>();
  for (const p of posts) {
    const t = trendOf(p);
    if (!t) continue;
    const k = sourceOf(p);
    const list = bySource.get(k);
    if (list) list.push(t.perHour);
    else bySource.set(k, [t.perHour]);
  }
  const out = new Map<string, number>();
  bySource.forEach((v, k) => { if (v.length >= MIN_BASELINE_POSTS) out.set(k, Math.max(median(v), 0.5)); });
  return out;
}

const captionKey = (c: string) => c.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 80);
const times = (n: number) => (n >= 10 ? Math.round(n) : Math.round(n * 10) / 10).toLocaleString('vi-VN');

function interleave<T>(lists: T[][]): T[] {
  const out: T[] = [];
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest; i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

export function pickWorthPosting<T>(x: PickInput<T>): { list: T[]; reasons: Map<number, string> } {
  const reasons = new Map<number, string>();
  const lanes = new Map<string, { keyword: { p: T; s: number }[]; social: { p: T; s: number }[]; news: { p: T; hot: number; trust: number; time: number }[] }>();
  for (const p of x.posts) {
    const time = x.timeOf(p);
    const keyword = !!x.keywordOf?.(p);
    if (!keyword && (!time || x.now - time > PICK_MAX_AGE_HOURS * 3_600_000)) continue;
    const hot = x.hot.get(x.idOf(p));
    if (hot?.handled) continue;
    const lane = x.laneOf(p);
    let box = lanes.get(lane);
    if (!box) lanes.set(lane, (box = { keyword: [], social: [], news: [] }));
    if (keyword) {
      box.keyword.push({ p, s: x.engagementOf(p) });
      continue;
    }

    const trend = x.trendOf(p);
    if (trend && x.engagementOf(p) >= MIN_ENGAGEMENT) {
      const base = x.baselines.get(x.sourceOf(p));
      const ratio = trend.perHour / (base ?? DEFAULT_PER_HOUR);
      if (ratio >= (base === undefined ? 1 : MIN_RATIO)) {
        // score đã nhân hệ số độ mới → chia lại theo mức thường để giữ cả hai yếu tố
        box.social.push({ p, s: trend.score / (base ?? DEFAULT_PER_HOUR) });
        reasons.set(x.idOf(p), base === undefined
          ? `${Math.round(trend.perHour).toLocaleString('vi-VN')} tương tác mỗi giờ`
          : `Gấp ${times(ratio)} lần mức thường của ${x.sourceNameOf(p)}`);
        continue;
      }
    }
    const count = hot && hot.count >= MIN_HOT_SOURCES ? hot.count : 0;
    const trust = x.trustOf(p);
    if (!count && (trend || trust < MIN_NEWS_TRUST)) continue;
    box.news.push({ p, hot: count, trust, time });
    reasons.set(x.idOf(p), count ? `${count} nguồn cùng đưa` : trust >= 5 ? 'Nguồn rất tin cậy, tin mới' : 'Nguồn tin cậy, tin mới');
  }

  const perLane: T[][] = [];
  lanes.forEach((box, lane) => {
    const seen = new Set<string>();
    const events = new Set<number>();
    const fresh = (p: T) => {
      const ev = x.hot.get(x.idOf(p));
      const cap = captionKey(x.captionOf(p));
      if ((ev && events.has(ev.key)) || (cap.length >= 25 && seen.has(cap))) return false;
      if (ev) events.add(ev.key);
      if (cap.length >= 25) seen.add(cap);
      return true;
    };
    const social = box.social.sort((a, b) => b.s - a.s).map((e) => e.p).filter(fresh);
    const news = box.news.sort((a, b) => b.hot - a.hot || b.trust - a.trust || b.time - a.time).map((e) => e.p).filter(fresh);
    const keyword = box.keyword.sort((a, b) => b.s - a.s).map((e) => e.p).filter(fresh).slice(0, x.keywordLimitOf?.(lane) ?? PICK_PER_LANE);
    perLane.push(interleave([interleave([social, news]).slice(0, PICK_PER_LANE), keyword]));
  });
  // Xem mọi tuyến cùng lúc: lần lượt bài đứng đầu từng tuyến, không để một tuyến nhiều bài lấn hết
  const list = interleave(perLane);
  const kept = new Set(list.map(x.idOf));
  reasons.forEach((_, id) => { if (!kept.has(id)) reasons.delete(id); });
  return { list, reasons };
}
