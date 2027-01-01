import { useState } from 'react';

/** Tên miền đại diện cho logo: nguồn Facebook/Reddit/YouTube dùng logo nền tảng, còn lại theo tên miền báo. */
export const logoDomain = (url?: string, type?: string) => {
  if (type === 'REDDIT') return 'reddit.com';
  if (type === 'GROUP' || type === 'PAGE') return 'facebook.com';
  const hub = hubPlatform(url);
  if (hub) return HUB_DOMAIN[hub] || '';
  try {
    const host = new URL(url && /^https?:/i.test(url) ? url : `https://${url || ''}`).hostname.replace(/^www\./, '');
    if (host.endsWith('youtube.com') || host === 'youtu.be') return 'youtube.com';
    if (host.startsWith('cdn.24h.')) return '24h.com.vn';
    return host;
  } catch {
    return '';
  }
};

/** Feed RSSHub tự host: http://localhost:1200/<nền tảng>/… */
const HUB_DOMAIN: Record<string, string> = { facebook: 'facebook.com', tiktok: 'tiktok.com', instagram: 'instagram.com', telegram: 'telegram.org', threads: 'threads.net', google: 'news.google.com', twitter: 'x.com' };
const HUB_LABEL: Record<string, string> = { facebook: 'Facebook', tiktok: 'TikTok', instagram: 'Instagram', telegram: 'Telegram', threads: 'Threads', google: 'Google News', twitter: 'X' };
export const hubPlatform = (url?: string) => (url && /^https?:\/\/(localhost|127\.0\.0\.1):1200\//.test(url) ? url.split('/')[3] : '');

interface SourceLogoProps {
  url?: string;
  type?: string;
  /** Ảnh kênh riêng (VD avatar YouTube) — ưu tiên hơn favicon. */
  logoUrl?: string | null;
  name?: string;
  size?: number;
  className?: string;
}

/** Logo kênh/báo: ảnh kênh nếu có, không thì favicon theo tên miền, lỗi nữa thì chữ cái đầu. */
const SourceLogo = ({ url, type, logoUrl, name, size = 22, className = '' }: SourceLogoProps) => {
  const domain = logoDomain(url, type);
  const candidates = [logoUrl, domain ? `https://www.google.com/s2/favicons?domain=${domain}&sz=64` : null].filter(Boolean) as string[];
  const [idx, setIdx] = useState(0);
  const src = candidates[idx];
  const letter = (name || domain || '?').replace(/^[^\p{L}\p{N}]+/u, '').charAt(0).toUpperCase() || '?';
  return (
    <span className={`src-logo ${className}`} style={{ width: size, height: size, fontSize: Math.round(size * 0.5) }}>
      {src ? (
        <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setIdx((i) => i + 1)} />
      ) : (
        letter
      )}
    </span>
  );
};

export default SourceLogo;

/** Nhãn loại nguồn hiển thị. */
export const sourceKindLabel = (type?: string, url = '') =>
  type === 'REDDIT' ? 'Reddit'
    : type === 'THREADS' ? 'Threads'
    : type === 'TIKTOK_TAG' ? 'TikTok'
      // site:baoX.vn = đọc đúng một tờ báo qua Bing, không phải tìm theo từ khoá
      : type === 'NEWS_SEARCH' ? (/site(%3A|:)/i.test(url) ? 'Báo' : 'Tin theo từ khoá')
      : type === 'GOOGLE_TRENDS' ? 'Xu hướng Google'
        : type === 'RSS' ? (hubPlatform(url) ? HUB_LABEL[hubPlatform(url)] || 'Mạng xã hội' : /youtube\.com/.test(url) ? 'YouTube' : 'Báo')
          : type === 'PAGE' ? 'Fanpage' : 'Group';
