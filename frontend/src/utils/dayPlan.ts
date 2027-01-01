import type { LinkRow } from './linkStore';
import type { GroupSuggestions, SuggestPost } from './groupSuggest';
import { buildStores, DAY_MS, FRESH_DAYS, groupIdsOf, keyOf, lastUsed, queueOf, shuffle, type RecycleMemory } from './recycleStore';

/** Lên bài cho mọi nhóm trong một ngày: mỗi nhóm thêm bao nhiêu bài, bài nào, Trang nào đăng. Chỉ tính, không gửi gì. */
export interface QueueRow {
  status: string;
  originalUrl?: string | null;
  targetFanpageId?: string | null;
  targetGroupNames?: string | null;
  scheduledAt?: string | null;
  publishedAt?: string | null;
  createdAt?: string | null;
}
export interface Connection {
  id: number;
  platform?: string;
  accountType?: string;
  platformAccountId?: string;
  pageName?: string;
  tokenStatus?: string;
  paused?: boolean | null;
}
export interface PlanPage { pageId: string; value: string; name: string }
export interface PlanItem<T> { key: string; url: string; fresh?: T; why: string; old?: { title: string; last: number; times: number } }
export interface GroupPlan<T> {
  id: string;
  target: number;
  /** Bài của nhóm đã đăng hoặc đang chờ trong đúng ngày đó */
  have: number;
  need: number;
  pages: PlanPage[];
  items: PlanItem<T>[];
}

const LEARN_DAYS = 7;
const MAX_PER_DAY = 60;
const WAITING = new Set(['PENDING', 'PROCESSING']);
const msOf = (t?: string | null) => (t ? new Date(t).getTime() : NaN);
const dayOf = (ms: number) => new Date(ms).toDateString();
const groupsOf = (r: QueueRow) => groupIdsOf({ id: 0, groups: r.targetGroupNames });
/** Cờ "ẩn danh" đăng bằng nick cá nhân, không phải bằng Trang. */
const isAnon = (r: QueueRow) => (r.targetGroupNames || '').includes('GROUP_ONLY_ANON:');

/** Số bài của mỗi nhóm trong một ngày: đã đăng cộng đang chờ. */
function countByDay(queue: QueueRow[]): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const r of queue) {
    const at = r.status === 'PUBLISHED' ? msOf(r.publishedAt) : WAITING.has(r.status) ? msOf(r.scheduledAt) : NaN;
    if (Number.isNaN(at)) continue;
    for (const id of new Set(groupsOf(r))) {
      const g = out.get(id) || out.set(id, new Map()).get(id)!;
      g.set(dayOf(at), (g.get(dayOf(at)) || 0) + 1);
    }
  }
  return out;
}

/** Mức đăng mỗi ngày của nhóm: trung bình các ngày có bài trong 7 ngày, tính cả bài đã lên lịch hôm nay. */
const usualPerDay = (days: Map<string, number> | undefined, now: number): number => {
  const recent = [...(days || [])].filter(([d]) => { const at = new Date(d).getTime(); return at > now - LEARN_DAYS * DAY_MS && at <= now; }).map(([, n]) => n);
  return recent.length ? Math.min(MAX_PER_DAY, Math.round(recent.reduce((x, y) => x + y, 0) / recent.length)) : 0;
};

/**
 * Trang đăng của nhóm = Trang đã đăng được vào nhóm trong 7 ngày. Mỗi Trang lấy kết nối dùng gần nhất mà còn sống:
 * kết nối hết hạn, đang tạm dừng hoặc đã xoá thì bỏ.
 */
export function pagesOfGroups(queue: QueueRow[], connections: Connection[]): Map<string, PlanPage[]> {
  const alive = new Map(connections.filter((c) => c.platform === 'FACEBOOK_PAGE' && c.accountType !== 'PAGE_TOKEN' && c.tokenStatus === 'OK' && !c.paused)
    .map((c) => [`${c.platformAccountId}:${c.accountType}:${c.id}`, c]));
  const proven = new Map<string, Set<string>>();
  const best = new Map<string, Map<string, { at: number; value: string }>>();
  for (const r of queue) {
    const value = r.targetFanpageId || '';
    if (isAnon(r) || (r.status !== 'PUBLISHED' && !WAITING.has(r.status))) continue;
    const pageId = value.split(':')[0];
    for (const id of groupsOf(r)) {
      if (r.status === 'PUBLISHED') (proven.get(id) || proven.set(id, new Set()).get(id)!).add(pageId);
      if (!alive.has(value)) continue;
      const g = best.get(id) || best.set(id, new Map()).get(id)!;
      const at = msOf(r.createdAt) || 0;
      if (!g.has(pageId) || at > g.get(pageId)!.at) g.set(pageId, { at, value });
    }
  }
  return new Map([...best].map(([id, pages]) => [id, [...pages].filter(([pageId]) => proven.get(id)?.has(pageId))
    .map(([pageId, p]) => ({ pageId, value: p.value, name: alive.get(p.value)?.pageName || pageId }))
    .sort((a, b) => a.name.localeCompare(b.name, 'vi'))]));
}

export interface PlanOptions<T> {
  now: number;
  /** Ngày lên bài (ms, lúc nào trong ngày cũng được) */
  day: number;
  rows: LinkRow[];
  queue: QueueRow[];
  connections: Connection[];
  suggestions: GroupSuggestions<T>[];
  recycle: RecycleMemory;
  /** Số bài mỗi ngày người dùng tự đặt */
  targets: Record<string, number>;
  pagesOff: Record<string, string[]>;
  noRecycle: Record<string, boolean>;
  groupsOff: Record<string, boolean>;
  /** "nhóm|mã bài" đã bấm Bỏ */
  dropped: Set<string>;
}

