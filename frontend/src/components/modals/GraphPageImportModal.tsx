import { useEffect, useMemo, useState } from 'react';
import { Modal, Input, Button, Table, Checkbox, Alert, Collapse, message, Tag } from 'antd';
import api from '../../config/axios';

/**
 * Kết nối hàng loạt Fanpage qua Graph API: dán 1 User Access Token (tài khoản quản trị / System User của BM)
 * → backend đọc danh sách page → chọn page → tạo / gia hạn kết nối "Page Token". Token page không về giao diện.
 */
type PageRow = {
  pageId: string;
  name: string;
  category: string;
  fans: number;
  avatar: string;
  canPost: boolean;
  status: 'NEW' | 'TOKEN' | 'COOKIE';
  hasCookie?: boolean;
  graphPosting?: boolean;
  connectionId?: number;
};

type Props = { open: boolean; onClose: () => void; onDone: () => void };

const STATUS_LABEL: Record<PageRow['status'], string> = {
  NEW: 'Chưa kết nối',
  TOKEN: 'Đã có token — gia hạn',
  COOKIE: 'Đang đăng bằng cookie — thêm token',
};

const fmtFans = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n || 0));

export default function GraphPageImportModal({ open, onClose, onDone }: Props) {
  const [token, setToken] = useState('');
  const [appId, setAppId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [hasApp, setHasApp] = useState(false);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [pages, setPages] = useState<PageRow[]>([]);
  const [tokenLife, setTokenLife] = useState<'LONG' | 'SHORT' | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [convert, setConvert] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    api.get('/connections/graph-import/config').then((r) => setHasApp(!!r.data?.hasAppCredentials)).catch(() => {});
  }, [open]);

  const reset = () => {
    setToken(''); setAppSecret(''); setSessionId(null); setPages([]); setSelected([]); setConvert([]);
    setError(null); setTokenLife(null);
  };
  const close = () => { reset(); onClose(); };

  const readPages = async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await api.post('/connections/graph-import/preview', { userToken: token, appId: appId || undefined, appSecret: appSecret || undefined });
      const rows: PageRow[] = r.data.pages || [];
      setSessionId(r.data.sessionId);
      setPages(rows);
      setTokenLife(r.data.tokenLife);
      // Token được lưu thành kết nối riêng, cookie giữ nguyên → chọn sẵn mọi page có quyền đăng.
      // Việc page cookie có ĐĂNG bằng Graph API hay không do ô "Đăng tường page bằng Graph API" quyết định.
      setSelected(rows.filter((p) => p.canPost).map((p) => p.pageId));
      setConvert(rows.filter((p) => p.graphPosting).map((p) => p.pageId));
    } catch (e: any) {
      setError(e?.response?.data?.message || e?.message || 'Không đọc được danh sách page');
    } finally {
      setLoading(false);
    }
  };

  const apply = async () => {
    if (!sessionId) return;
    setApplying(true);
    try {
      const r = await api.post('/connections/graph-import/apply', {
        sessionId,
        pageIds: selected,
        switchPageIds: convert.filter((id) => selected.includes(id)),
      });
      const d = r.data;
      const parts = [
        d.added ? `thêm ${d.added}` : '',
        d.renewed ? `gia hạn ${d.renewed}` : '',
        d.switched ? `${d.switched} page chuyển đăng tường sang Graph API` : '',
      ].filter(Boolean);
      message.success(`Đã kết nối: ${parts.join(', ') || 'không có thay đổi'}`);
      if (d.errors?.length) message.warning(`${d.errors.length} page lỗi: ${d.errors.slice(0, 2).join('; ')}`);
      onDone();
      close();
    } catch (e: any) {
      setError(e?.response?.data?.message || e?.message || 'Không kết nối được');
    } finally {
      setApplying(false);
    }
  };

  const counts = useMemo(() => ({
    NEW: pages.filter((p) => p.status === 'NEW').length,
    TOKEN: pages.filter((p) => p.status === 'TOKEN').length,
    COOKIE: pages.filter((p) => p.hasCookie).length,
  }), [pages]);

  const columns = [
    {
      title: 'Page',
      key: 'name',
      render: (_: unknown, p: PageRow) => (
        <div className="gpi-page">
          {p.avatar ? <img src={p.avatar} alt="" /> : <span className="gpi-avatar" />}
          <div>
            <b>{p.name}</b>
            <span>{p.category || 'Fanpage'} · {p.pageId}</span>
          </div>
        </div>
      ),
    },
    { title: 'Theo dõi', key: 'fans', width: 90, render: (_: unknown, p: PageRow) => fmtFans(p.fans) },
    {
      title: 'Trạng thái',
      key: 'status',
      width: 230,
      render: (_: unknown, p: PageRow) => {
        if (!p.canPost) return <span className="gpi-muted">Không có quyền đăng bài</span>;
        if (!p.hasCookie) return <span className={p.status === 'NEW' ? 'gpi-new' : 'gpi-muted'}>{STATUS_LABEL[p.status]}</span>;
        return (
          <Checkbox
            checked={convert.includes(p.pageId)}
            onChange={(e) => {
              setConvert((c) => (e.target.checked ? [...c, p.pageId] : c.filter((x) => x !== p.pageId)));
              if (e.target.checked) setSelected((s) => (s.includes(p.pageId) ? s : [...s, p.pageId]));
            }}
          >
            Đăng tường page bằng Graph API
          </Checkbox>
        );
      },
    },
  ];

  return (
    <Modal
      open={open}
      onCancel={close}
      title="Kết nối hàng loạt Fanpage (Graph API)"
      width={sessionId ? 760 : 560}
      destroyOnHidden
      footer={sessionId ? [
        <Button key="back" onClick={() => { setSessionId(null); setPages([]); }}>Đổi token</Button>,
        <Button key="ok" type="primary" loading={applying} disabled={!selected.length} onClick={apply}>
          Kết nối {selected.length} page
        </Button>,
      ] : [
        <Button key="cancel" onClick={close}>Huỷ</Button>,
        <Button key="read" type="primary" loading={loading} disabled={!token.trim()} onClick={readPages}>Đọc danh sách page</Button>,
      ]}
    >
      {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 12 }} />}

      {!sessionId ? (
        <div className="gpi-form">
          <p className="gpi-help">
            Dán <b>User Access Token</b> của tài khoản quản trị các page (hoặc System User của Business Manager).
            App tự lấy tất cả page bạn quản lý, bạn chọn page nào cần đăng. Đăng qua Graph API không cần cookie, không mở trình duyệt.
          </p>
          <Input.TextArea
            rows={4}
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="EAA…"
            spellCheck={false}
          />
          <ol className="gpi-steps">
            <li>Mở Graph API Explorer, chọn app của bạn, cấp quyền <code>pages_show_list</code>, <code>pages_manage_posts</code>, <code>pages_read_engagement</code>, <code>read_insights</code> (để xem lượt xem, tăng trưởng) → Generate Access Token.</li>
            <li>Muốn token không hết hạn: dán vào Access Token Debugger → bấm <b>Extend Access Token</b>, dùng token dài hạn đó; hoặc nhập App ID + App Secret bên dưới để app tự đổi.</li>
            <li>Business Manager: tạo System User, gán các page, tạo token với các quyền trên — token này không hết hạn.</li>
          </ol>
          <Collapse
            ghost
            size="small"
            items={[{
              key: 'app',
              label: hasApp ? 'App ID / App Secret (đã lưu — tự đổi token dài hạn)' : 'App ID / App Secret (tuỳ chọn — để tự đổi token dài hạn)',
              children: (
                <div className="gpi-app">
                  <Input value={appId} onChange={(e) => setAppId(e.target.value)} placeholder={hasApp ? 'Đã lưu — để trống dùng lại' : 'App ID'} />
                  <Input.Password value={appSecret} onChange={(e) => setAppSecret(e.target.value)} placeholder={hasApp ? 'Đã lưu — để trống dùng lại' : 'App Secret'} />
                </div>
              ),
            }]}
          />
        </div>
      ) : (
        <div>
          {tokenLife === 'SHORT' && (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              message="Token đang là loại ngắn hạn (~1–2 giờ): token page lấy từ đó cũng sẽ hết hạn sớm."
              description="Nên dùng token đã Extend (60 ngày) hoặc nhập App ID + App Secret — khi đó token page không hết hạn."
            />
          )}
          <div className="gpi-summary">
            <span>{pages.length} page</span>
            {counts.NEW > 0 && <Tag bordered={false} color="blue">{counts.NEW} chưa kết nối</Tag>}
            {counts.TOKEN > 0 && <Tag bordered={false}>{counts.TOKEN} gia hạn</Tag>}
            {counts.COOKIE > 0 && <Tag bordered={false} color="orange">{counts.COOKIE} đang dùng cookie</Tag>}
          </div>
          <Table<PageRow>
            size="small"
            rowKey="pageId"
            dataSource={pages}
            columns={columns}
            pagination={pages.length > 50 ? { pageSize: 50, size: 'small' } : false}
            scroll={{ y: 420 }}
            rowSelection={{
              selectedRowKeys: selected,
              onChange: (keys) => setSelected(keys as string[]),
              getCheckboxProps: (p) => ({ disabled: !p.canPost }),
            }}
          />
          {counts.COOKIE > 0 && (
            <p className="gpi-muted" style={{ marginTop: 8 }}>
              Page đang đăng bằng cookie: token được thêm thành kết nối riêng, cookie giữ nguyên. Chỉ page nào tick "Đăng tường page bằng Graph API" mới đổi cách đăng tường; nhóm vẫn đăng bằng cookie. Bật/tắt lại từng page ở trang Kết nối.
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
