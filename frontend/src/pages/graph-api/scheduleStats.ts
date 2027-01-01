import dayjs from 'dayjs';
import { runtime, withSessionToken } from '../../config/runtime';

export type GraphPage = {
  id: number;
  platform: string;
  platformAccountId: string;
  pageName?: string;
  accountType?: string;
  tokenStatus?: 'OK' | 'EXPIRING_SOON' | 'EXPIRED' | 'UNKNOWN';
  tokenExpiresAt?: string;
  paused?: boolean | null;
  graphPageId?: string | null;
};

/** Một lịch đã gửi cho Facebook giữ. */
export type GraphReceipt = {
  id: number;
  accountId: number;
  pageName: string;
  pageId: string;
  remoteId?: string | null;
  publishAt: number;
  preview: string;
  state: 'CONFIRMED' | 'PUBLISHED' | 'UNKNOWN' | 'REJECTED';
  kind?: 'VIDEO' | null;
  mediaCount?: number | null;
  detail?: string | null;
  thumb?: string | null;
  createdAt?: number | null;
};

/** Bài tới giờ: phần mềm hỏi lại Facebook mỗi 5 phút, trong lúc đó coi là đang đăng. */
const POSTING_SECONDS = 15 * 60;

/** POSTING = vừa tới giờ, chờ Facebook báo đã lên. REVIEW = quá lâu mà Facebook chưa xác nhận. */
export type BoardStatus = 'UPCOMING' | 'POSTING' | 'PUBLISHED' | 'REVIEW' | 'REJECTED';

export function boardStatus(row: GraphReceipt, nowUnix: number): BoardStatus {
  if (row.state === 'PUBLISHED' || row.state === 'REJECTED') return row.state;
  if (row.state !== 'CONFIRMED') return 'REVIEW';
  return row.publishAt > nowUnix ? 'UPCOMING' : row.publishAt > nowUnix - POSTING_SECONDS ? 'POSTING' : 'REVIEW';
}

export type PageStat = { done: number; today: number; later: number; failed: number; review: number; posting: number; next: number; last: number };
export const EMPTY_STAT: PageStat = { done: 0, today: 0, later: 0, failed: 0, review: 0, posting: 0, next: 0, last: 0 };

/** Số của từng Trang: hôm nay đã đăng / còn chờ / lỗi, và bài đã hẹn cho các ngày sau. */
export function pageStats(rows: GraphReceipt[]): Map<number, PageStat> {
  const now = dayjs().unix();
  const from = dayjs().startOf('day').unix();
  const to = dayjs().endOf('day').unix();
  const out = new Map<number, PageStat>();
  for (const row of rows) {
    const s = out.get(row.accountId) || { ...EMPTY_STAT };
    const status = boardStatus(row, now);
    const isToday = row.publishAt >= from && row.publishAt <= to;
    if (status === 'UPCOMING') {
      if (isToday) s.today += 1; else s.later += 1;
      if (!s.next || row.publishAt < s.next) s.next = row.publishAt;
      if (row.publishAt > s.last) s.last = row.publishAt;
    } else if (status === 'POSTING') s.posting += 1;
    else if (status === 'PUBLISHED' && isToday) s.done += 1;
    else if (status === 'REJECTED' && row.publishAt >= from) s.failed += 1;
    else if (status === 'REVIEW' && isToday) s.review += 1;
    out.set(row.accountId, s);
  }
  return out;
}

/** Tên Trang, bỏ đuôi "(Graph API)" vì cả trang này đều là Graph API. */
export const cleanPageName = (name?: string | null, fallback = '') => (name || fallback).replace(/\s*\(Graph API\)\s*$/i, '');

export const isReady = (p: GraphPage) => !p.paused && p.tokenStatus !== 'EXPIRED';

export const shortTime = (unix: number) => {
  const d = dayjs.unix(unix);
  const today = dayjs();
  return d.isSame(today, 'day') ? d.format('HH:mm') : d.isSame(today.add(1, 'day'), 'day') ? `${d.format('HH:mm')} mai` : d.format('HH:mm DD/MM');
};

export const mediaSrc = (url: string) => (url.startsWith('/') ? withSessionToken(`${runtime.backendBase}${url}`) : url);

export function apiError(error: unknown, fallback: string) {
  const r = (error as { response?: { status?: number; data?: { message?: string } } }).response;
  if (r?.data?.message) return r.data.message;
  return r?.status === 404 || r?.status === 405 ? 'Cần khởi động lại backend để dùng tính năng này' : fallback;
}
