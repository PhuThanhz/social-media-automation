import { useEffect, useState } from 'react';
import { App, Button, Modal } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import api from '../../config/axios';
import { runtime } from '../../config/runtime';
import './ExtensionGuideModal.css';

interface Props {
  open: boolean;
  onClose: () => void;
  /** Tải lại danh sách nick sau khi extension đồng bộ */
  onRefresh: () => void;
}

interface Pairing {
  id: number;
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
}

const errorText = (e: unknown, fallback: string) =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message || fallback;

/** Tải extension, cài vào Chrome và (bản Desktop) ghép nối bằng mã. */
export default function ExtensionGuideModal({ open, onClose, onRefresh }: Props) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const desktop = Boolean(runtime.sessionToken);
  const [downloading, setDownloading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [code, setCode] = useState<{ value: string; until: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const { data: version } = useQuery({
    queryKey: ['extensionVersion'],
    enabled: open,
    queryFn: async () => ((await (await fetch('/phusocial-extension.json')).json()) as { version: string }).version,
  });

  const left = code ? Math.max(0, Math.ceil((code.until - now) / 1000)) : 0;
  const waiting = left > 0;

  const { data: pairings = [] } = useQuery({
    queryKey: ['extensionPairings'],
    enabled: open && desktop,
    refetchInterval: waiting ? 3000 : false,
    queryFn: async () => (await api.get<Pairing[]>('/desktop/extension/pairings')).data,
  });

  useEffect(() => {
    if (!open || !code) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open, code]);

  async function download() {
    setDownloading(true);
    try {
      const res = await fetch('/phusocial-extension.zip');
      const blob = await res.blob();
      // Server web trả index.html cho file không có → không để người dùng tải nhầm trang HTML
      if (!res.ok || blob.type.includes('html')) throw new Error('missing');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `PhuSocial-extension${version ? `-${version}` : ''}.zip`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      message.error('Bản này chưa kèm file extension.');
    } finally {
      setDownloading(false);
    }
  }

  async function createCode() {
    setCreating(true);
    try {
      const { data } = await api.post<{ code: string; expiresInSeconds: number }>('/desktop/extension/code');
      setNow(Date.now());
      setCode({ value: data.code, until: Date.now() + data.expiresInSeconds * 1000 });
    } catch (e) {
      message.error(errorText(e, 'Không tạo được mã ghép nối.'));
    } finally {
      setCreating(false);
    }
  }

  async function disconnect(id: number) {
    try {
      await api.delete(`/desktop/extension/pairings/${id}`);
      message.success('Đã ngắt kết nối.');
    } catch (e) {
      message.error(errorText(e, 'Không ngắt được kết nối.'));
    }
    queryClient.invalidateQueries({ queryKey: ['extensionPairings'] });
  }

  const close = () => { setCode(null); onClose(); };

  return (
    <Modal
      open={open}
      onCancel={close}
      width={620}
      centered
      className="dark-modal"
      title="Extension PhuSocial cho Chrome"
      footer={<>
        <Button onClick={close}>Đóng</Button>
        <Button type="primary" onClick={() => { onRefresh(); close(); }}>Kiểm tra nick mới</Button>
      </>}
    >
      <div className="ext-guide">
        <p>
          Lấy bài trên Facebook, Threads, TikTok… gửi vào Hộp bài, và đồng bộ nick đang đăng nhập ở Chrome vào app
          mà không cần gõ mật khẩu. Mỗi Chrome Profile cài một lần.
        </p>

        <section>
          <h4>1. Tải và cài</h4>
          <Button loading={downloading} onClick={download}>Tải extension{version ? ` (bản ${version})` : ''}</Button>
          <ol>
            <li>Giải nén vào một thư mục cố định. Xoá hay đổi chỗ thư mục thì extension ngừng chạy.</li>
            <li>Mở <code>chrome://extensions</code>, bật <b>Chế độ dành cho nhà phát triển</b>.</li>
            <li>Bấm <b>Tải tiện ích đã giải nén</b>, chọn thư mục <code>PhuSocial-extension</code>.</li>
          </ol>
          <p className="ext-guide-note">Khi có bản mới: tải lại, chép đè đúng thư mục cũ rồi bấm nút tải lại trên thẻ PhuSocial ở trang đó.</p>
        </section>

        {desktop && (
          <section>
            <h4>2. Ghép nối với app này</h4>
            {waiting ? (
              <div className="ext-guide-code">
                <strong>{code!.value.slice(0, 4)}-{code!.value.slice(4)}</strong>
                <span>Còn {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>
              </div>
            ) : (
              <Button loading={creating} onClick={createCode}>{code ? 'Mã đã hết hạn, tạo mã mới' : 'Tạo mã ghép nối'}</Button>
            )}
            <p>Bấm biểu tượng PhuSocial trên Chrome, vào <b>Tài khoản</b>, nhập mã rồi bấm <b>Kết nối</b>. Mã chỉ dùng được một lần.</p>
            {pairings.length > 0 && (
              <ul className="ext-guide-list">
                {pairings.map((p) => (
                  <li key={p.id}>
                    <span>{p.label}<small>Ghép {dayjs(p.createdAt).format('HH:mm DD/MM/YYYY')}</small></span>
                    <Button size="small" onClick={() => disconnect(p.id)}>Ngắt</Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section>
          <h4>{desktop ? 3 : 2}. Đồng bộ nick Facebook</h4>
          <p>Ở Chrome đang đăng nhập Facebook, mở extension, vào <b>Tài khoản</b> rồi bấm <b>Đồng bộ nick này vào PhuSocial</b>.</p>
          <p className="ext-guide-note">
            Extension gửi cookie Facebook và Threads của Chrome này vào app{desktop ? ' trên máy này' : ''} để app đăng bài bằng nick đó.
            Nick đã có trong app được tự cập nhật cookie; tắt được trong tab Tài khoản.
          </p>
        </section>
      </div>
    </Modal>
  );
}
