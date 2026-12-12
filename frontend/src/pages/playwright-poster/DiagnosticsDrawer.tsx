import { memo, useState } from 'react';
import type React from 'react';
import { Button, Badge, Alert, Drawer, Spin, App } from 'antd';
import { CloseCircleOutlined, CopyOutlined, ReloadOutlined, BugOutlined, CodeOutlined, KeyOutlined, UserAddOutlined, ThunderboltOutlined } from '@ant-design/icons';
import type { RefetchOptions, QueryObserverResult } from '@tanstack/react-query';
import type { NavigateFunction } from 'react-router-dom';
import type { DiagnosticEvidence, DiagnosticLogPayload, SocialAccount, PostQueue } from './types';
import api from '../../config/axios';

interface DiagnosticsDrawerProps {
  navigate: NavigateFunction;
  diagnosingPost: PostQueue;
  setDiagnosingPost: React.Dispatch<React.SetStateAction<PostQueue>>;
  setQuickCookieModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setQuickCookieTargetId: React.Dispatch<React.SetStateAction<number>>;
  socialAccounts: SocialAccount[];
  diagnosticLog: DiagnosticLogPayload;
  diagnosticLoading: boolean;
  diagnosticLoadError: Error;
  refetchDiagnostic: (options?: RefetchOptions) => Promise<QueryObserverResult<NoInfer<DiagnosticLogPayload>, Error>>;
  diagnosticEvidence: DiagnosticEvidence;
  copyDiagnostic: (errorOnly?: boolean) => Promise<void>;
}

