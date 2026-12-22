import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface BackgroundPreset {
  id: string;
  label: string;
  url?: string;
  thumb?: string;
  /** Nền vẽ bằng CSS (gradient), không cần tải ảnh. */
  css?: string;
  /** Ảnh vốn đã tối: không phủ thêm lớp tối, thẻ dùng kính sáng hơn để nổi lên. */
  dark?: boolean;
}

// Ảnh nền tải từ Unsplash (Unsplash License), lưu ở public/backgrounds.
export const BACKGROUNDS: BackgroundPreset[] = [
  // Nền mặc định và bộ khối cong viền sáng, cùng bộ với KSVH
  { id: 'default', label: 'Tím xanh đậm', url: '/backgrounds/tim-xanh-dam.webp', thumb: '/backgrounds/tim-xanh-dam-thumb.webp', dark: true },
  { id: 'xanh-coban-dem', label: 'Xanh cô ban đêm', url: '/backgrounds/xanh-coban-dem.webp', thumb: '/backgrounds/xanh-coban-dem-thumb.webp', dark: true },
  { id: 'ngoc-lam-dem', label: 'Ngọc lam đêm', url: '/backgrounds/ngoc-lam-dem.webp', thumb: '/backgrounds/ngoc-lam-dem-thumb.webp', dark: true },
  { id: 'man-chin-dem', label: 'Mận chín đêm', url: '/backgrounds/man-chin-dem.webp', thumb: '/backgrounds/man-chin-dem-thumb.webp', dark: true },
  { id: 'ho-phach-dem', label: 'Hổ phách đêm', url: '/backgrounds/ho-phach-dem.webp', thumb: '/backgrounds/ho-phach-dem-thumb.webp', dark: true },
  { id: 'luc-bao-dem', label: 'Lục bảo đêm', url: '/backgrounds/luc-bao-dem.webp', thumb: '/backgrounds/luc-bao-dem-thumb.webp', dark: true },
  { id: 'titan-dem', label: 'Titan đêm', url: '/backgrounds/titan-dem.webp', thumb: '/backgrounds/titan-dem-thumb.webp', dark: true },
  { id: 'song-hong-tim', label: 'Sóng hồng tím', url: '/backgrounds/song-hong-tim.webp', thumb: '/backgrounds/song-hong-tim-thumb.webp', dark: true },
  { id: 'xanh-duong-chuyen-sac', label: 'Xanh chuyển sắc', url: '/backgrounds/xanh-duong-chuyen-sac.webp', thumb: '/backgrounds/xanh-duong-chuyen-sac-thumb.webp' },
  // Bộ ảnh Unsplash kiểu macOS, cùng bộ với KSVH
  { id: 'us-sequoia', label: 'Lụa tím cam', url: '/backgrounds/us-sequoia.jpg', thumb: '/backgrounds/us-sequoia-thumb.jpg' },
  { id: 'us-silk', label: 'Lụa lam ngọc', url: '/backgrounds/us-silk.jpg', thumb: '/backgrounds/us-silk-thumb.jpg' },
  { id: 'us-obsidian', label: 'Sóng đen', url: '/backgrounds/us-obsidian.jpg', thumb: '/backgrounds/us-obsidian-thumb.jpg' },
  { id: 'us-yosemite', label: 'Yosemite', url: '/backgrounds/us-yosemite.jpg', thumb: '/backgrounds/us-yosemite-thumb.jpg' },
  { id: 'us-bigsur', label: 'Big Sur', url: '/backgrounds/us-bigsur.jpg', thumb: '/backgrounds/us-bigsur-thumb.jpg' },
  { id: 'us-moraine', label: 'Hồ Moraine', url: '/backgrounds/us-moraine.jpg', thumb: '/backgrounds/us-moraine-thumb.jpg' },
  { id: 'us-peak', label: 'Núi chiều tà', url: '/backgrounds/us-peak.jpg', thumb: '/backgrounds/us-peak-thumb.jpg' },
  { id: 'us-aurora', label: 'Cực quang tím', url: '/backgrounds/us-aurora.jpg', thumb: '/backgrounds/us-aurora-thumb.jpg' },
  { id: 'us-milkyway', label: 'Dải ngân hà', url: '/backgrounds/us-milkyway.jpg', thumb: '/backgrounds/us-milkyway-thumb.jpg' },
  { id: 'us-swell', label: 'Sóng biển', url: '/backgrounds/us-swell.jpg', thumb: '/backgrounds/us-swell-thumb.jpg' },
  { id: 'ocean', label: 'Bờ biển', url: '/backgrounds/ocean.jpg', thumb: '/backgrounds/ocean-thumb.jpg' },
  { id: 'mountain', label: 'Núi rừng', url: '/backgrounds/mountain.jpg', thumb: '/backgrounds/mountain-thumb.jpg' },
  { id: 'sky', label: 'Biển mây', url: '/backgrounds/sky.jpg', thumb: '/backgrounds/sky-thumb.jpg' },
  { id: 'aurora', label: 'Cực quang', url: '/backgrounds/aurora.jpg', thumb: '/backgrounds/aurora-thumb.jpg' },
  { id: 'forest', label: 'Rừng thông', url: '/backgrounds/forest.jpg', thumb: '/backgrounds/forest-thumb.jpg' },
  { id: 'city', label: 'Thành phố', url: '/backgrounds/city.jpg', thumb: '/backgrounds/city-thumb.jpg' },
  // Nền gradient mềm kiểu macOS (vẽ bằng CSS, nhẹ, không phụ thuộc mạng)
  { id: 'dusk-violet', label: 'Tím hoàng hôn', css: 'radial-gradient(110% 80% at 85% 8%, #ff7f9a 0%, transparent 55%), radial-gradient(100% 90% at 8% 92%, #6f3cf2 0%, transparent 60%), linear-gradient(160deg, #150f45 0%, #4a2a96 55%, #c44f86 100%)' },
  { id: 'wave-magenta', label: 'Sóng tím hồng', css: 'radial-gradient(90% 70% at 18% 20%, #7e63ff 0%, transparent 60%), radial-gradient(100% 80% at 92% 82%, #ff4fa8 0%, transparent 60%), linear-gradient(135deg, #140f4d 0%, #3b1d92 100%)' },
  { id: 'ember', label: 'Cam rực', css: 'radial-gradient(90% 70% at 72% 18%, #ffd36a 0%, transparent 58%), radial-gradient(100% 80% at 14% 88%, #ff5c3a 0%, transparent 62%), linear-gradient(150deg, #2e155e 0%, #8a2f6b 50%, #ff8a3d 100%)' },
  { id: 'meadow', label: 'Xanh đồi', css: 'radial-gradient(100% 70% at 82% 92%, #d8ec6e 0%, transparent 58%), radial-gradient(90% 80% at 14% 70%, #2fb98a 0%, transparent 62%), linear-gradient(170deg, #082e44 0%, #1f7a72 55%, #7cc98a 100%)' },
  { id: 'twilight', label: 'Chạng vạng', css: 'radial-gradient(90% 60% at 50% 108%, #ff9a5c 0%, transparent 60%), radial-gradient(80% 70% at 85% 10%, #3f7bd9 0%, transparent 60%), linear-gradient(180deg, #0a1636 0%, #1d3a6e 55%, #5a5b9c 100%)' },
  { id: 'lake', label: 'Hồ xanh', css: 'radial-gradient(90% 70% at 78% 12%, #8fdcff 0%, transparent 58%), radial-gradient(100% 80% at 10% 90%, #1f6fe0 0%, transparent 62%), linear-gradient(160deg, #04183c 0%, #0f4fa8 100%)' },
  { id: 'blush', label: 'Hồng đào', css: 'radial-gradient(90% 70% at 20% 15%, #ffc2d6 0%, transparent 58%), radial-gradient(100% 80% at 88% 85%, #ffa27a 0%, transparent 62%), linear-gradient(150deg, #5a2a6e 0%, #b8527f 55%, #f09a82 100%)' },
  { id: 'graphite', label: 'Than chì', css: 'radial-gradient(90% 70% at 80% 10%, #4a5568 0%, transparent 60%), radial-gradient(100% 80% at 10% 95%, #2b3345 0%, transparent 62%), linear-gradient(170deg, #0b0d12 0%, #1b202b 100%)' },
];

