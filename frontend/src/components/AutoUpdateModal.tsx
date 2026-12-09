import React, { useEffect, useState } from 'react';
import { Modal, Button } from 'antd';

export const AutoUpdateModal: React.FC = () => {
  const [updateAvailable, setUpdateAvailable] = useState<boolean>(false);
  const [version, setVersion] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [isDownloading, setIsDownloading] = useState<boolean>(false);
  const [downloadProgress, setDownloadProgress] = useState<number>(0);
  const [totalBytes, setTotalBytes] = useState<number>(0);
  const [downloadedBytes, setDownloadedBytes] = useState<number>(0);
  const [isReadyToRestart, setIsReadyToRestart] = useState<boolean>(false);
  const [updateHandle, setUpdateHandle] = useState<any>(null);
  const [error, setError] = useState<string>('');

  useEffect(() => {
    // Only check if running inside Tauri Desktop
    const isTauri = typeof window !== 'undefined' && ('__TAURI_INTERNALS__' in window || '__TAURI__' in window);
    if (!isTauri) return;

    let isMounted = true;

    async function checkForUpdates() {
      try {
        const { check } = await import('@tauri-apps/plugin-updater');
        const update = await check();

        if (update && update.available && isMounted) {
          setUpdateAvailable(true);
          setVersion(update.version);
          const body = (update.body || '').trim();
          // Ghi chú tự sinh từ CI (mã commit) không có ý nghĩa với khách
          setNotes(/commit/i.test(body) ? '' : body);
          setUpdateHandle(update);
        }
      } catch (err) {
        // Silently catch in dev or if offline/no release yet
        console.log('[Tauri AutoUpdate] Kiểm tra cập nhật:', err);
      }
    }

    // Check 3 seconds after app launch to not block initial render
    const timer = setTimeout(() => {
      checkForUpdates();
    }, 3000);

    return () => {
      isMounted = false;
      clearTimeout(timer);
    };
  }, []);

  const handleStartUpdate = async () => {
    if (!updateHandle) return;

    setIsDownloading(true);
    setError('');
    let downloaded = 0;
    let contentLength = 0;

    try {
      // Tải trước (app vẫn chạy bình thường), xong mới tắt backend + worker rồi cài:
      // Windows không ghi đè được file đang bị java/node/Chromium giữ → "update failed".
      await updateHandle.download((event: any) => {
        switch (event.event) {
          case 'Started':
            contentLength = event.data.contentLength || 0;
            setTotalBytes(contentLength);
            break;
          case 'Progress':
            downloaded += event.data.chunkLength;
            setDownloadedBytes(downloaded);
            if (contentLength > 0) {
              setDownloadProgress(Math.min(100, Math.round((downloaded / contentLength) * 100)));
            }
            break;
          case 'Finished':
            setDownloadProgress(100);
            setIsReadyToRestart(true);
            break;
        }
      });

      try {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('stop_services');
      } catch (e) {
        console.warn('Không tắt được backend/worker trước khi cài:', e);
      }
      await updateHandle.install();

      setIsReadyToRestart(true);
    } catch (error) {
      console.error('Lỗi tải bản cập nhật:', error);
      setIsDownloading(false);
      setDownloadProgress(0);
      setDownloadedBytes(0);
      setError(`${String((error as any)?.message || error || 'Không rõ lỗi')}. Nếu app không còn chạy được, hãy tắt hẳn rồi mở lại app.`);
    }
  };

  const handleRestartNow = async () => {
    try {
      const { relaunch } = await import('@tauri-apps/plugin-process');
      await relaunch();
    } catch (e) {
      console.error('Lỗi khởi động lại app:', e);
    }
  };

  if (!updateAvailable) return null;

  const mb = (n: number) => (n / (1024 * 1024)).toFixed(1);

  return (
    <Modal
      open={updateAvailable}
      closable={false}
      maskClosable={false}
      onCancel={() => setUpdateAvailable(false)}
      footer={null}
      width={400}
      centered
      className="apple-sheet-modal"
      rootClassName="apple-sheet-root"
    >
      <div className="as-card">
        <img className="as-icon" src="/logo.png" alt="" />
        <h2 className="as-title">{isReadyToRestart ? 'Đã sẵn sàng' : 'Có bản cập nhật'}</h2>
        <p className="as-sub">
          {isReadyToRestart ? `PhuSocial ${version} đã tải xong. Mở lại app để dùng bản mới.` : `PhuSocial ${version}`}
        </p>

        {!isDownloading && !isReadyToRestart && notes && <div className="as-notes">{notes}</div>}

        {error && !isDownloading && (
          <div className="as-error">
            Chưa cập nhật được: {error}
            <br />Bạn có thể tải bản mới tại trang tải PhuSocial rồi cài đè.
          </div>
        )}

        {isDownloading && !isReadyToRestart && (
          <div className="as-progress">
            <div className="as-bar"><span style={{ width: `${downloadProgress}%` }} /></div>
            <div className="as-progress-meta">
              <span>Đang tải…</span>
              <span>{totalBytes > 0 ? `${mb(downloadedBytes)} / ${mb(totalBytes)} MB` : `${downloadProgress}%`}</span>
            </div>
          </div>
        )}

        {!isDownloading && !isReadyToRestart && (
          <div className="as-actions">
            <Button className="as-btn as-btn-secondary" onClick={() => setUpdateAvailable(false)}>Để sau</Button>
            <Button type="primary" className="as-btn" onClick={handleStartUpdate}>{error ? 'Thử lại' : 'Cập nhật'}</Button>
          </div>
        )}

        {isReadyToRestart && (
          <Button type="primary" block className="as-btn" onClick={handleRestartNow}>Mở lại app</Button>
        )}
      </div>
    </Modal>
  );
};
