import { computeTrend } from './trendScore';
import { groupIdsOf, keyOf } from './recycleStore';
import { linksOf, type LinkRow } from './linkStore';

/**
 * Gợi ý bài mới cào về cho từng nhóm. Dựa vào nguồn nhóm đó hay đăng (đo lại 3 ngày cuối 2026: 85% bài rơi vào
 * 3 nhóm đoán đầu). Đoán theo chữ trong bài đã thử và bỏ: các chữ "con", "làm", "the" kéo về toàn bài lạc đề.
 * Nhóm chưa có nguồn quen thì lấy thêm theo tuyến người dùng chọn cho nhóm.
 */
export interface SuggestPost {
  inboxId: number;
  url: string;
  laneId?: number | null;
  caption?: string;
  title?: string;
  kind?: string;
  sourceGroup?: string;
  author?: string;
  reactions?: number;
  comments?: number;
  shares?: number;
  foundAt?: string;
  postedAt?: string | number | null;
  postedTime?: string;
  mediaType?: string;
  statsAt?: string;
}
export interface Suggestion<T> { post: T; score: number; why: string; time: number }
export interface GroupSuggestions<T> { id: string; posted: number; list: Suggestion<T>[] }

const DAY = 86_400_000;
/** Nhóm không đăng gì trong ngần này ngày thì không bày ra. */
const ACTIVE_DAYS = 14;
const LEARN_DAYS = 60;
/** Thói quen cũ nhạt dần: sau ngần này ngày một lần đăng chỉ còn tính một nửa. */
const HALF_LIFE_DAYS = 10;
export const SUGGEST_MAX_AGE_DAYS = 3;
const MIN_SOURCE_POSTS = 2;
const MIN_BASELINE = 10;
/** Bài cùng nguồn đã có trong danh sách thì bài sau giảm điểm, để không bị một nguồn chiếm hết. */
const REPEAT_DECAY = 0.88;
/** Bài chỉ trùng tuyến đứng sau bài từ nguồn nhóm hay đăng. */
const LANE_FIT = 0.2;
/** Tương tác mỗi giờ gấp ngần này lần mức thường của nguồn thì ghi là đang lên nhanh. */
const RISING_TIMES = 3;
/** Vài chục tương tác thì gấp mấy lần mức thường cũng chưa nói lên gì. */
const MIN_ENGAGEMENT = 50;

