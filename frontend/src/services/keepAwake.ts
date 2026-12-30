import api from '../config/axios';
import { isTauri } from './license.service';

/**
 * Bản Desktop: giữ máy không ngủ khi đang bật "Quét page/group mục tiêu" (máy ngủ thì lượt quét đêm bị dồn,
 * bài lên lịch bị trễ). Màn hình vẫn tắt bình thường. Bản web: không làm gì.
 */
export async function setKeepAwake(on: boolean): Promise<void> {
  if (!isTauri()) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('set_keep_awake', { on });
  } catch {
    // bản app cũ chưa có lệnh này — bỏ qua
  }
}

/** Gọi khi mở app: đọc cài đặt quét mục tiêu ở backend rồi bật/tắt giữ máy theo đó. */
export async function syncKeepAwakeFromSettings(): Promise<void> {
  if (!isTauri()) return;
  try {
    const res = await api.get('/viral-sources/auto-scan');
    await setKeepAwake(res.data?.machineEnabled !== false && Number(res.data?.targetMinutes) > 0);
  } catch {
    // backend chưa sẵn sàng — lần mở trang Hộp bài sẽ đồng bộ lại
  }
}