export function buildDayPlan<T extends SuggestPost>(o: PlanOptions<T>): GroupPlan<T>[] {
  const days = countByDay(o.queue);
  const pages = pagesOfGroups(o.queue, o.connections);
  const plans: GroupPlan<T>[] = o.suggestions.map((s) => {
    const target = o.targets[s.id] ?? usualPerDay(days.get(s.id), o.now);
    const own = days.get(s.id)?.get(dayOf(o.day)) || 0;
    return { id: s.id, target, have: own, need: Math.max(0, target - own), pages: pages.get(s.id) || [], items: [] };
  });

  // Mỗi vòng mỗi nhóm lấy một bài, để nhóm đứng đầu không giành hết bài hay; một bài chỉ vào một nhóm
  // Bài đang nằm trong lịch hoặc chờ duyệt cũng coi như đã dùng
  const used = new Set(o.queue.filter((r) => r.originalUrl && (WAITING.has(r.status) || r.status === 'PENDING_APPROVAL')).map((r) => keyOf(r.originalUrl!)));
  const wants = (p: GroupPlan<T>) => !o.groupsOff[p.id] && p.items.length < p.need
    && p.pages.some((page) => !o.pagesOff[p.id]?.includes(page.pageId));
  const fill = (lists: Map<string, PlanItem<T>[]>) => {
    for (let moved = true; moved;) {
      moved = false;
      for (const p of plans) {
        if (!wants(p)) continue;
        const list = lists.get(p.id) || [];
        let next = list.shift();
        while (next && (used.has(next.key) || o.dropped.has(`${p.id}|${next.key}`))) next = list.shift();
        if (!next) continue;
        used.add(next.key);
        p.items.push(next);
        moved = true;
      }
    }
  };
  // Bài chỉ có chữ bị bỏ: máy chủ báo lỗi "không tìm thấy ảnh/video"
  fill(new Map(o.suggestions.map((s) => [s.id, s.list.filter((x) => x.post.mediaType !== 'TEXT')
    .map((x) => ({ key: keyOf(x.post.url), url: x.post.url, fresh: x.post, why: x.why }))])));
  const stores = buildStores(o.rows);
  fill(new Map(plans.filter((p) => !o.noRecycle[p.id] && wants(p)).map((p) => [p.id,
    queueOf(stores.get(p.id) || [], o.recycle, p.id)
      .filter((x) => lastUsed(x, o.recycle.taken[p.id]) < o.now - FRESH_DAYS * DAY_MS)
      .map((x) => ({ key: x.key, url: x.url, why: 'Bài cũ bù vào', old: { title: x.title, last: x.last, times: x.times } }))])));
  return plans;
}

export interface Assigned<T> { groupId: string; page: PlanPage; item: PlanItem<T> }

/** Chia bài cho Trang: Trang đang ít bài nhất trong ngày nhận trước, nên các Trang đều tay dù đăng chung nhiều nhóm. */
export function assignPages<T>(plans: GroupPlan<T>[], queue: QueueRow[], day: number, pagesOff: Record<string, string[]>): Assigned<T>[] {
  const load = new Map<string, number>();
  for (const r of queue) {
    if (!WAITING.has(r.status) || dayOf(msOf(r.scheduledAt)) !== dayOf(day)) continue;
    const pageId = (r.targetFanpageId || '').split(':')[0];
    load.set(pageId, (load.get(pageId) || 0) + 1);
  }
  return plans.flatMap((p) => {
    const pages = p.pages.filter((x) => !pagesOff[p.id]?.includes(x.pageId));
    if (pages.length === 0) return [];
    const inGroup = new Map<string, number>();
    return shuffle(p.items).map((item) => {
      // Đều trong nhóm trước, rồi mới tới đều giữa các nhóm
      const page = [...pages].sort((a, b) => (inGroup.get(a.pageId) || 0) - (inGroup.get(b.pageId) || 0)
        || (load.get(a.pageId) || 0) - (load.get(b.pageId) || 0))[0];
      inGroup.set(page.pageId, (inGroup.get(page.pageId) || 0) + 1);
      load.set(page.pageId, (load.get(page.pageId) || 0) + 1);
      return { groupId: p.id, page, item };
    });
  });
}

export interface Loaded { caption: string; mediaUrls: string[] }

/** Nội dung gửi lên máy chủ: cùng dạng với nút tạo bài ở Đăng tự động, rải đều trong khung giờ của ngày. */
export function planPayload<T>(tasks: (Assigned<T> & { loaded: Loaded })[], from: string, to: string) {
  const all = <V,>(v: V) => tasks.map(() => v);
  return {
    urls: tasks.map((t) => t.item.url),
    targetFanpageId: tasks[0]?.page.value,
    targetFanpageIds: tasks.map((t) => t.page.value),
    targetGroupNamesList: tasks.map((t) => `GROUP_ONLY:${t.groupId}`),
    customCaptions: tasks.map((t) => t.loaded.caption),
    customMediaUrls: tasks.map((t) => t.loaded.mediaUrls.join(',')),
    includeCredits: all(true),
    commentDisabled: all(false),
    groupCommentEnabled: all(false),
    scheduleMode: 'QUEUE',
    publishNow: false,
    groupTimingMode: 'SPREAD_DAY',
    groupSpreadStart: from,
    groupSpreadEnd: to,
    recycledUrls: tasks.filter((t) => t.item.old).map((t) => t.item.url),
  };
}
