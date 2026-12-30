/**
 * Danh sách "Duyệt bài": chỉ bài từ các nguồn người dùng tự cài để cào liên tục (page, group, tài khoản, từ khoá).
 *
 * Điểm của hai nguồn khác nhau không so được (page triệu người và group nhỏ), nên xếp trong từng nguồn rồi lấy
 * lần lượt mỗi nguồn một bài: nguồn nào cũng có mặt, bài nổi nhất của nguồn lên trước.
 */
export const DEFAULT_REVIEW_LIMIT = 70;
/** Bài page, group cũ hơn mức này thì thôi; bài tìm theo từ khoá thường đã đăng vài ngày nên không áp dụng. */
export const REVIEW_MAX_AGE_HOURS = 48;

export type ReviewMedia = 'MEDIA' | 'VIDEO' | null | undefined;

export interface ReviewInput<T> {
  posts: T[];
  now: number;
  /** null = không thuộc nguồn người dùng cài → bỏ */
  sourceOf: (p: T) => { id: number; keyword: boolean } | null;
  laneOf: (p: T) => string;
  laneRule: (lane: string) => { media?: ReviewMedia; limit?: number | null };
  mediaOf: (p: T) => string;
  timeOf: (p: T) => number;
  captionOf: (p: T) => string;
  engagementOf: (p: T) => number;
  /** Điểm đang lên; -1 khi thiếu số liệu */
  trendOf: (p: T) => number;
}

export const mediaMatches = (rule: ReviewMedia, media: string) =>
  !rule || media === 'VIDEO' || (rule === 'MEDIA' && media === 'IMAGE');

const captionKey = (c: string) => c.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 80);

function interleave<T>(lists: T[][]): T[] {
  const out: T[] = [];
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest; i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

export function buildReviewDeck<T>(x: ReviewInput<T>): T[] {
  const lanes = new Map<string, Map<number, { p: T; score: number; time: number }[]>>();
  for (const p of x.posts) {
    const src = x.sourceOf(p);
    if (!src) continue;
    const time = x.timeOf(p);
    if (!src.keyword && (!time || x.now - time > REVIEW_MAX_AGE_HOURS * 3_600_000)) continue;
    const lane = x.laneOf(p);
    if (!mediaMatches(x.laneRule(lane).media, x.mediaOf(p))) continue;
    let sources = lanes.get(lane);
    if (!sources) lanes.set(lane, (sources = new Map()));
    const entry = { p, score: src.keyword ? x.engagementOf(p) : x.trendOf(p), time };
    const list = sources.get(src.id);
    if (list) list.push(entry);
    else sources.set(src.id, [entry]);
  }
  const perLane: T[][] = [];
  lanes.forEach((sources, lane) => {
    const seen = new Set<string>();
    const mixed = interleave([...sources.values()].map((l) => l.sort((a, b) => b.score - a.score || b.time - a.time).map((e) => e.p)))
      .filter((p) => {
        const key = captionKey(x.captionOf(p));
        if (key.length < 25) return true;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    perLane.push(mixed.slice(0, x.laneRule(lane).limit || DEFAULT_REVIEW_LIMIT));
  });
  return interleave(perLane);
}
