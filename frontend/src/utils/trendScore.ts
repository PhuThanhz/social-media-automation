/**
 * Điểm "đang lên": bài nào đang được tương tác nhanh NGAY BÂY GIỜ, không phải bài có tổng like cao nhất.
 * Bài cũ đã nổ thì khán giả đã xem rồi; bài mới 1–6 giờ mà tương tác tăng nhanh mới là bài nên đăng.
 *
 * tốc độ   = (thích + 2×bình luận + 3×chia sẻ + lượt xem/50) ÷ số giờ kể từ lúc đăng (tính tới lúc đo số liệu)
 * điểm     = tốc độ × hệ số độ mới (giảm dần khi bài cũ đi)
 * Bình luận/chia sẻ nặng hơn like vì là tín hiệu lan truyền mạnh hơn.
 */
export type TrendLevel = 'HOT' | 'RISING' | 'WARM' | 'SLOW' | 'OLD';

export type TrendInput = {
  reactions?: number;
  comments?: number;
  shares?: number;
  views?: number;
  postedUtime?: number; // giây
  postedAt?: string | number; // ISO hoặc mốc số (Hộp bài lưu mili-giây)
  publishedAt?: string | number;
  postedTime?: string; // nhãn tương đối: "2 giờ", "15 phút", "3d"…
  postedTimeLabel?: string;
  dateText?: string;
  statsAt?: string; // lúc đo số liệu (bài lấy từ cache đo lúc trước)
};

export type Trend = {
  level: TrendLevel;
  label: string;
  /** Điểm để sắp xếp (cao = nên đăng trước). */
  score: number;
  /** Tương tác mỗi giờ. */
  perHour: number;
  ageHours: number;
  /** Giải thích ngắn hiện khi rê chuột. */
  detail: string;
};

const LABEL: Record<TrendLevel, string> = {
  HOT: 'Rất nóng',
  RISING: 'Đang lên',
  WARM: 'Ấm',
  SLOW: 'Chậm',
  OLD: 'Đã cũ',
};

const HOUR = 3600 * 1000;

/** Đổi nhãn kiểu "2 giờ", "15 phút", "hôm qua", "3d", "5h" thành số giờ (null nếu không hiểu). */
export function parseRelativeAgeHours(text?: string): number | null {
  const t = (text || '').trim().toLowerCase();
  if (!t) return null;
  if (/vừa xong|vừa đăng|just now|^now$/.test(t)) return 0.1;
  if (/hôm qua|yesterday/.test(t)) return 24;
  const m = t.match(/(\d+)\s*(phút|giờ|ngày|tuần|mins?|minutes?|hrs?|hours?|days?|weeks?|[mhdw])(?![a-z])/); // không dùng \b: "giờ" kết thúc bằng chữ có dấu
  if (!m) return null;
  const n = Number(m[1]);
  const u = m[2];
  if (/^(phút|m|mins?|minutes?)$/.test(u)) return n / 60;
  if (/^(giờ|h|hrs?|hours?)$/.test(u)) return n;
  if (/^(ngày|d|days?)$/.test(u)) return n * 24;
  if (/^(tuần|w|weeks?)$/.test(u)) return n * 24 * 7;
  return null;
}

function postedMs(p: TrendInput): number | null {
  if (typeof p.postedUtime === 'number' && p.postedUtime > 0) return p.postedUtime * 1000;
  for (const raw of [p.postedAt, p.publishedAt]) {
    if (raw === undefined || raw === null || raw === '') continue;
    if (typeof raw === 'number' || /^\d{9,}$/.test(raw)) {
      const n = Number(raw);
      if (n > 0) return n > 1e12 ? n : n * 1000; // mili-giây hoặc giây
      continue;
    }
    const ms = Date.parse(raw);
    if (!Number.isNaN(ms) && ms > 0) return ms;
  }
  return null;
}

/** Hệ số độ mới: bài ≤ 12 giờ giữ nguyên, sau đó giảm dần — bài 3 ngày tuổi gần như không còn đáng đăng. */
function freshness(ageHours: number): number {
  if (ageHours <= 12) return 1;
  if (ageHours <= 24) return 0.8;
  if (ageHours <= 48) return 0.5;
  if (ageHours <= 72) return 0.3;
  return 0.1;
}

const fmtAge = (h: number) =>
  h < 1 ? `${Math.max(1, Math.round(h * 60))} phút` : h < 48 ? `${Math.round(h)} giờ` : `${Math.round(h / 24)} ngày`;

/** null khi thiếu số liệu (không có giờ đăng hoặc không có tương tác) — đừng đoán. */
export function computeTrend(p: TrendInput, nowMs: number = Date.now()): Trend | null {
  const engagement =
    (p.reactions || 0) + 2 * (p.comments || 0) + 3 * (p.shares || 0) + Math.round((p.views || 0) / 50);
  if (engagement <= 0) return null;

  const measuredAt = p.statsAt && !Number.isNaN(Date.parse(p.statsAt)) ? Date.parse(p.statsAt) : nowMs;
  let ageAtMeasure: number | null = null;
  let ageNow: number | null = null;
  const posted = postedMs(p);
  if (posted !== null) {
    ageAtMeasure = (measuredAt - posted) / HOUR;
    ageNow = (nowMs - posted) / HOUR;
  } else {
    const rel = parseRelativeAgeHours(p.postedTimeLabel || p.postedTime || p.dateText);
    if (rel !== null) {
      ageAtMeasure = rel;
      ageNow = rel + Math.max(0, (nowMs - measuredAt) / HOUR);
    }
  }
  if (ageAtMeasure === null || ageNow === null || ageAtMeasure < 0) return null;

  const perHour = engagement / Math.max(ageAtMeasure, 0.5);
  const score = Math.round(perHour * freshness(ageNow));

  let level: TrendLevel;
  if (ageNow > 72) level = 'OLD';
  else if (perHour >= 300) level = 'HOT';
  else if (perHour >= 60) level = 'RISING';
  else if (perHour >= 10) level = 'WARM';
  else level = 'SLOW';

  const detail = `${Math.round(perHour).toLocaleString('vi-VN')} tương tác/giờ · đăng ${fmtAge(ageNow)} trước`;
  return { level, label: LABEL[level], score, perHour, ageHours: ageNow, detail };
}

/** So sánh để sắp xếp: bài có điểm cao lên đầu, bài thiếu số liệu xuống cuối. */
export function compareByTrend(a: TrendInput, b: TrendInput, nowMs: number = Date.now()): number {
  const ta = computeTrend(a, nowMs);
  const tb = computeTrend(b, nowMs);
  return (tb?.score ?? -1) - (ta?.score ?? -1);
}
