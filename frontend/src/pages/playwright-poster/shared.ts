import dayjs from 'dayjs';
import type { GroupStatItem, PostQueue, SocialAccount } from './types';

export const stripVietnameseAccents = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export const filterSelectByLabel = (input: string, option?: { label?: unknown }) => {
  const label = String(option?.label || '').toLowerCase();
  const query = input.toLowerCase();
  return label.includes(query) || stripVietnameseAccents(label).includes(stripVietnameseAccents(query));
};

export interface ScrapeAccountOption {
  id: number;
  cUser: string;
  name: string;
  isPersonalVia: boolean;
  isHealthy: boolean;
  tokenStatus?: SocialAccount['tokenStatus'];
  account: SocialAccount;
}

export const extractCookieCUser = (cookie?: string): string => {
  const m = String(cookie || '').match(/(?:^|;\s*)c_user=(\d+)/);
  return m ? m[1] : '';
};

/**
 * Gom danh sách Via/Cookie dùng để quét Group & Fanpage, ưu tiên Via cá nhân (FACEBOOK_PROFILE)
 * và gộp trùng theo `c_user` để tránh lặp hàng chục Fanpage cùng dùng chung 1 Via mẹ.
 */
export const buildScrapeAccountOptions = (socialAccounts: SocialAccount[] = []): ScrapeAccountOption[] => {
  const withToken = (socialAccounts || []).filter((a) => a.accessToken && a.accessToken.trim().length > 0);
  const isPersonal = (a: SocialAccount) =>
    a.platform === 'FACEBOOK_PROFILE' || a.accountType === 'PERSONAL_PROFILE_COOKIE';
  const isOk = (a: SocialAccount) => a.tokenStatus === 'OK';

  // Sắp xếp: Via cá nhân OK → Via cá nhân khác → Page OK (ưu tiên Làm Sen) → Page khác
  const ranked = [...withToken].sort((a, b) => {
    const score = (x: SocialAccount) =>
      (isPersonal(x) ? 100 : 0) +
      (isOk(x) ? 50 : x.tokenStatus === 'EXPIRING_SOON' ? 20 : 0) +
      (x.pageName?.toLowerCase().includes('làm sen') ? 5 : 0);
    return score(b) - score(a) || Number(b.id) - Number(a.id);
  });

  const seenKeys = new Set<string>();
  const options: ScrapeAccountOption[] = [];
  for (const acc of ranked) {
    const cUser = extractCookieCUser(acc.accessToken);
    const dedupKey = cUser ? `cuser:${cUser}` : `id:${acc.id}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);
    const personal = isPersonal(acc);
    options.push({
      id: acc.id,
      cUser,
      name: acc.pageName || (cUser ? `Via ${cUser}` : `Tài khoản #${acc.id}`),
      isPersonalVia: personal,
      isHealthy: isOk(acc),
      tokenStatus: acc.tokenStatus,
      account: acc,
    });
  }
  return options;
};

export const resolveActiveScrapeAccount = (
  options: ScrapeAccountOption[],
  selectedId: number | null | undefined,
): SocialAccount | undefined => {
  if (!options || options.length === 0) return undefined;
  if (selectedId != null) {
    const picked = options.find((o) => o.id === selectedId);
    if (picked) return picked.account;
  }
  return (options.find((o) => o.isPersonalVia && o.isHealthy) || options.find((o) => o.isHealthy) || options[0])?.account;
};

export const buildExtraGroupOptions = (
  groupAccountsWithId: SocialAccount[],
  primaryGroupIds: string[] = []
) => {
  const primarySet = new Set(primaryGroupIds.map(String));
  return (groupAccountsWithId || [])
    .filter((g) => g.platformAccountId && !primarySet.has(String(g.platformAccountId)))
    .map((g) => {
      const idStr = String(g.platformAccountId);
      const nameStr = g.pageName || idStr;
      return {
        value: idStr,
        label: `${nameStr} (${idStr})`,
        name: nameStr,
        healthStatus: g.groupHealthStatus,
      };
    });
};

export const resolveItemGroupTargets = (
  baseGroups: string[],
  extraGroupIds: string[] | undefined,
  distributionMode: 'PAGE_PER_GROUP' | 'ROUND_ROBIN_POSTS' | 'CROSS_ALL',
  itemIdx: number
): string[] => {
  const primaryForItem =
    distributionMode === 'ROUND_ROBIN_POSTS' && baseGroups.length > 0
      ? [baseGroups[itemIdx % baseGroups.length]]
      : baseGroups;
  const extras = (extraGroupIds || []).map(String).filter((g) => g.trim().length > 0);
  return Array.from(new Set([...primaryForItem, ...extras]));
};

