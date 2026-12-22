import { useState } from 'react';

/**
 * Ô xem trước ảnh/video. Chrome hay để trống ô video khi chỉ preload metadata → tua tới 0.1s để vẽ khung hình đầu;
 * có ảnh bìa (poster) thì dùng luôn. Video lỗi tải (link CDN hết hạn) thì hiện chữ thay vì ô đen.
 */
export default function MediaThumb({ url, video, poster }: { url: string; video: boolean; poster?: string | null }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <span className="ps-thumb-fail">{video ? 'Video' : 'Ảnh'}<br />không xem trước được</span>;
  if (!video) return <img src={url} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
  return (
    <video
      src={`${url}${url.includes('#') ? '' : '#t=0.1'}`}
      poster={poster || undefined}
      muted
      playsInline
      preload="metadata"
      onLoadedMetadata={(e) => { if (e.currentTarget.currentTime < 0.1) e.currentTarget.currentTime = 0.1; }}
      onError={() => setFailed(true)}
    />
  );
}