/** Nơi đăng bài gốc: mã nhóm, tên page hoặc tài khoản Threads. */
export const sourceKeyOf = (url?: string | null): string => {
  const u = (url || '').split(/[?#]/)[0].toLowerCase();
  return u.match(/facebook\.com\/groups\/([^/]+)/)?.[1]
    || u.match(/facebook\.com\/([^/]+)\/(?:posts|videos|photos|reels?)\//)?.[1]?.replace(/^(?:share|watch|reel|photo|permalink|story)$/, '')
    || u.match(/threads\.(?:com|net)\/(@[^/]+)/)?.[1] || '';
};
const textKey = (t?: string) => (t || '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 80);

/** Tuyến mặc định: tên nhóm có chứa tên tuyến, VD nhóm "Hội Nấu Ăn 2026" và tuyến "Nấu Ăn". */
export const laneByName = (groupName: string, lanes: { id: number; name: string }[]): number | undefined => {
  const name = textKey(groupName);
  return lanes.find((l) => textKey(l.name).length >= 5 && name.includes(textKey(l.name)))?.id;
};
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[s.length >> 1]; };

export function suggestForGroups<T extends SuggestPost>(
  rows: LinkRow[], inbox: T[], opts: { now: number; limit: number; skip: Set<number>; hidden: Record<string, number[]>; laneOf: (groupId: string) => number | undefined },
): GroupSuggestions<T>[] {
  const { now } = opts;
  const used = new Set<string>();
  const usedText = new Set<string>();
  interface Profile { total: number; last: number; posted: number; bySource: Map<string, { w: number; n: number }> }
  const groups = new Map<string, Profile>();
  for (const row of rows) {
    const url = linksOf(row, 'SOURCE')[0];
    if (url) used.add(keyOf(url));
    const text = textKey(row.title || '');
    if (text.length >= 25) usedText.add(text);
    const at = row.at ? new Date(row.at).getTime() : NaN;
    if (row.type === 'STORY' || !(at > now - LEARN_DAYS * DAY)) continue;
    const source = sourceKeyOf(url);
    for (const id of new Set(groupIdsOf(row))) {
      const g = groups.get(id) || groups.set(id, { total: 0, last: 0, posted: 0, bySource: new Map() }).get(id)!;
      const weight = 0.5 ** ((now - at) / DAY / HALF_LIFE_DAYS);
      g.posted += 1;
      g.total += weight;
      g.last = Math.max(g.last, at);
      if (source) {
        const s = g.bySource.get(source) || { w: 0, n: 0 };
        g.bySource.set(source, { w: s.w + weight, n: s.n + 1 });
      }
    }
  }

  // Báo và Google Trends không vào đây: các nhóm chỉ đăng lại bài mạng xã hội
  const seenText = new Set<string>();
  const candidates = inbox.flatMap((post) => {
    if (post.kind === 'NEWS' || post.kind === 'TREND' || !post.url || opts.skip.has(post.inboxId) || used.has(keyOf(post.url))) return [];
    const time = timeOf(post);
    if (!time || now - time > SUGGEST_MAX_AGE_DAYS * DAY) return [];
    const text = textKey(post.title || post.caption);
    if (text.length >= 25) {
      if (usedText.has(text) || seenText.has(text)) return [];
      seenText.add(text);
    }
    const trend = computeTrend({ ...post, postedAt: post.postedAt || undefined, statsAt: post.statsAt || post.foundAt }, now);
    return [{ post, time, source: sourceKeyOf(post.url), perHour: trend?.perHour ?? 0 }];
  });
  const rates = new Map<string, number[]>();
  candidates.forEach((c) => { if (c.source && c.perHour > 0) rates.set(c.source, [...(rates.get(c.source) || []), c.perHour]); });
  const base = new Map([...rates].filter(([, v]) => v.length >= MIN_BASELINE).map(([k, v]) => [k, Math.max(median(v), 0.5)]));
  const scored = candidates.map((c) => {
    const b = base.get(c.source);
    const engagement = (c.post.reactions || 0) + 2 * (c.post.comments || 0) + 3 * (c.post.shares || 0);
    const raw = b && c.perHour ? c.perHour / b : 0;
    const times = engagement >= MIN_ENGAGEMENT ? raw : Math.min(raw, 1);
    const fresh = 0.5 ** ((now - c.time) / DAY);
    return { ...c, times, quality: (times ? Math.min(4, Math.max(0.3, Math.sqrt(times))) : 0.7) * (0.4 + 0.6 * fresh) };
  });

  return [...groups].filter(([, g]) => g.last > now - ACTIVE_DAYS * DAY).map(([id, g]) => {
    const hidden = new Set(opts.hidden[id]);
    const lane = opts.laneOf(id);
    const pool = scored.flatMap((c) => {
      if (hidden.has(c.post.inboxId)) return [];
      const s = g.bySource.get(c.source);
      if (s && s.n >= MIN_SOURCE_POSTS) {
        return [{ ...c, fit: Math.sqrt(s.w / g.total), why: `Nhóm đã đăng ${s.n} bài từ nguồn này` }];
      }
      return lane && c.post.laneId === lane ? [{ ...c, fit: LANE_FIT, why: 'Cùng tuyến đã chọn cho nhóm' }] : [];
    }).map((c) => ({ ...c, score: c.fit * c.quality })).sort((a, b) => b.score - a.score);

    const list: Suggestion<T>[] = [];
    const count = new Map<string, number>();
    while (list.length < opts.limit && pool.length) {
      let best = 0;
      let bestScore = -1;
      for (let i = 0; i < pool.length && pool[i].score > bestScore; i += 1) {
        const v = pool[i].score * REPEAT_DECAY ** (count.get(pool[i].source) || 0);
        if (v > bestScore) { best = i; bestScore = v; }
      }
      const [c] = pool.splice(best, 1);
      count.set(c.source, (count.get(c.source) || 0) + 1);
      list.push({ post: c.post, score: bestScore, time: c.time, why: c.times >= RISING_TIMES ? `${c.why}, đang lên nhanh` : c.why });
    }
    return { id, posted: g.posted, list };
  }).sort((a, b) => b.posted - a.posted);
}

/** Giờ đăng bài gốc; ghi sai (tương lai, trước năm 2000) thì lấy lúc app tìm thấy. */
function timeOf(p: SuggestPost): number {
  const found = p.foundAt ? new Date(p.foundAt).getTime() : 0;
  const posted = p.postedAt ? new Date(p.postedAt).getTime() : 0;
  return posted > 946_684_800_000 && posted <= (found || Date.now()) ? posted : found;
}