export const EMPTY_GROUP_STAT: GroupStatItem = {
  publishedToday: 0,
  publishedThisWeek: 0,
  publishedThisMonth: 0,
  pendingCount: 0,
  failedCount: 0,
  pendingByPage: new Map(),
  pendingPagesList: [],
  nextScheduledAt: null,
  lastScheduledAt: null,
  todayFinishTimeText: null,
  avgGapMinutes: null,
  hourlySlots: [],
};

export const PAGE_PALETTE = [
  { bg: 'bg-blue-500', text: 'text-blue-300', border: 'border-blue-500/40', tagColor: 'blue', fill: '#4f9cf5' },
  { bg: 'bg-purple-500', text: 'text-purple-300', border: 'border-purple-500/40', tagColor: 'purple', fill: '#a87bf0' },
  { bg: 'bg-emerald-500', text: 'text-emerald-300', border: 'border-emerald-500/40', tagColor: 'green', fill: '#3ed67e' },
  { bg: 'bg-amber-500', text: 'text-amber-300', border: 'border-amber-500/40', tagColor: 'gold', fill: '#ffb020' },
  { bg: 'bg-rose-500', text: 'text-rose-300', border: 'border-rose-500/40', tagColor: 'volcano', fill: '#ff6b7a' },
  { bg: 'bg-cyan-500', text: 'text-cyan-300', border: 'border-cyan-500/40', tagColor: 'cyan', fill: '#35c5d6' },
  { bg: 'bg-pink-500', text: 'text-pink-300', border: 'border-pink-500/40', tagColor: 'magenta', fill: '#ef7ab8' },
  { bg: 'bg-indigo-500', text: 'text-indigo-300', border: 'border-indigo-500/40', tagColor: 'geekblue', fill: '#8088f5' },
];

export const stripEmojiPrefix = (name?: string) =>
  (name || '').replace(/^[^\p{L}\p{N}@]+/gu, '').trim();

export const cleanMarkdownAsterisks = (text: string | null | undefined): string => {
  if (!text) return '';
  return text
    .replace(/\*{2,}/g, '')
    .replace(/(^|[^\*])\*([^\*\r\n]+)\*([^\*]|$)/g, '$1$2$3')
    .replace(/^[ \t]*\*+[ \t]*/gm, '')
    .replace(/[ \t]*\*+[ \t]*$/gm, '')
    .trim();
};

export const DEFAULT_SAVED_COMMENT = `🐱 Mời mọi người ghé “Nhà Mèo Mồ Côi” một chút nha! 🐾💗
Mọi người có thể ghé link xem thử, không mua cũng không sao đâu ạ 🥰 Chỉ cần mỗi lượt ghé thăm, và nếu có phát sinh đơn hàng thì một phần nhỏ cũng sẽ góp thêm vào việc chăm sóc các bé mèo hoang, mèo mồ côi 🐈⬛🏠
👉 https://s.shopee.vn/9fLALT7wfw
Cảm ơn mọi người đã dành chút yêu thương cho các em 🥹🐾💗`;

export const STORAGE_KEY_COMMENT = 'autopost_default_affiliate_comment';

export type PostMediaType = 'ALL' | 'VIDEO' | 'IMAGE' | 'TEXT' | 'COLOR_BACKGROUND';

export interface PostMediaInfo {
  type: 'VIDEO' | 'IMAGE' | 'TEXT' | 'COLOR_BACKGROUND';
  label: string;
  badgeText: string;
  color: string;
  tagColor: string;
  iconName: 'video' | 'image' | 'text' | 'palette';
  videoCount: number;
  imageCount: number;
  mediaCount: number;
  hasVideo: boolean;
  hasImage: boolean;
  isColorBackground: boolean;
  isTextOnly: boolean;
  rawMediaList: string[];
}

export const isVideoMediaUrl = (url: string): boolean => {
  if (!url) return false;
  return /\.mp4|\.mov|\.webm|\/video\/|\/v\/t16\/|\/v\/t2\/|\/m84\/|\/m86\/|\/m366\/|\/m367\/|\/o1\/v\/|video_dashinit/i.test(url);
};

