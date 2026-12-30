/** Phần Hộp bài dùng để gộp dữ liệu — tách khỏi giao diện để dễ kiểm tra. */

export interface SyncPost {
  inboxId: number;
  foundAt?: string;
  content?: string;
  contentLen?: number;
  fromTelegram?: boolean;
  kind?: string;
  title?: string;
}

export interface InboxChanges<T> {
  serverTime: string;
  full: boolean;
  removedIds: number[];
  items: T[];
}

/** Giờ máy chủ dạng "2026-12-22T23:30:28.14" (không múi giờ) lùi lại ms, giữ nguyên dạng. */
export const shiftServerTime = (t: string, ms: number): string =>
  new Date(Date.parse(`${t.slice(0, 19)}Z`) - ms).toISOString().slice(0, 19);

/** Mốc an toàn sau khi tải cả hộp: bài mới nhất trong hộp chắc chắn không muộn hơn lúc tải. */
export const newestFoundAt = (posts: SyncPost[]): string | null =>
  posts.reduce<string | null>((max, p) => (p.foundAt && (!max || p.foundAt > max) ? p.foundAt : max), null);

/** Gộp phần thay đổi: bài mới lên đầu, bài đổi thay tại chỗ (giữ toàn văn đã tải), bỏ bài đã dùng và bài quá hạn xem. */
export function mergeInbox<T extends SyncPost>(prev: T[], items: T[], removed: Set<number>, days: number | null): T[] {
  const incoming = new Map(items.map((p) => [p.inboxId, p]));
  const cutoff = days ? Date.now() - days * 86_400_000 : 0;
  const kept: T[] = [];
  for (const p of prev) {
    if (removed.has(p.inboxId)) continue;
    const n = incoming.get(p.inboxId);
    if (n) {
      incoming.delete(p.inboxId);
      kept.push(p.content != null && p.contentLen === n.contentLen ? { ...n, content: p.content } : n);
    } else if (!cutoff || p.fromTelegram || !p.foundAt || Date.parse(p.foundAt) >= cutoff) {
      kept.push(p);
    }
  }
  return incoming.size ? [...[...incoming.values()].filter((p) => !removed.has(p.inboxId)), ...kept] : kept;
}

const DUP_WINDOW_MS = 3 * 86_400_000;
const titleCache = new WeakMap<object, string>();
/** Bài không đổi thì tiêu đề chuẩn hoá một lần, đổi tab hay tuyến khỏi tính lại. */
const normTitle = (p: SyncPost): string => {
  let t = titleCache.get(p);
  if (t === undefined) {
    t = (p.title || '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    titleCache.set(p, t);
  }
  return t;
};

/**
 * Gộp bài báo trùng tiêu đề trong cùng tuyến (list đã xếp thứ tự). Giữ chỗ của bài đứng trước,
 * nhưng hiện bản từ nguồn tin cậy hơn. dups: id bài đang hiện → các bản còn lại.
 */
export function groupSameTitle<T extends SyncPost>(list: T[], laneOf: (p: T) => string, trustOf: (p: T) => number): { list: T[]; dups: Map<number, T[]> } {
  const groups = new Map<string, { found: number; items: T[] }[]>();
  const slots: T[][] = [];
  for (const p of list) {
    const title = p.kind === 'NEWS' && !p.fromTelegram && p.title ? normTitle(p) : '';
    if (title.length <= 25) {
      slots.push([p]);
      continue;
    }
    const key = `${laneOf(p)}|${title}`;
    const found = p.foundAt ? Date.parse(p.foundAt) || 0 : 0;
    const same = groups.get(key);
    const hit = same?.find((g) => Math.abs(g.found - found) <= DUP_WINDOW_MS);
    if (hit) {
      hit.items.push(p);
      continue;
    }
    const g = { found, items: [p] };
    if (same) same.push(g);
    else groups.set(key, [g]);
    slots.push(g.items);
  }
  const dups = new Map<number, T[]>();
  const out = slots.map((items) => {
    if (items.length === 1) return items[0];
    const best = items.reduce((a, b) => (trustOf(b) > trustOf(a) ? b : a));
    dups.set(best.inboxId, items.filter((x) => x !== best));
    return best;
  });
  return { list: out, dups };
}
