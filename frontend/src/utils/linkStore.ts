/** Kho link: lấy đúng link bài (không lấy link trang chủ của page hay link file ảnh) để copy hàng loạt. */
export interface LinkRow {
  id: number;
  title?: string | null;
  source?: string | null;
  post?: string | null;
  groupPosts?: string | null;
  target?: string | null;
  groups?: string | null;
  at?: string | null;
  type?: string | null;
}
export type LinkKind = 'POSTED' | 'SOURCE';

const isHttp = (u?: string | null): u is string => !!u && /^https?:\/\//i.test(u.trim());

/** Link trỏ tới một bài cụ thể trên Facebook; "profile.php?id=…" hay trang chủ page thì không tính. */
export const isPostLink = (u?: string | null): u is string =>
  isHttp(u) && /\/(posts|videos|reel|reels|permalink|share|watch|photo|photos|p|v)\b|permalink\.php|story\.php|photo\.php|story_fbid=|fbid=|[?&]v=|\/\d+_\d+/i.test(u);

export const linksOf = (r: LinkRow, kind: LinkKind): string[] => {
  if (kind === 'SOURCE') return isHttp(r.source) && !/fbcdn\.net|cdninstagram|^https?:\/\/(localhost|127\.)/i.test(r.source) ? [r.source.trim()] : [];
  return [r.post, ...(r.groupPosts || '').split(',')].map((u) => (u || '').trim()).filter(isPostLink);
};

export interface LinkItem { key: string; url: string; row: LinkRow }

/** Mỗi link một dòng, link trùng chỉ giữ lần đăng mới nhất (rows đã xếp mới nhất trước). */
export function toItems(rows: LinkRow[], kind: LinkKind): LinkItem[] {
  const seen = new Set<string>();
  const out: LinkItem[] = [];
  for (const row of rows) {
    for (const url of linksOf(row, kind)) {
      if (seen.has(url)) continue;
      seen.add(url);
      out.push({ key: url, url, row });
    }
  }
  return out;
}