export const isVideoOriginalUrl = (url: string): boolean => {
  if (!url) return false;
  return /\/(?:reel|reels|watch|videos|share\/v)\//i.test(url) || /[\?&]v=/i.test(url);
};

export const parseRawMediaUrls = (mediaUrls?: string | string[] | null): string[] => {
  if (!mediaUrls) return [];
  if (Array.isArray(mediaUrls)) {
    return mediaUrls.map((u) => String(u).trim()).filter(Boolean);
  }
  const str = String(mediaUrls).trim();
  if (!str || str === '[]') return [];
  if (str.startsWith('[') && str.endsWith(']')) {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) {
        return parsed.map((u) => String(u).trim()).filter(Boolean);
      }
    } catch {
      // fallback
    }
  }
  return str.split(/[\n,]+/).map((u) => u.trim()).filter(Boolean);
};

export const detectPostMedia = (post: {
  postType?: string;
  mediaUrls?: string | string[];
  originalUrl?: string;
  content?: string;
}): PostMediaInfo => {
  const rawList = parseRawMediaUrls(post.mediaUrls);
  const explicitType = (post.postType || '').toUpperCase();
  const url = post.originalUrl || '';

  const hasVideoFromUrl = isVideoOriginalUrl(url);
  const videoUrls = rawList.filter(isVideoMediaUrl);
  const photoUrls = rawList.filter((u) => !isVideoMediaUrl(u));

  const hasVideo = explicitType === 'VIDEO' || videoUrls.length > 0 || hasVideoFromUrl;
  const isColorBackground = explicitType === 'COLOR_BACKGROUND';
  const hasImage = !hasVideo && !isColorBackground && (explicitType === 'IMAGE' || photoUrls.length > 0);

  if (hasVideo) {
    const vCount = Math.max(videoUrls.length, 1);
    const isReels = /\/(?:reel|reels)\//i.test(url);
    const badgeText = isReels
      ? (vCount > 1 ? `${vCount} Reels` : '🎬 Reels')
      : (vCount > 1 ? `${vCount} Video` : '🎬 Video');
    return {
      type: 'VIDEO',
      label: isReels ? 'Reels (Video ngắn)' : 'Video',
      badgeText,
      color: 'purple',
      tagColor: 'purple',
      iconName: 'video',
      videoCount: vCount,
      imageCount: photoUrls.length,
      mediaCount: vCount + photoUrls.length,
      hasVideo: true,
      hasImage: photoUrls.length > 0,
      isColorBackground: false,
      isTextOnly: false,
      rawMediaList: rawList,
    };
  }

  if (isColorBackground) {
    return {
      type: 'COLOR_BACKGROUND',
      label: 'Status nền màu',
      badgeText: '🎨 Nền màu',
      color: 'magenta',
      tagColor: 'magenta',
      iconName: 'palette',
      videoCount: 0,
      imageCount: photoUrls.length,
      mediaCount: photoUrls.length,
      hasVideo: false,
      hasImage: photoUrls.length > 0,
      isColorBackground: true,
      isTextOnly: false,
      rawMediaList: rawList,
    };
  }

  if (hasImage) {
    const imgCount = photoUrls.length > 0 ? photoUrls.length : 1;
    return {
      type: 'IMAGE',
      label: 'Hình ảnh',
      badgeText: imgCount > 1 ? `🖼️ ${imgCount} ảnh` : '🖼️ Ảnh',
      color: 'cyan',
      tagColor: 'cyan',
      iconName: 'image',
      videoCount: 0,
      imageCount: imgCount,
      mediaCount: imgCount,
      hasVideo: false,
      hasImage: true,
      isColorBackground: false,
      isTextOnly: false,
      rawMediaList: rawList,
    };
  }

  return {
    type: 'TEXT',
    label: 'Chỉ chữ (Text)',
    badgeText: '📝 Chỉ chữ',
    color: 'default',
    tagColor: 'default',
    iconName: 'text',
    videoCount: 0,
    imageCount: 0,
    mediaCount: 0,
    hasVideo: false,
    hasImage: false,
    isColorBackground: false,
    isTextOnly: true,
    rawMediaList: rawList,
  };
};

