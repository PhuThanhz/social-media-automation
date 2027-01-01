import { useRef, useState } from 'react';
import { message } from 'antd';
import { CameraOutlined } from '@ant-design/icons';

const KEY = 'recycleStore.logos';
const COLORS = ['#2e7cd6', '#1f9d68', '#c2571a', '#8a4fd0', '#c43d6b', '#16899c', '#a67c00', '#5563d6', '#b8433a', '#4b8a2c'];

const readLogos = (): Record<string, string> => {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; }
};
const colorOf = (id: string) => COLORS[[...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length];
const initials = (name: string) => (name.match(/[\p{L}\p{N}]+/gu) || ['?']).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

/** Cắt vuông giữa ảnh và thu nhỏ để lưu gọn trong trình duyệt. */
async function toSquare(file: File, size = 112): Promise<string> {
  const img = await createImageBitmap(file);
  const side = Math.min(img.width, img.height);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  canvas.getContext('2d')!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
  img.close();
  return canvas.toDataURL('image/jpeg', 0.85);
}

/** Ảnh nhóm: chữ viết tắt trên nền màu riêng, bấm vào để thay bằng ảnh thật (lưu trên máy này). */
export default function GroupLogo({ id, name }: { id: string; name: string }) {
  const [src, setSrc] = useState(() => readLogos()[id]);
  const input = useRef<HTMLInputElement>(null);

  const pick = async (file?: File) => {
    if (!file) return;
    let image: string;
    try { image = await toSquare(file); } catch { message.error('Không đọc được ảnh này. Chọn ảnh JPG hoặc PNG khác.'); return; }
    try { localStorage.setItem(KEY, JSON.stringify({ ...readLogos(), [id]: image })); setSrc(image); } catch { message.error('Bộ nhớ trình duyệt đầy, chưa lưu được ảnh.'); }
  };

  return (
    <button type="button" className="rs-logo" style={src ? undefined : { background: colorOf(id) }} title="Đổi ảnh nhóm" aria-label={`Đổi ảnh nhóm ${name}`} onClick={() => input.current?.click()}>
      {src ? <img src={src} alt="" /> : initials(name)}
      <i><CameraOutlined /></i>
      <input ref={input} type="file" accept="image/*" hidden onClick={(e) => e.stopPropagation()} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
    </button>
  );
}
