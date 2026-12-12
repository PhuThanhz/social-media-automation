import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface BackgroundPreset {
  id: string;
  label: string;
  url?: string;
  thumb?: string;
  /** Nền vẽ bằng CSS (gradient), không cần tải ảnh. */
  css?: string;
}

// Ảnh nền tải từ Unsplash (Unsplash License), lưu ở public/backgrounds.
export const BACKGROUNDS: BackgroundPreset[] = [
  { id: 'default', label: 'Mặc định' },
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

// Sleek obsidian dark gradient for pro dashboard
const DEFAULT_BACKGROUND =
  'radial-gradient(circle at 50% 0%, rgba(30, 58, 110, 0.25) 0%, transparent 60%), linear-gradient(180deg, #07090e 0%, #0a0e17 100%)';

interface BackgroundState {
  backgroundId: string;
  customImage: string | null;
  setBackground: (id: string) => void;
  setCustomImage: (dataUrl: string) => void;
}

export const useBackgroundStore = create<BackgroundState>()(
  persist(
    (set) => ({
      backgroundId: 'mountain',
      customImage: null,
      setBackground: (backgroundId) => set({ backgroundId }),
      setCustomImage: (customImage) => set({ customImage, backgroundId: CUSTOM_BACKGROUND_ID }),
    }),
    { name: 'app-background' }
  )
);

export function resolveBackgroundImage(backgroundId: string, customImage: string | null): string {
  if (backgroundId === CUSTOM_BACKGROUND_ID && customImage) return `url("${customImage}")`;
  const preset = BACKGROUNDS.find((b) => b.id === backgroundId);
  if (preset?.css) return preset.css;
  return preset?.url ? `url("${preset.url}")` : DEFAULT_BACKGROUND;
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
