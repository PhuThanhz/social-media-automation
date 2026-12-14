import { useEffect, useState } from 'react';
import { Button, Modal, Spin, message } from 'antd';
import api from '../../config/axios';

/**
 * "Kiểm tra hệ thống": khách tự bấm khi thấy app lạ, rồi "Sao chép báo cáo" gửi cho bên hỗ trợ.
 * Cùng nội dung app tự gửi về máy chủ bản quyền 10 phút/lần (đã che cookie/token).
 */
type Health = {
  appVersion?: string;
  os?: string;
  workerOk?: boolean;
  posts24h?: Record<string, number>;
  topErrors?: { message: string; count: number }[];
  expiredAccounts?: number;
  pendingDue?: number;
  logErrors?: Record<string, string[]>;
};

type Row = { label: string; ok: boolean; detail: string };

function rows(h: Health | null, backendError: string | null): Row[] {
  if (!h) return [{ label: 'Máy chủ trong app', ok: false, detail: backendError || 'Không phản hồi — mở lại app' }];
  const failed = h.posts24h?.FAILED ?? 0;
  const published = h.posts24h?.PUBLISHED ?? 0;
  const rate = failed + published ? Math.round((failed * 100) / (failed + published)) : 0;
  return [
    { label: 'Máy chủ trong app', ok: true, detail: 'Đang chạy' },
    { label: 'Bộ đăng bài (trình duyệt)', ok: h.workerOk !== false, detail: h.workerOk === false ? 'Không phản hồi — bấm "Thử lại" ở màn khởi động hoặc mở lại app' : 'Đang chạy' },
    { label: 'Kết nối Facebook', ok: !h.expiredAccounts, detail: h.expiredAccounts ? `${h.expiredAccounts} kết nối hết hạn — cập nhật cookie/token ở Quản lý kết nối` : 'Không có kết nối hết hạn' },
    { label: 'Bài đăng 24 giờ', ok: rate < 30, detail: `${published} thành công, ${failed} lỗi${failed ? ` (${rate}%)` : ''}` },
    { label: 'Bài bị trễ', ok: !h.pendingDue, detail: h.pendingDue ? `${h.pendingDue} bài quá giờ hơn 30 phút chưa đăng` : 'Không có' },
  ];
}

export default function SystemCheckModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [loading, setLoading] = useState(false);
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setLoading(true);
    setError(null);
    try {
      const { data } = await api.get<Health>('/api/system/check', { timeout: 20000 });
      setHealth(data);
    } catch (e) {
      setHealth(null);
      const status = (e as { response?: { status?: number } })?.response?.status;
      setError(status === 404 ? 'Máy chủ trong app chưa có chức năng này — cập nhật app lên bản mới'
        : status ? `Máy chủ trong app báo lỗi ${status}` : 'Không phản hồi — mở lại app');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) run();
  }, [open]);

  const copy = async () => {
    const text = JSON.stringify({ checkedAt: new Date().toISOString(), ...(health ?? { error }) }, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      message.success('Đã sao chép báo cáo — dán gửi cho bên hỗ trợ');
    } catch {
      message.error('Không sao chép được');
    }
  };

  const list = rows(health, error);
  const top = health?.topErrors ?? [];

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title="Kiểm tra hệ thống"
      footer={[
        <Button key="copy" onClick={copy} disabled={loading}>Sao chép báo cáo</Button>,
        <Button key="again" type="primary" onClick={run} loading={loading}>Kiểm tra lại</Button>,
      ]}
      width={560}
    >
      <Spin spinning={loading}>
        <div className="syscheck">
          {health && (
            <div className="syscheck-meta">v{health.appVersion || '?'} · {health.os || ''}</div>
          )}
          {list.map((r) => (
            <div key={r.label} className="syscheck-row">
              <span className={`syscheck-dot ${r.ok ? 'is-ok' : 'is-bad'}`} />
              <span className="syscheck-label">{r.label}</span>
              <span className="syscheck-detail">{r.detail}</span>
            </div>
          ))}
          {top.length > 0 && (
            <>
              <div className="syscheck-sub">Lỗi hay gặp 24 giờ qua</div>
              {top.slice(0, 5).map((e) => (
                <div key={e.message} className="syscheck-err">
                  <span>{e.message}</span>
                  <span className="syscheck-count">×{e.count}</span>
                </div>
              ))}
            </>
          )}
        </div>
      </Spin>
    </Modal>
  );
}