export const stripAccentsLower = (text: string): string =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export const getAccountViaKey = (account: SocialAccount): string => {
  if (account.postingIdentityAccountId) {
    return `id:${account.postingIdentityAccountId}`;
  }
  const cUser = account.accessToken?.match(/c_user=(\d+)/)?.[1];
  return cUser ? `cuser:${cUser}` : `self:${account.id}`;
};

export const interleaveAccountsAcrossVias = (
  accounts: SocialAccount[],
  limit: number
): SocialAccount[] => {
  if (limit <= 0 || accounts.length === 0) return [];
  const valid = accounts.filter((a) => a.tokenStatus !== 'EXPIRED');
  const pool = valid.length > 0 ? valid : accounts;

  const buckets = new Map<string, SocialAccount[]>();
  for (const acc of pool) {
    const key = getAccountViaKey(acc);
    const list = buckets.get(key);
    if (list) list.push(acc);
    else buckets.set(key, [acc]);
  }

  const queues = Array.from(buckets.values());
  const picked: SocialAccount[] = [];
  let idx = 0;
  while (picked.length < limit) {
    let addedInRound = false;
    for (const queue of queues) {
      if (idx < queue.length) {
        picked.push(queue[idx]);
        addedInRound = true;
        if (picked.length >= limit) break;
      }
    }
    if (!addedInRound) break;
    idx++;
  }
  return picked;
};


/** Khoá nơi đăng: cùng 1 Page dù qua Via nào cũng là một; nick cá nhân thì mỗi nick là một. */
export const targetPlaceKey = (value: string): string => (value.startsWith('PERSONAL') ? value : value.split(':')[0]);

/**
 * "Mỗi page đăng hết": mỗi link lên mỗi Page đúng 1 lần. Page được chọn qua nhiều Via thì các Via thay phiên nhau
 * (link 1 Via A, link 2 Via B…), không phải Via nào cũng đăng — như vậy bài sẽ bị trùng trên cùng Page.
 */
export const fanOutTargets = (values: string[], linkCount: number): string[][] => {
  const byPlace = new Map<string, string[]>();
  values.forEach((v) => { const k = targetPlaceKey(v); byPlace.set(k, [...(byPlace.get(k) || []), v]); });
  const places = Array.from(byPlace.values());
  return Array.from({ length: linkCount }, (_, i) => places.map((vias) => vias[i % vias.length]));
};

// ===== Hàng đợi dạng dòng thời gian =====
/** Mốc giờ hiển thị cho 1 bài: chờ → giờ hẹn, đã đăng → giờ đăng, đang/lỗi → lần cập nhật cuối. */
export const queueDisplayTime = (record: PostQueue): string | undefined => {
  if (record.status === 'PENDING') return record.scheduledAt || record.createdAt;
  if (record.status === 'PUBLISHED') return record.publishedAt || record.updatedAt || record.scheduledAt;
  return record.updatedAt || record.scheduledAt || record.createdAt;
};

export const QUEUE_STATUS_LABEL: Record<string, string> = {
  PROCESSING: 'Đang đăng',
  META_SCHEDULING: 'Đang gửi lịch lên Facebook',
  META_SCHEDULED: 'Facebook đã nhận lịch',
  PENDING: 'Chờ đăng',
  FAILED: 'Lỗi đăng',
  CANCELLED: 'Đã hủy',
  NEEDS_REVIEW: 'Cần xác minh',
  PUBLISHED: 'Đã đăng',
};

const VI_WEEKDAY = ['CN', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
/** "Hôm nay" / "Ngày mai" / "Hôm qua" / "Thứ 5, 10/12" */
export const queueDayLabel = (value?: string): string => {
  if (!value) return 'Không rõ ngày';
  const d = dayjs(value);
  const today = dayjs();
  if (d.isSame(today, 'day')) return 'Hôm nay';
  if (d.isSame(today.add(1, 'day'), 'day')) return 'Ngày mai';
  if (d.isSame(today.subtract(1, 'day'), 'day')) return 'Hôm qua';
  return `${VI_WEEKDAY[d.day()]}, ${d.format(d.isSame(today, 'year') ? 'DD/MM' : 'DD/MM/YYYY')}`;
};

/** Khóa nhóm "trạng thái|ngày" — danh sách đã sắp theo trạng thái rồi thời gian nên nhóm liền mạch. */
export const queueGroupKey = (record: PostQueue): string => {
  const t = queueDisplayTime(record);
  return `${record.status}|${t ? dayjs(t).format('YYYY-MM-DD') : '-'}`;
};
