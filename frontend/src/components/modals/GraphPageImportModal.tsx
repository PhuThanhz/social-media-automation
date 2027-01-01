import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, App, Button, Input, Modal, Switch, Table } from 'antd';
import { CheckCircleFilled, CopyOutlined, ExclamationCircleFilled, LinkOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import api from '../../config/axios';
import { full } from '../../pages/page-monitor/model';

/**
 * Kết nối Graph API theo từng bước: app Meta (chỉ lần đầu) → lấy và dán token → xem token đủ quyền chưa, chọn Trang → xong.
 * Backend đọc Trang từ token; token của Trang và App Secret không bao giờ trả về giao diện.
 */
type PageRow = {
  pageId: string;
  name: string;
  fans: number;
  avatar: string;
  canPost: boolean;
  status: 'NEW' | 'TOKEN' | 'COOKIE';
  hasCookie?: boolean;
  graphPosting?: boolean;
  tokenExpired?: boolean;
};
type Preview = {
  sessionId: string; pages: PageRow[]; tokenLife: 'LONG' | 'SHORT';
  exchangeFailed?: boolean; scopes?: string[] | null; ownerName?: string | null; missingPages?: string[];
};
type Result = { added: number; renewed: number; switched: number; errors: string[] };
type Step = 'APP' | 'TOKEN' | 'PAGES' | 'DONE';
type Props = { open: boolean; onClose: () => void; onDone?: () => void };

/** need: thiếu là không đăng được bài, phải tạo lại token. */
const SCOPES: { code: string; use: string; need?: boolean }[] = [
  { code: 'pages_show_list', use: 'Thấy danh sách Trang', need: true },
  { code: 'pages_manage_posts', use: 'Đăng bài', need: true },
  { code: 'pages_read_engagement', use: 'Đọc thông tin Trang', need: true },
  { code: 'read_insights', use: 'Xem lượt xem và tiền' },
  { code: 'pages_read_user_content', use: 'Xem cảm xúc, bình luận từng bài' },
];

export default function GraphPageImportModal({ open, onClose, onDone }: Props) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<Step>('TOKEN');
  const [savedAppId, setSavedAppId] = useState<string | null>(null);
  const [hasApp, setHasApp] = useState(true);
  const [appId, setAppId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [wall, setWall] = useState<string[]>([]);
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    if (!open) return;
    api.get('/connections/graph-import/config').then((r) => {
      const ok = !!r.data?.hasAppCredentials;
      setHasApp(ok);
      setSavedAppId(r.data?.appId || null);
      setStep((s) => (s === 'TOKEN' && !ok ? 'APP' : s));
    }).catch(() => {});
  }, [open]);

  const close = () => {
    setStep('TOKEN'); setToken(''); setAppId(''); setAppSecret(''); setPreview(null); setSelected([]); setWall([]); setError(null); setResult(null);
    onClose();
  };

  const readToken = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post('/connections/graph-import/preview', { userToken: token.trim(), appId: appId.trim() || undefined, appSecret: appSecret.trim() || undefined });
      const d = r.data as Preview;
      setPreview(d);
      setSelected(d.pages.filter((p) => p.canPost).map((p) => p.pageId));
      setWall(d.pages.filter((p) => p.graphPosting).map((p) => p.pageId));
      setToken('');
      setStep('PAGES');
    } catch (e: any) {
      setError(e?.response?.data?.message || 'Không kiểm tra được token, hãy thử lại');
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.post('/connections/graph-import/apply', {
        sessionId: preview.sessionId, pageIds: selected, switchPageIds: wall.filter((id) => selected.includes(id)),
        switchOffPageIds: preview.pages.filter((p) => p.graphPosting && !wall.includes(p.pageId)).map((p) => p.pageId),
      });
      setResult(r.data as Result);
      setStep('DONE');
      // Có token mới thì lấy số liệu luôn, không để người dùng chờ lượt 6 giờ
      api.post('/page-monitor/refresh').catch(() => {});
      ['socialAccounts', 'connections', 'pageMonitor'].forEach((k) => queryClient.invalidateQueries({ queryKey: [k] }));
      onDone?.();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'Không lưu được kết nối, hãy thử lại');
    } finally {
      setBusy(false);
    }
  };

  const copy = (text: string) => navigator.clipboard.writeText(text)
    .then(() => message.success('Đã sao chép')).catch(() => message.error('Không sao chép được, hãy chép tay'));

  const currentApp = appId.trim() || savedAppId;
  const scopes = preview?.scopes;
  const missing = useMemo(() => (scopes ? SCOPES.filter((s) => !scopes.includes(s.code)) : []), [scopes]);
  const blocked = missing.some((s) => s.need);
  const withCookie = preview?.pages.filter((p) => p.hasCookie && p.canPost) ?? [];
  const allWall = withCookie.length > 0 && withCookie.every((p) => wall.includes(p.pageId));
  const lost = preview?.missingPages ?? [];

  const steps: { key: Step; label: string }[] = [
    { key: 'APP', label: 'App Meta' }, { key: 'TOKEN', label: 'Lấy token' }, { key: 'PAGES', label: 'Chọn Trang' },
  ];
  const at = step === 'DONE' ? steps.length : steps.findIndex((s) => s.key === step);

  const footer: Record<Step, ReactNode> = {
    APP: (
      <>
        <Button onClick={close}>Huỷ</Button>
        <Button type="primary" disabled={!(hasApp && !appId.trim() && !appSecret.trim()) && !(/^\d{6,}$/.test(appId.trim()) && appSecret.trim())} onClick={() => setStep('TOKEN')}>Tiếp tục</Button>
      </>
    ),
    TOKEN: (
      <>
        <Button onClick={close}>Huỷ</Button>
        <Button type="primary" loading={busy} disabled={!token.trim()} onClick={readToken}>Kiểm tra token</Button>
      </>
    ),
    PAGES: (
      <>
        <Button onClick={() => { setPreview(null); setError(null); setStep('TOKEN'); }}>Dán token khác</Button>
        <Button type="primary" loading={busy} disabled={!selected.length || blocked} onClick={save}>Kết nối {selected.length} Trang</Button>
      </>
    ),
    DONE: <Button type="primary" onClick={close}>Xong</Button>,
  };

  return (
    <Modal open={open} onCancel={close} title="Kết nối Graph API" width={720} destroyOnHidden maskClosable={false} footer={footer[step]}>
      <div className="gpi">
        <ol className="gpi-nav" aria-label="Các bước">
          {steps.map((s, i) => (
            <li key={s.key} className={i === at ? 'is-on' : i < at ? 'is-done' : ''} aria-current={i === at ? 'step' : undefined}>
              <i>{i < at ? <CheckCircleFilled /> : i + 1}</i>{s.label}
            </li>
          ))}
        </ol>

        {error && <Alert type="error" showIcon title={error} />}

        {step === 'APP' && (
          <>
            <p>App Meta là ứng dụng bạn tạo trên Facebook để được phép đăng bài. Chỉ cần nhập một lần.</p>
            <ol className="gpi-todo">
              <li>
                <div>
                  <b>Mở danh sách app của bạn</b>
                  <span>Chưa có thì bấm Tạo ứng dụng trên trang đó.</span>
                </div>
                <Button icon={<LinkOutlined />} href="https://developers.facebook.com/apps/" target="_blank" rel="noreferrer">Mở trang app</Button>
              </li>
              <li>
                <div>
                  <b>Chuyển app sang chế độ Công khai</b>
                  <span>App chưa công khai thì video đăng lên người ngoài không xem được.</span>
                </div>
              </li>
              <li>
                <div>
                  <b>Chép App ID và App Secret vào đây</b>
                  <span>Nằm trong Cài đặt ứng dụng, mục Thông tin cơ bản.</span>
                  <div className="gpi-fields">
                    <label>App ID<Input value={appId} onChange={(e) => setAppId(e.target.value)} placeholder={savedAppId ?? 'Dãy số'} inputMode="numeric" /></label>
                    <label>App Secret<Input.Password value={appSecret} onChange={(e) => setAppSecret(e.target.value)} placeholder={hasApp ? 'Đã lưu' : 'Chuỗi ký tự'} autoComplete="off" /></label>
                  </div>
                </div>
              </li>
            </ol>
          </>
        )}

        {step === 'TOKEN' && (
          <>
            <div className="gpi-app">
              <span>{currentApp ? <>Đang dùng app <b>{currentApp}</b></> : 'Chưa có app Meta'}</span>
              <Button size="small" onClick={() => setStep('APP')}>{currentApp ? 'Đổi app' : 'Thêm app'}</Button>
            </div>
            <ol className="gpi-todo">
              <li>
                <div>
                  <b>Mở trang lấy token</b>
                  <span>Đăng nhập nick quản lý các Trang. Ô Meta App phải là app ở trên.</span>
                </div>
                <Button type="primary" icon={<LinkOutlined />} href={`https://developers.facebook.com/tools/explorer/${currentApp ? `${currentApp}/` : ''}`} target="_blank" rel="noreferrer">Mở trang lấy token</Button>
              </li>
              <li>
                <div>
                  <b>Thêm đủ 5 quyền ở ô Permissions</b>
                  <ul className="gpi-scopes">
                    {SCOPES.map((s) => (
                      <li key={s.code}>
                        <code>{s.code}</code><span>{s.use}</span>
                        <Button size="small" type="text" icon={<CopyOutlined />} aria-label={`Sao chép ${s.code}`} onClick={() => copy(s.code)} />
                      </li>
                    ))}
                  </ul>
                </div>
              </li>
              <li>
                <div>
                  <b>Bấm Generate Access Token và tick đủ các Trang</b>
                  <span>Facebook hỏi dùng Trang nào thì tick cả những Trang đang dùng. Trang không tick sẽ không kết nối được.</span>
                </div>
              </li>
              <li>
                <div>
                  <b>Dán token vào đây</b>
                  <Input.Password value={token} onChange={(e) => setToken(e.target.value)} onPressEnter={() => token.trim() && !busy && readToken()} placeholder="Chuỗi bắt đầu bằng EAA" autoComplete="off" aria-label="Token" />
                </div>
              </li>
            </ol>
          </>
        )}

        {step === 'PAGES' && preview && (
          <>
            <div className="gpi-check">
              <h4>{preview.ownerName ? `Token của ${preview.ownerName}` : 'Kết quả kiểm tra token'}</h4>
              {scopes && !missing.length ? (
                <span className="gpi-ok"><CheckCircleFilled /> Đủ 5 quyền{preview.tokenLife === 'LONG' ? ', token dùng lâu dài' : ''}</span>
              ) : scopes ? (
                <ul className="gpi-scopes">
                  {SCOPES.map((s) => {
                    const ok = scopes.includes(s.code);
                    return (
                      <li key={s.code} className={ok ? 'is-ok' : s.need ? 'is-error' : 'is-warn'}>
                        {ok ? <CheckCircleFilled /> : <ExclamationCircleFilled />}<span>{s.use}</span>
                        {!ok && <em>thiếu <code>{s.code}</code></em>}
                      </li>
                    );
                  })}
                </ul>
              ) : <span className="gpi-muted">Facebook không cho biết token có những quyền nào.</span>}
            </div>
            {blocked && <Alert type="error" showIcon title="Token thiếu quyền đăng bài nên chưa kết nối được" description="Quay lại trang lấy token, thêm các quyền còn thiếu, tạo token mới rồi bấm Dán token khác." />}
            {!blocked && missing.length > 0 && <Alert type="warning" showIcon title="Vẫn kết nối và đăng bài được, nhưng Theo dõi Page sẽ thiếu số liệu" description="Muốn có đủ thì thêm quyền còn thiếu, tạo token mới rồi dán lại." />}
            {preview.tokenLife === 'SHORT' && (
              <Alert type="warning" showIcon title="Token này chỉ dùng được vài giờ"
                description={preview.exchangeFailed ? 'App ID hoặc App Secret không khớp với app đã tạo token. Kiểm tra lại app rồi dán token mới.' : 'Thêm App ID và App Secret ở bước 1 để app tự đổi sang token dài hạn.'} />
            )}
            {!blocked && lost.length > 0 && (
              <Alert type="info" showIcon title={`${lost.length} Trang từng kết nối không có trong token này`}
                description={`${lost.slice(0, 6).join(', ')}${lost.length > 6 ? ` và ${lost.length - 6} Trang khác` : ''}. Nếu cần dùng, hãy tạo lại token và tick thêm các Trang đó.`} />
            )}
            {!blocked && <Table<PageRow>
              size="small"
              rowKey="pageId"
              dataSource={preview.pages}
              pagination={preview.pages.length > 50 ? { pageSize: 50, size: 'small', showSizeChanger: false } : false}
              scroll={{ y: 320 }}
              rowSelection={{
                selectedRowKeys: selected,
                onChange: (keys) => setSelected(keys as string[]),
                getCheckboxProps: (p) => ({ disabled: !p.canPost, 'aria-label': `Chọn ${p.name}` } as object),
              }}
              columns={[
                {
                  title: `${preview.pages.length} Trang`, key: 'name',
                  render: (_, p) => (
                    <div className="gpi-page">
                      {p.avatar ? <img src={p.avatar} alt="" /> : <span className="gpi-avatar" />}
                      <div>
                        <b title={p.name}>{p.name}</b>
                        <span>{full(p.fans || 0)} theo dõi · {!p.canPost ? 'nick này không có quyền đăng bài' : p.tokenExpired ? 'token cũ hết hiệu lực, sẽ nối lại' : p.status === 'TOKEN' ? 'đang kết nối, sẽ gia hạn' : 'chưa kết nối Graph API'}</span>
                      </div>
                    </div>
                  ),
                },
                {
                  title: (
                    <label className="gpi-all">
                      <Switch size="small" checked={allWall} disabled={!withCookie.length} onChange={(v) => setWall(v ? withCookie.map((p) => p.pageId) : [])} />
                      Đăng tường qua Graph
                    </label>
                  ),
                  key: 'wall', width: 210,
                  render: (_, p) => {
                    if (!p.canPost) return null;
                    if (!p.hasCookie) return <span className="gpi-muted">Chỉ có Graph API</span>;
                    return (
                      <Switch size="small" aria-label={`Đăng tường ${p.name} qua Graph API`} checked={wall.includes(p.pageId)} disabled={!selected.includes(p.pageId)}
                        onChange={(v) => setWall((c) => (v ? [...c, p.pageId] : c.filter((x) => x !== p.pageId)))} />
                    );
                  },
                },
              ]}
            />}
            {!blocked && <p className="gpi-muted">Tắt công tắc thì Trang vẫn đăng bằng cookie, token chỉ dùng để xem số liệu. Đăng vào nhóm luôn dùng cookie.</p>}
          </>
        )}

        {step === 'DONE' && result && (
          <div className="gpi-done">
            <CheckCircleFilled />
            <h4>Đã kết nối {result.added + result.renewed} Trang</h4>
            <p>{[result.added && `${result.added} Trang mới`, result.renewed && `${result.renewed} Trang gia hạn`, result.switched && `${result.switched} Trang đăng tường qua Graph`].filter(Boolean).join(', ') || 'Không có gì thay đổi'}.</p>
            {result.errors.length > 0 && <Alert type="warning" showIcon title={`${result.errors.length} Trang chưa kết nối được`} description={result.errors.slice(0, 5).join('. ')} />}
            <p className="gpi-muted">App đang lấy số liệu, mở Theo dõi Page sau khoảng một phút để xem. Đổi mật khẩu nick tạo token thì phải kết nối lại.</p>
          </div>
        )}
      </div>
    </Modal>
  );
}
