import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, App, Button, Card, Checkbox, Empty, Input, Modal, Segmented, Spin, Tag, Flex } from 'antd';
import { CheckCircleOutlined, LinkOutlined, LoadingOutlined, LoginOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import api from '../../config/axios';
import type { FacebookPageAccess, FacebookPageScanResult, SocialAccount } from '../../pages/Connections';

interface Props {
  open: boolean;
  onClose: () => void;
  /** Có thì là đăng nhập lại đúng nick (c_user) của kết nối này. */
  reloginAccount?: SocialAccount | null;
  /** Có thì bỏ qua bước đăng nhập, quét ngay danh sách Page mà Via này đang quản trị. */
  scanOnlyAccount?: SocialAccount | null;
  /** Toàn bộ kết nối hiện có — để đánh dấu Page đã kết nối. */
  accounts: SocialAccount[];
  /** audit = dùng cookie hiện tại để quét thẳng, không bắt đăng nhập lại. */
  mode?: 'login' | 'audit';
  /** Mở hướng dẫn cài extension ToolZutter (cho cách lấy từ trình duyệt có sẵn via). */
  onOpenExtensionGuide?: () => void;
}

type LoginState = {
  id: string;
  status: string;
  message?: string;
  account?: SocialAccount;
  created?: boolean;
  updatedCount?: number;
};

const INVALID_PAGE_NAMES = /^(?:thông báo|tin nhắn|bảng feed|trang chủ|home|notifications|inbox|messages|bảng tin|reels|stories|quản lý trang|xem tất cả|cài đặt|chọn trang|menu|promote|quảng cáo|tạo quảng cáo|meta business suite|business suite)$/i;

const errMsg = (err: any, fallback: string) =>
  err?.response?.data?.message || err?.response?.data?.detail || err?.message || fallback;

const validPagesForVia = (rawPages: FacebookPageAccess[], via: SocialAccount) => rawPages.filter((p) => {
  const id = (p.pageId || '').trim();
  if (!/^\d+$/.test(id) || id === via.platformAccountId) return false;
  if (INVALID_PAGE_NAMES.test((p.pageName || '').trim())) return false;
  if (p.pageUrl && (p.pageUrl.includes('/latest/inbox') || p.pageUrl.includes('/reel/') || p.pageUrl.includes('/ad_center/'))) return false;
  return p.verificationStatus !== 'NO_ACCESS'
    && p.verificationStatus !== 'SESSION_INVALID'
    && p.verificationStatus !== 'NOT_SEEN';
});

const isViaCandidate = (a: SocialAccount) => a.platform !== 'FACEBOOK_GROUP' && !!a.accessToken && /c_user=/.test(a.accessToken);

const FacebookBrowserLoginModal = ({ open, onClose, reloginAccount, scanOnlyAccount, accounts, mode = 'login', onOpenExtensionGuide }: Props) => {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const pollRef = useRef<number | null>(null);
  const [login, setLogin] = useState<LoginState | null>(null);
  const [starting, setStarting] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [pages, setPages] = useState<FacebookPageAccess[] | null>(null);
  const [scanResult, setScanResult] = useState<FacebookPageScanResult | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState('');
  const [lastScanMode, setLastScanMode] = useState<'fast' | 'deep'>('fast');
  const auditStartedRef = useRef<number | null>(null);
  const [method, setMethod] = useState<'browser' | 'window'>('browser');
  const extPollRef = useRef<number | null>(null);
  const extTokenRef = useRef(0);
  const [extWaiting, setExtWaiting] = useState(false);

  const connectedPageIds = useMemo(
    () => new Set(accounts.filter((a) => a.platform === 'FACEBOOK_PAGE').map((a) => String(a.platformAccountId))),
    [accounts],
  );

  const newPageIds = useMemo(
    () => (pages || []).filter((p) => !connectedPageIds.has(p.pageId)).map((p) => p.pageId),
    [pages, connectedPageIds],
  );

  const visiblePages = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return pages || [];
    return (pages || []).filter((p) =>
      (p.pageName || '').toLowerCase().includes(query) || p.pageId.toLowerCase().includes(query),
    );
  }, [pages, search]);

  const stopPolling = () => {
    if (pollRef.current) window.clearInterval(pollRef.current);
    pollRef.current = null;
    if (extPollRef.current) window.clearInterval(extPollRef.current);
    extPollRef.current = null;
    extTokenRef.current += 1;
    setExtWaiting(false);
  };

  useEffect(() => () => stopPolling(), []);

  const reset = () => {
    stopPolling();
    setLogin(null);
    setPages(null);
    setScanResult(null);
    setSelected([]);
    setSearch('');
    setLastScanMode('fast');
    setMethod('browser');
    setScanError(null);
    setScanning(false);
    auditStartedRef.current = null;
  };

  const close = () => {
    if (login?.status === 'WAITING') api.post(`/connections/fb-login/${login.id}/cancel`).catch(() => {});
    reset();
    onClose();
  };

  const scanPages = async (via: SocialAccount, verifyEachPage = false) => {
    setScanning(true);
    setScanError(null);
    setLastScanMode(verifyEachPage ? 'deep' : 'fast');
    try {
      const res = await api.post(`/connections/${via.id}/scan-managed-pages`, { verifyEachPage }, { timeout: 600000 });
      const result = res.data as FacebookPageScanResult;
      const list = validPagesForVia(result.pages || [], via);
      setScanResult(result);
      setPages(list);
      setSelected(list.filter((p) => !connectedPageIds.has(p.pageId)).map((p) => p.pageId));
      queryClient.invalidateQueries({ queryKey: ['managedFacebookPages'] });
    } catch (err) {
      setScanError(errMsg(err, 'Không quét được danh sách Page của nick này.'));
    } finally {
      setScanning(false);
    }
  };

  const loadCachedPages = async (via: SocialAccount) => {
    try {
      const { data } = await api.get(`/connections/${via.id}/managed-pages`);
      const list = validPagesForVia(Array.isArray(data) ? data : [], via);
      if (list.length > 0) {
        setPages(list);
        setSelected(list.filter((p) => !connectedPageIds.has(p.pageId)).map((p) => p.pageId));
      }
    } catch {
      // Không có cache vẫn tiếp tục quét trực tiếp.
    }
  };

  useEffect(() => {
    if (!open) {
      auditStartedRef.current = null;
      return;
    }
    const targetVia = scanOnlyAccount || (mode === 'audit' ? reloginAccount : null);
    if (!targetVia || auditStartedRef.current === targetVia.id) return;

    auditStartedRef.current = targetVia.id;
    setLogin({
      id: `audit-${targetVia.id}`,
      status: 'SUCCESS',
      message: 'Đang dùng cookie hiện tại để kiểm kê Page',
      account: targetVia,
    });
    void loadCachedPages(targetVia).finally(() => scanPages(targetVia, false));
  }, [open, mode, reloginAccount?.id, scanOnlyAccount?.id]);

  // Cách 1: chờ extension ToolZutter ở trình duyệt đang có via gửi cookie về.
  // Chụp cookie hiện có của mọi kết nối; nick nào mới xuất hiện hoặc đổi cookie = nick vừa đồng bộ.
  const waitForExtension = async () => {
    stopPolling();
    const token = extTokenRef.current;
    setExtWaiting(true);
    let baseline: Map<number, string>;
    try {
      const { data } = await api.get('/connections');
      baseline = new Map((data as SocialAccount[]).map((a) => [a.id, a.accessToken || '']));
    } catch {
      baseline = new Map(accounts.map((a) => [a.id, a.accessToken || '']));
    }
    if (token !== extTokenRef.current) return;
    extPollRef.current = window.setInterval(async () => {
      try {
        const { data } = await api.get('/connections');
        const changed = (data as SocialAccount[]).filter(
          (a) => isViaCandidate(a) && baseline.get(a.id) !== a.accessToken,
        );
        if (changed.length === 0) return;
        const via = changed.find((a) => a.platform === 'FACEBOOK_PROFILE') || changed[0];
        const created = !baseline.has(via.id);
        stopPolling();
        queryClient.invalidateQueries({ queryKey: ['socialAccounts'] });
        setLogin({
          id: `ext-${via.id}`,
          status: 'SUCCESS',
          message: `Đã nhận nick ${via.pageName || via.platformAccountId} từ trình duyệt`,
          account: via,
          created,
          updatedCount: changed.length,
        });
        message.success(created ? 'Đã thêm nick Facebook mới từ trình duyệt.' : 'Đã cập nhật cookie mới từ trình duyệt.');
        scanPages(via);
      } catch { /* thử lại ở lượt sau */ }
    }, 3000);
  };

  useEffect(() => {
    const needsLogin = open && !scanOnlyAccount && mode !== 'audit' && !login;
    if (needsLogin && method === 'browser') void waitForExtension();
    else if (extPollRef.current) {
      window.clearInterval(extPollRef.current);
      extPollRef.current = null;
      setExtWaiting(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, method, !!login, scanOnlyAccount?.id, mode]);

  const startLogin = async () => {
    reset();
    setStarting(true);
    try {
      const res = await api.post('/connections/fb-login/start', reloginAccount ? { accountId: reloginAccount.id } : {});
      const id = res.data?.sessionId;
      setLogin({ id, status: 'WAITING', message: 'Đang mở cửa sổ Chrome…' });
      pollRef.current = window.setInterval(async () => {
        try {
          const st = (await api.get(`/connections/fb-login/${id}`)).data;
          setLogin({ id, status: st.status, message: st.message, account: st.account, created: st.created, updatedCount: st.updatedCount });
          if (st.status !== 'WAITING') {
            stopPolling();
            if (st.status === 'SUCCESS' && st.account) {
              queryClient.invalidateQueries({ queryKey: ['socialAccounts'] });
              message.success(st.created ? 'Đã thêm nick Facebook mới.' : `Đã cập nhật cookie cho ${st.updatedCount || 0} kết nối cùng UID.`);
              scanPages(st.account);
            }
          }
        } catch { /* thử lại ở lượt sau */ }
      }, 2000);
    } catch (err) {
      message.error(errMsg(err, 'Không mở được cửa sổ đăng nhập'));
    } finally {
      setStarting(false);
    }
  };

  const createConnections = async () => {
    const via = scanOnlyAccount || login?.account;
    if (!via || selected.length === 0) return;
    setCreating(true);
    try {
      const { data } = await api.post(`/connections/${via.id}/import-managed-pages`, { pageIds: selected });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['socialAccounts'] }),
        queryClient.invalidateQueries({ queryKey: ['managedFacebookPages'] }),
      ]);
      message.success(data?.message || `Đã đồng bộ ${selected.length} Fanpage.`);
      close();
    } catch (err) {
      message.error(errMsg(err, 'Không đồng bộ được các Page đã chọn.'));
    } finally {
      setCreating(false);
    }
  };

  const isDirectAudit = Boolean(scanOnlyAccount || mode === 'audit');
  const via = scanOnlyAccount || (login?.status === 'SUCCESS' ? login.account : undefined);
  const title = scanOnlyAccount
    ? `Quét & Thêm Page từ ${scanOnlyAccount.pageName || scanOnlyAccount.platformAccountId}`
    : mode === 'audit' && reloginAccount
      ? `Kiểm kê Page · ${reloginAccount.pageName || reloginAccount.platformAccountId}`
      : reloginAccount
        ? `Đăng nhập lại ${reloginAccount.pageName || reloginAccount.platformAccountId}`
        : 'Thêm nick Facebook';

  return (
    <Modal open={open} onCancel={close} footer={null} width={720} title={title} destroyOnHidden>
      <div className="fbl-body">
        {!via && (
          <>
            <Segmented
              block
              value={method}
              onChange={(v) => { stopPolling(); setLogin(null); setMethod(v as 'browser' | 'window'); }}
              options={[
                { label: 'Lấy từ trình duyệt đang có via', value: 'browser' },
                { label: 'Mở Chrome mới để đăng nhập', value: 'window' },
              ]}
            />

            {method === 'browser' ? (
              <>
                <ol className="fbl-steps">
                  <li>Mở trình duyệt (hoặc profile) <b>đang đăng nhập sẵn via</b> cần thêm. Không cần gõ lại mật khẩu.</li>
                  <li>
                    Trình duyệt đó cần cài extension <b>ToolZutter</b>
                    {onOpenExtensionGuide && (
                      <> — <Button type="link" size="small" className="fbl-inline-link" onClick={onOpenExtensionGuide}>xem cách cài</Button></>
                    )}
                    .
                  </li>
                  <li>Vào facebook.com, bấm icon ToolZutter → tab <b>Cookie FB</b> → <b>Đồng bộ nick này sang ToolZutter</b>.</li>
                  <li>Cửa sổ này tự nhận nick và quét sẵn Fanpage để bạn tick chọn.</li>
                </ol>
                <Alert
                  showIcon
                  type="info"
                  icon={extWaiting ? <LoadingOutlined /> : undefined}
                  message={extWaiting ? 'Đang chờ trình duyệt gửi nick về…' : 'Đã dừng chờ'}
                  action={!extWaiting ? <Button size="small" onClick={waitForExtension}>Chờ lại</Button> : undefined}
                />
              </>
            ) : (
              <>
                <ol className="fbl-steps">
                  <li>Bấm nút bên dưới — một cửa sổ Chrome sẽ mở ra ngay trên máy tính.</li>
                  <li>Đăng nhập Facebook bình thường (gõ SĐT/Email, mật khẩu, mã 2FA nếu có). <b>Không cần mở F12 hay tìm c_user / i_user!</b></li>
                  <li>Đăng nhập xong, hệ thống tự lấy cookie và <b>quét sẵn toàn bộ Fanpage</b> để bạn tick chọn thêm vào luôn.</li>
                </ol>
                {login ? (
                  <Alert
                    showIcon
                    type={login.status === 'WAITING' ? 'info' : 'warning'}
                    icon={login.status === 'WAITING' ? <LoadingOutlined /> : undefined}
                    message={login.message || 'Đang chờ…'}
                    action={login.status !== 'WAITING'
                      ? <Button size="small" onClick={startLogin}>Thử lại</Button>
                      : <Button size="small" onClick={() => api.post(`/connections/fb-login/${login.id}/cancel`).catch(() => {})}>Huỷ</Button>}
                  />
                ) : (
                  <Button type="primary" block size="large" icon={<LoginOutlined />} loading={starting} onClick={startLogin}>
                    Mở cửa sổ đăng nhập Facebook
                  </Button>
                )}
              </>
            )}
            <div className="fbl-note">
              Hệ thống không lưu mật khẩu — chỉ lưu cookie phiên đăng nhập của nick.
            </div>
          </>
        )}

        {via && (
          <>
            <Alert
              showIcon
              type="success"
              message={login?.message || 'Đang dùng cookie hiện tại để kiểm kê Page'}
              description={isDirectAudit
                ? `UID ${via.platformAccountId} · Quét trực tiếp bằng phiên hiện tại, không cần đăng nhập lại.`
                : login?.created
                ? `Đã thêm nick ${via.pageName || via.platformAccountId} (UID ${via.platformAccountId}).`
                : login?.id?.startsWith('ext-')
                ? `UID ${via.platformAccountId} · Cookie lấy từ trình duyệt qua extension ToolZutter.`
                : `Đã cập nhật cookie mới cho ${login?.updatedCount || 0} kết nối cùng UID ${via.platformAccountId}.`}
            />

            {pages && pages.length > 0 && (
              <>
                <div className="fbl-audit-summary" aria-label="Tổng quan kết quả kiểm kê Page">
                  <div><strong>{scanResult?.totalFound ?? pages?.length ?? 0}</strong><span>Page tìm thấy</span></div>
                  <div>
                    <strong>{scanResult
                      ? (lastScanMode === 'deep' ? scanResult.verifiedCount : scanResult.completedSources.length)
                      : pages.length - newPageIds.length}</strong>
                    <span>{scanResult
                      ? (lastScanMode === 'deep' ? 'Đã xác minh' : 'Nguồn đã đọc')
                      : 'Đã kết nối'}</span>
                  </div>
                  <div><strong>{newPageIds.length}</strong><span>Page chưa kết nối</span></div>
                </div>
                {scanResult ? (
                  <div className="fbl-scan-meta">
                    <span>
                      <CheckCircleOutlined /> {lastScanMode === 'deep' ? 'Quét kỹ' : 'Quét nhanh'} · Đã đọc {scanResult.completedSources.length}/{scanResult.attemptedSources.length} nguồn Facebook
                    </span>
                    <span>{new Date(scanResult.scannedAt).toLocaleString('vi-VN')}</span>
                  </div>
                ) : (
                  <div className="fbl-scan-meta"><span>Đang hiển thị dữ liệu từ lần kiểm kê gần nhất</span></div>
                )}
                {scanResult && !scanResult.scanComplete && (
                  <Alert
                    type="warning"
                    showIcon
                    message={scanResult.totalFound > pages.length
                      ? `Meta xác nhận ${scanResult.totalFound} Page; đã tải được chi tiết ${pages.length}/${scanResult.totalFound} Page trong lượt này.`
                      : 'Facebook chưa tải hết một số nguồn. Kết quả hiện tại vẫn được giữ; nên quét lại để đối chiếu.'}
                  />
                )}
              </>
            )}

            <Card variant="borderless" className="fbl-pages">
              <Flex align="center" justify="space-between" className="fbl-pages-head" gap={8} wrap="wrap">
                <div>
                  <div className="fbl-pages-title">Danh sách Page của VIA (tự nhận ID &amp; i_user)</div>
                  <div className="fbl-pages-subtitle">Chọn các Page cần đưa vào danh sách xuất bản.</div>
                </div>
                <Flex gap={6}>
                  <Button size="small" icon={<ReloadOutlined />} disabled={scanning} onClick={() => scanPages(via, false)}>
                    Quét nhanh
                  </Button>
                  <Button size="small" disabled={scanning} onClick={() => scanPages(via, true)}>
                    Xác minh kỹ
                  </Button>
                </Flex>
              </Flex>
              {scanError && <Alert type="warning" showIcon message={scanError} />}
              {scanning && (!pages || pages.length === 0) ? (
                <Flex align="center" gap={8} justify="center" className="fbl-loading">
                  <Spin size="small" /> Đang quét các Page mà nick này quản trị…
                </Flex>
              ) : pages && pages.length === 0 && !scanError ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không tìm thấy Page nào nick này quản trị" />
              ) : pages ? (
                <>
                  {scanning && (
                    <div className="fbl-refreshing"><Spin size="small" /> Đang cập nhật danh sách mới từ Facebook…</div>
                  )}
                  <div className="fbl-page-toolbar">
                    <Checkbox
                      disabled={newPageIds.length === 0}
                      checked={newPageIds.length > 0 && selected.length === newPageIds.length}
                      indeterminate={selected.length > 0 && selected.length < newPageIds.length}
                      onChange={(e) => setSelected(e.target.checked ? newPageIds : [])}
                    >
                      Chọn toàn bộ Page mới ({newPageIds.length})
                    </Checkbox>
                    <Input
                      allowClear
                      size="small"
                      prefix={<SearchOutlined />}
                      placeholder="Tìm tên hoặc Page ID"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </div>
                  <div className="fbl-page-list">
                    {visiblePages.map((p) => {
                      const connected = connectedPageIds.has(p.pageId);
                      const verified = p.verificationStatus === 'VERIFIED';
                      return (
                        <label key={p.pageId} className="fbl-page-row">
                          <Checkbox
                            disabled={connected}
                            checked={connected || selected.includes(p.pageId)}
                            onChange={(e) => setSelected((cur) => e.target.checked ? [...cur, p.pageId] : cur.filter((x) => x !== p.pageId))}
                          />
                          <div className="fbl-page-main">
                            <div className="fbl-page-name">{p.pageName || p.pageId}</div>
                            <div className="fbl-page-id">{p.pageId}</div>
                          </div>
                          <Tag color={verified ? 'success' : 'processing'} className="fbl-mr0">
                            {verified ? 'Đã xác minh' : 'Đã phát hiện'}
                          </Tag>
                          {connected && <Tag className="fbl-mr0">Đã kết nối</Tag>}
                          {p.pageUrl && (
                            <Button type="link" size="small" href={p.pageUrl} target="_blank" rel="noreferrer" icon={<LinkOutlined />} />
                          )}
                        </label>
                      );
                    })}
                    {visiblePages.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không có Page khớp tìm kiếm" />}
                  </div>
                </>
              ) : null}
            </Card>

            <Flex justify="flex-end" gap={8} className="fbl-actions">
              <Button onClick={close}>Xong</Button>
              <Button type="primary" disabled={selected.length === 0 || scanning} loading={creating} onClick={createConnections}>
                Đồng bộ {selected.length} Page đã chọn
              </Button>
            </Flex>
          </>
        )}
      </div>
    </Modal>
  );
};

export default FacebookBrowserLoginModal;
