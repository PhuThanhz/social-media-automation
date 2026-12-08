import React, { useState, useEffect } from 'react';
import { Modal, Input, Button, message } from 'antd';
import { CloseCircleFilled } from '@ant-design/icons';
import { licenseService, isTauri, LicenseInfo } from '../services/license.service';

interface LicenseGuardModalProps {
  onAuthorized?: (info: LicenseInfo) => void;
}

export const LicenseGuardModal: React.FC<LicenseGuardModalProps> = (props) => {
  // Bản web (trình duyệt) không khóa bản quyền; chỉ bản Desktop giao cho khách
  if (!isTauri()) return null;
  return <DesktopLicenseGuard {...props} />;
};

const DesktopLicenseGuard: React.FC<LicenseGuardModalProps> = ({ onAuthorized }) => {
  const [hwid, setHwid] = useState<string>('Đang đọc mã máy...');
  const [keyInput, setKeyInput] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [revokedReason, setRevokedReason] = useState<string | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  // Chỉ mở khi đã biết bản quyền chưa hợp lệ (tránh chớp hộp thoại mỗi lần mở app)
  const [isOpen, setIsOpen] = useState<boolean>(false);

  useEffect(() => {
    let unlisten: (() => void) | undefined;

    (async () => {
      setHwid(await licenseService.getHWID());

      // Token còn hạn trong máy → mở app ngay, rồi xác nhận lại với server
      const local = await licenseService.status();
      if (local.valid && local.info) {
        onAuthorized?.(local.info);
      } else {
        setIsOpen(true);
      }
      const fresh = await licenseService.refresh();
      if (fresh.revoked) {
        setIsOpen(true);
        setRevokedReason(fresh.reason || 'Bản quyền đã bị khóa hoặc thu hồi từ xa!');
      } else if (fresh.valid && fresh.info) {
        setIsOpen(false);
        onAuthorized?.(fresh.info);
      }

      // Rust kiểm tra định kỳ mỗi 30s; chỉ khi Admin chủ động bấm Khóa (revoked = true) mới đóng app
      unlisten = await licenseService.onInvalid((state) => {
        if (state.revoked) {
          setRevokedReason(`${state.reason || 'Bản quyền đã bị khóa hoặc thu hồi từ xa!'}`);
          setIsOpen(true);
        }
      });
    })();

    return () => {
      unlisten?.();
    };
  }, []);

  // Đếm ngược 5 giây rồi tắt hẳn ứng dụng khi bị khóa bản quyền
  useEffect(() => {
    if (revokedReason) {
      setCountdown(5);
      const timer = setInterval(() => {
        setCountdown((prev) => {
          if (prev === null || prev <= 1) {
            clearInterval(timer);
            licenseService.kill();
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
      return () => clearInterval(timer);
    }
  }, [revokedReason]);

  const handleActivate = async () => {
    if (!keyInput.trim()) {
      return message.warning('Vui lòng nhập License Key!');
    }
    setLoading(true);
    try {
      const res = await licenseService.activate(keyInput);
      if (res.success && res.state?.info) {
        setRevokedReason(null);
        setIsOpen(false);
        message.success('Kích hoạt bản quyền thành công! Chúc bạn sử dụng hiệu quả.');
        onAuthorized?.(res.state.info);
      } else {
        message.error(res.message || 'Mã bản quyền không hợp lệ hoặc đã bị khóa!');
      }
    } finally {
      setLoading(false);
    }
  };

  const copyHWID = () => {
    navigator.clipboard.writeText(hwid);
    message.success('Đã sao chép mã máy HWID vào bộ nhớ tạm!');
  };

  return (
    <Modal
      open={isOpen}
      closable={false}
      maskClosable={false}
      footer={null}
      centered
      width={420}
      className="license-guard-modal"
      rootClassName="license-guard-root"
    >
      <div className="lg-card">
        <img className="lg-icon" src="/logo.png" alt="" />
        <h2 className="lg-title">Kích hoạt PhuSocial</h2>
        <p className="lg-sub">Nhập mã bản quyền để bắt đầu.</p>

        {revokedReason && (
          <div className="lg-revoked">
            <CloseCircleFilled className="lg-revoked-icon" />
            <div>
              <div className="lg-revoked-title">
                Bản quyền không còn hiệu lực
                {countdown !== null && <span> · đóng sau {countdown}s</span>}
              </div>
              <div className="lg-revoked-text">{revokedReason}</div>
            </div>
          </div>
        )}

        <Input
          className="lg-input"
          placeholder="ZTR-XXXX-XXXX-XXXX"
          value={keyInput}
          onChange={(e) => setKeyInput(e.target.value)}
          onPressEnter={handleActivate}
          autoFocus
          spellCheck={false}
          autoComplete="off"
        />

        <Button type="primary" block loading={loading} onClick={handleActivate} className="lg-btn">
          Kích hoạt
        </Button>

        <div className="lg-hwid">
          <span>Mã máy</span>
          <code>{hwid}</code>
          <button type="button" onClick={copyHWID}>Sao chép</button>
        </div>

        <p className="lg-foot">Cần mã bản quyền? Liên hệ Admin Thạnh Phú.</p>
      </div>
    </Modal>
  );
};
