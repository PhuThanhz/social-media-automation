import { cleanSocialUrl } from '../components/common/PasteLinkInput';
import { linksOf, type LinkRow } from './linkStore';

/** Kho xào lại: bài đã đăng, chia theo từng nhóm, bài lâu chưa đăng lại đứng trước. */
export interface RecyclePost {
  key: string;
  url: string;
  title: string;
  /** Lần gần nhất bài này lên nhóm (ms) và số lần đã lên */
  last: number;
  times: number;
}

export interface RecycleMemory {
  /** nhóm → mã bài → lúc lấy ra (ms) */
  taken: Record<string, Record<string, number>>;
  /** nhóm → bài không muốn đăng lại */
  hidden: Record<string, string[]>;
  lastBatch: Record<string, { at: number; keys: string[]; before?: Record<string, number> }>;
}

const MEMORY_KEY = 'recycleStore.v1';
/** Màn soạn bài đọc danh sách này một lần khi mở. */
export const RECYCLE_PREFILL_KEY = 'toolzutter_prefill_recycled_urls';
export const DAY_MS = 86_400_000;
/** Máy chủ giữ lại chờ duyệt bài trùng nội dung trong khoảng này (REPOST_LOOKBACK_DAYS). */
export const FRESH_DAYS = 30;

export const groupIdsOf = (row: LinkRow) => (row.groups || '').split(',')
  .map((g) => g.trim().replace(/^GROUP_ONLY(_ANON)?:/, '')).filter(Boolean);

/** threads.net và threads.com là cùng một bài. */
export const keyOf = (url: string) => cleanSocialUrl(url).replace(/^https?:\/\/(www\.)?/i, '').replace(/^threads\.net/i, 'threads.com').replace(/\/$/, '');

export function buildStores(rows: LinkRow[]): Map<string, RecyclePost[]> {
  const groups = new Map<string, Map<string, RecyclePost>>();
  for (const row of rows) {
    const url = linksOf(row, 'SOURCE')[0];
    const at = row.at ? new Date(row.at).getTime() : NaN;
    if (!url || row.type === 'STORY' || Number.isNaN(at)) continue;
    const key = keyOf(url);
    for (const id of new Set(groupIdsOf(row))) {
      const posts = groups.get(id) || groups.set(id, new Map()).get(id)!;
      const had = posts.get(key);
      if (!had) posts.set(key, { key, url, title: row.title || '', last: at, times: 1 });
      else { had.times += 1; if (at > had.last) { had.last = at; had.title = row.title || had.title; } }
    }
  }
  return new Map([...groups].map(([id, posts]) => [id, mergeSameText([...posts.values()])]));
}

/** Cùng một câu chữ nhưng khác link (bài bị lấy từ nhiều nguồn): gộp làm một để một mẻ không có hai bài giống nhau. */
function mergeSameText(posts: RecyclePost[]): RecyclePost[] {
  const byText = new Map<string, RecyclePost>();
  const out: RecyclePost[] = [];
  for (const post of posts) {
    const text = post.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const same = text.length >= 25 ? byText.get(text) : undefined;
    if (!same) {
      out.push(post);
      if (text.length >= 25) byText.set(text, post);
      continue;
    }
    same.times += post.times;
    if (post.last > same.last) Object.assign(same, { key: post.key, url: post.url, last: post.last });
  }
  return out;
}

/** Lần dùng gần nhất: lúc lên nhóm hoặc lúc lấy ra, cái nào sau. */
export const lastUsed = (post: RecyclePost, taken: Record<string, number> = {}) => Math.max(post.last, taken[post.key] || 0);

/** Hàng chờ của một nhóm: bài lâu chưa dùng nhất đứng đầu. Bài vừa lấy hoặc vừa đăng lại tự xuống cuối, xoay hết kho mới lặp. */
export function queueOf(posts: RecyclePost[], memory: RecycleMemory, groupId: string): RecyclePost[] {
  const hidden = new Set(memory.hidden[groupId]);
  const taken = memory.taken[groupId];
  return posts.filter((p) => !hidden.has(p.key)).sort((x, y) => lastUsed(x, taken) - lastUsed(y, taken) || x.last - y.last);
}

/** Xáo thứ tự trong mẻ đã chọn để bài cùng ngày, cùng chủ đề không lên liền nhau. Không đổi bài nào được chọn. */
export function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function readMemory(): RecycleMemory {
  try {
    const v = JSON.parse(localStorage.getItem(MEMORY_KEY) || 'null');
    return { taken: v?.taken || {}, hidden: v?.hidden || {}, lastBatch: v?.lastBatch || {} };
  } catch {
    return { taken: {}, hidden: {}, lastBatch: {} };
  }
}

export const saveMemory = (memory: RecycleMemory) => {
  try { localStorage.setItem(MEMORY_KEY, JSON.stringify(memory)); return true; } catch { return false; }
};
