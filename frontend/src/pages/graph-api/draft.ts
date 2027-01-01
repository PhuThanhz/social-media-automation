import dayjs, { type Dayjs } from 'dayjs';
import type { GraphLinkItem } from './GraphLinkImport';

const KEY = 'graph_compose_draft';
/** Link ảnh/video của Facebook, TikTok chỉ sống vài ngày: nháp cũ hơn mức này thì cào lại. */
const STALE_MS = 24 * 3600_000;

export type GraphDraft = {
  items: GraphLinkItem[];
  pageIds: number[];
  start: number | null;
  intervalMinutes: number;
  pageOffsetMinutes: number;
  postToFeed: boolean;
  postToStory: boolean;
};

function read(): (GraphDraft & { savedAt: number }) | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    return saved && Array.isArray(saved.items) && saved.items.length > 0 ? saved : null;
  } catch {
    return null;
  }
}

/** Bài đang cào dở hoặc đã cũ thì để ở trạng thái đang tải, GraphLinkImport sẽ tự cào lại (giữ chữ đã sửa).
 *  Bài cũ phải bấm Giữ bài lại vì ảnh, video được lấy mới. */
export function loadDraft(): GraphDraft | null {
  const saved = read();
  if (!saved) return null;
  const stale = Date.now() - (saved.savedAt || 0) > STALE_MS;
  return {
    ...saved,
    items: saved.items.map((item) => (stale && item.url && item.status === 'ready' ? { ...item, status: 'loading' as const, approved: false, decision: undefined } : item)),
  };
}

export function saveDraft(draft: GraphDraft) {
  try {
    if (draft.items.length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify({ ...draft, savedAt: Date.now() }));
  } catch { /* hết chỗ lưu thì thôi, không chặn việc soạn */ }
}

/** Sửa danh sách bài ngay trong nháp, dùng khi trang đã đóng mà lượt gửi vẫn đang chạy. */
export function patchDraftItems(change: (items: GraphLinkItem[]) => GraphLinkItem[]) {
  const saved = read();
  if (saved) saveDraft({ ...saved, items: change(saved.items) });
}

export const draftStart = (draft: GraphDraft | null): Dayjs | null =>
  draft?.start && draft.start > dayjs().unix() ? dayjs.unix(draft.start) : null;
