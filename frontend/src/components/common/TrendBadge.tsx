import { Tooltip } from 'antd';
import { computeTrend, type TrendInput } from '../../utils/trendScore';

/** Nhãn "đang lên" của 1 bài: chữ màu + tốc độ tương tác, rê chuột xem giải thích. Thiếu số liệu thì ghi rõ. */
export default function TrendBadge({ post, compact = false }: { post: TrendInput; compact?: boolean }) {
  const t = computeTrend(post);
  if (!t) {
    if (compact) return null;
    return (
      <Tooltip title="Chưa có đủ lượt tương tác hoặc giờ đăng để tính bài có đang lên không">
        <span className="trend-badge trend-none">Chưa có số liệu</span>
      </Tooltip>
    );
  }
  const rate = Math.round(t.perHour).toLocaleString('vi-VN');
  return (
    <Tooltip title={`${t.detail}. Điểm = tương tác mỗi giờ × độ mới của bài.`}>
      <span className={`trend-badge trend-${t.level.toLowerCase()}`}>
        {t.label}
        {!compact && <span className="trend-rate"> · {rate}/giờ</span>}
      </span>
    </Tooltip>
  );
}