export const CUSTOM_BACKGROUND_ID = 'custom';

interface BackgroundState {
  backgroundId: string;
  customImage: string | null;
  setBackground: (id: string) => void;
  setCustomImage: (dataUrl: string) => void;
}

export const useBackgroundStore = create<BackgroundState>()(
  persist(
    (set) => ({
      backgroundId: 'default',
      customImage: null,
      setBackground: (backgroundId) => set({ backgroundId }),
      setCustomImage: (customImage) => set({ customImage, backgroundId: CUSTOM_BACKGROUND_ID }),
    }),
    {
      name: 'app-background',
      version: 1,
      // Bản cũ lấy ảnh núi làm mặc định: chuyển sang nền mới, lựa chọn khác giữ nguyên
      migrate: (saved) => {
        const st = saved as BackgroundState;
        return st?.backgroundId === 'mountain' ? { ...st, backgroundId: 'default' } : st;
      },
    }
  )
);

export function resolveBackgroundImage(backgroundId: string, customImage: string | null): string {
  if (backgroundId === CUSTOM_BACKGROUND_ID && customImage) return `url("${customImage}")`;
  const preset = BACKGROUNDS.find((b) => b.id === backgroundId) ?? BACKGROUNDS[0];
  return preset.css ?? `url("${preset.url}")`;
}

export function isDarkBackground(backgroundId: string): boolean {
  if (backgroundId === CUSTOM_BACKGROUND_ID) return false;
  return Boolean((BACKGROUNDS.find((b) => b.id === backgroundId) ?? BACKGROUNDS[0]).dark);
}

/** Thu nhỏ ảnh người dùng chọn về tối đa 1920px để vừa localStorage. */
export function fileToBackgroundDataUrl(file: File, maxSize = 1920): Promise<string> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(objectUrl);
      resolve(canvas.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Không đọc được ảnh'));
    };
    img.src = objectUrl;
  });
}