// Chẩn đoán lỗi bài đăng — tách từ PlaywrightPoster, state vẫn nằm ở trang cha
function DiagnosticsDrawer({
  navigate,
  diagnosingPost,
  setDiagnosingPost,
  setQuickCookieModalOpen,
  setQuickCookieTargetId,
  socialAccounts,
  diagnosticLog,
  diagnosticLoading,
  diagnosticLoadError,
  refetchDiagnostic,
  diagnosticEvidence,
  copyDiagnostic,
}: DiagnosticsDrawerProps) {
  const { message } = App.useApp();
  const [isRetrying, setIsRetrying] = useState(false);

  const handleRetryPost = async () => {
    if (!diagnosingPost) return;
    try {
      setIsRetrying(true);
      const res = await api.post(`/posts/${diagnosingPost.id}/publish`);
      if (res.data?.success) {
        message.success(`Đã kích hoạt đăng lại bài #${diagnosingPost.id} thành công!`);
        setDiagnosingPost(null);
      } else {
        message.warning(res.data?.message || 'Chưa đăng lại được, vui lòng kiểm tra lại log.');
      }
    } catch (err: any) {
      message.error(err?.response?.data?.message || err?.message || 'Lỗi khi yêu cầu đăng lại');
    } finally {
      setIsRetrying(false);
    }
  };

  const isGroupMembershipIssue = Boolean(
    diagnosingPost && (
      diagnosingPost.errorMessage?.toLowerCase().includes('chưa gia nhập') ||
      diagnosingPost.errorMessage?.toLowerCase().includes('phê duyệt') ||
      diagnosingPost.errorMessage?.toLowerCase().includes('ô đăng bài trong group') ||
      diagnosingPost.errorMessage?.toLowerCase().includes('trong nhóm') ||
      diagnosingPost.errorMessage?.toLowerCase().includes('pending approval') ||
      diagnosingPost.errorMessage?.toLowerCase().includes('kicked')
    )
  );
  return (
    <Drawer
      open={!!diagnosingPost}
      onClose={() => setDiagnosingPost(null)}
      size={760}
      className="diagnostic-drawer"
      title={
        <div className="flex items-center gap-3">
          <span className="diagnostic-title-icon"><BugOutlined /></span>
          <div>
            <div className="text-sm font-extrabold">Kiểm tra log bài #{diagnosingPost?.id}</div>
            <div className="text-xs text-slate-300 font-normal mt-0.5">Đối chiếu lỗi đã lưu với nhật ký Worker</div>
          </div>
        </div>
      }
      extra={<Button size="small" icon={<ReloadOutlined spin={diagnosticLoading} />} onClick={() => refetchDiagnostic()}>Làm mới</Button>}
    >
      {diagnosingPost && (
        <div className="diagnostic-content">
          <div className="diagnostic-summary-grid">
            <div><span>Bài đăng</span><b>#{diagnosingPost.id}</b></div>
            <div><span>Trạng thái</span><b className={`status-${diagnosingPost.status.toLowerCase()}`}>{diagnosingPost.status}</b></div>
            <div><span>Worker log</span><b>{diagnosticLog?.returned || 0} dòng đã quét</b></div>
          </div>

          <section className="diagnostic-section">
            <div className="diagnostic-section-title"><CloseCircleOutlined /> Lỗi hệ thống ghi nhận</div>
            {diagnosingPost.errorMessage ? (
              <div className="diagnostic-error-box"><code>{diagnosingPost.errorMessage}</code></div>
            ) : (
              <Alert type="info" showIcon message="Chưa có thông báo lỗi được lưu cho bài này" description="Nếu bài đang xử lý, hãy làm mới sau vài giây để xem dấu vết mới nhất." />
            )}
          </section>

          <section className="diagnostic-section">
            <div className="diagnostic-section-heading">
              <div>
                <div className="diagnostic-section-title"><CodeOutlined /> Dấu vết trong Worker log</div>
                <div className="diagnostic-match-note">
                  {diagnosticEvidence.exactMatch
                    ? `Đã tìm thấy ${diagnosticEvidence.matchCount} vị trí khớp với bài này.`
                    : diagnosticEvidence.lines.length
                      ? 'Không có dòng log nào khớp bài này. Dưới đây là các lỗi đăng bài gần nhất của Worker (đã bỏ log quét/săn bài) để tham khảo.'
                      : 'Không có dòng log nào khớp bài này. Hãy dựa vào lỗi hệ thống ghi nhận ở trên.'}
                </div>
              </div>
              <Badge
                status={diagnosticEvidence.exactMatch ? 'success' : diagnosticEvidence.lines.length ? 'warning' : 'default'}
                text={diagnosticEvidence.exactMatch ? 'Khớp chính xác' : diagnosticEvidence.lines.length ? 'Dữ liệu tham khảo' : 'Không có dấu vết'}
              />
            </div>

            <div className="diagnostic-terminal">
              {diagnosticLoading ? (
                <div className="diagnostic-empty"><Spin /><span>Đang quét 5.000 dòng log...</span></div>
              ) : diagnosticLoadError ? (
                <div className="diagnostic-empty"><Alert type="error" showIcon message="Không đọc được Worker log" /></div>
              ) : diagnosticEvidence.lines.length ? (
                diagnosticEvidence.lines.map((line, index) => <code key={`${index}-${line}`}>{line || ' '}</code>)
              ) : (
                <div className="diagnostic-empty">Không có dấu vết đăng bài nào trong {diagnosticLog?.returned || 0} dòng log gần nhất.</div>
              )}
            </div>
          </section>

          <div className="diagnostic-actions flex-wrap">
            <Button icon={<CopyOutlined />} onClick={() => copyDiagnostic(true)}>Sao chép lỗi</Button>
            <Button type="primary" icon={<CopyOutlined />} onClick={() => copyDiagnostic(false)}>Sao chép gói chẩn đoán</Button>

            {diagnosingPost && (diagnosingPost.errorMessage?.toLowerCase().includes('cookie') || diagnosingPost.errorMessage?.toLowerCase().includes('hết hạn') || diagnosingPost.errorMessage?.toLowerCase().includes('không hợp lệ')) && (
              <Button
                type="primary"
                danger
                icon={<KeyOutlined />}
                onClick={() => {
                  const pageId = diagnosingPost.targetFanpageId?.split(':')[0];
                  const matchedAcc = socialAccounts?.find((a) => a.platformAccountId === pageId);
                  setQuickCookieTargetId(matchedAcc?.id);
                  setQuickCookieModalOpen(true);
                }}
                className="font-bold shadow"
              >
                🔑 Cập nhật Cookie ngay
              </Button>
            )}

            {isGroupMembershipIssue && (
              <Button
                type="primary"
                icon={<UserAddOutlined />}
                onClick={() => navigate('/dashboard/connections?tab=groups')}
                className="!bg-emerald-600 hover:!bg-emerald-500 font-bold shadow"
              >
                👥 Mở Quản lý Nhóm để Xin vào nhóm
              </Button>
            )}

            <Button
              type="primary"
              icon={<ThunderboltOutlined />}
              loading={isRetrying}
              onClick={handleRetryPost}
              className="!bg-gradient-to-r !from-sky-500 !to-indigo-600 font-bold shadow"
            >
              🚀 Thử đăng lại ngay
            </Button>

            <Button
              icon={<CodeOutlined />}
              onClick={() => navigate(`/dashboard/logs?source=worker&lines=5000&query=${encodeURIComponent(diagnosticEvidence.searchToken)}`)}
            >
              Mở Logs đầy đủ
            </Button>
          </div>
        </div>
      )}
    </Drawer>
  );
}

// Đang đóng thì bỏ qua các lần render lại theo trang cha (gõ phím, poll...); đang mở thì render như cũ
export default memo(DiagnosticsDrawer, (prev, next) => !prev.diagnosingPost && !next.diagnosingPost);
