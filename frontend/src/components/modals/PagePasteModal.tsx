import { useState } from 'react';
import { Alert, App, Button, Input, Modal, Select, Table, Tag } from 'antd';
import api from '../../config/axios';
import type { SocialAccount } from '../../pages/Connections';
import { parsePagePaste } from '../../utils/pagePaste';

interface Props {
  vias: { cUser: string; account: SocialAccount }[];
  accounts: SocialAccount[];
  close: () => void;
  refresh: () => Promise<unknown>;
}

export default function PagePasteModal({ vias, accounts, close, refresh }: Props) {
  const { message } = App.useApp();
  const [viaId, choose] = useState<number | undefined>(vias.length === 1 ? vias[0].account.id : undefined);
  const [text, edit] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string[]>([]);
  const [failed, setFailed] = useState('');
  const via = vias.find(v => v.account.id === viaId);
  const existing = new Set(accounts.filter(a => a.platform === 'FACEBOOK_PAGE').map(a => a.platformAccountId));
  saved.forEach(id => existing.add(id));
  const rows = parsePagePaste(text, existing, via?.cUser || '');
  const ready = rows.filter(r => !r.reason);
  const account = via?.account;
  const usable = account?.accessToken && account.tokenStatus !== 'EXPIRED';

  async function save() {
    if (!usable || busy || !ready.length) return;
    setBusy(true);
    setFailed('');
    let count = 0;
    try {
      for (const row of ready) {
        await api.post('/connections', {
          platform: 'FACEBOOK_PAGE', accountType: 'PERSONAL_COOKIE',
          platformAccountId: row.id, pageName: row.name,
          postingIdentityAccountId: account.id, accessToken: account.accessToken,
          proxyUrl: account.proxyUrl, userAgent: account.userAgent,
        });
        count++;
        setSaved(prev => [...prev, row.id]);
      }
      message.success('Đã thêm ' + count + ' Fanpage');
      if (rows.length === count) close();
    } catch {
      setFailed('Đã lưu ' + count + ' Page trong lượt này. Dừng ở dòng ' + ready[count].line + '. Kiểm tra kết nối và danh sách trước khi thử lại.');
    } finally {
      setBusy(false);
      await refresh();
    }
  }

  return <Modal open title="Dán nhanh Fanpage từ Excel" width={720} centered className="dark-modal"
    onCancel={close} closable={!busy} maskClosable={false} keyboard={!busy}
    footer={<><Button disabled={busy} onClick={close}>Đóng</Button>
      <Button type="primary" loading={busy} disabled={!usable || !ready.length} onClick={save}>
        Thêm {ready.length} Fanpage
      </Button></>}>
    <div className="flex flex-col gap-3 my-4">
      <Select aria-label="Via quản lý" placeholder="Chọn Via quản lý" value={viaId} disabled={busy}
        options={vias.map(v => ({ value: v.account.id, label: (v.account.pageName || 'Via') + ' · ' + v.cUser }))}
        onChange={id => { choose(id); setSaved([]); setFailed(''); }} />
      {!usable && (!vias.length || via) && <Alert type="warning" showIcon message={vias.length ? 'Đăng nhập lại Via trước khi thêm Page.' : 'Hãy thêm nick Facebook trước.'} />}
      <label htmlFor="page-paste">Mỗi dòng một Page. Dán hai cột Excel hoặc dùng dấu | giữa tên và ID. Chỉ thêm Page mà Via có quyền quản lý. Nhập thủ công chưa xác minh quyền trên Facebook.</label>
      <Input.TextArea id="page-paste" disabled={busy} rows={4} value={text}
        placeholder={'Tên Fanpage | ID hoặc link chứa ID số\nLàm Phước Một | 61594442396064'}
        onChange={e => { edit(e.target.value); setFailed(''); }} />
      {failed && <Alert type="error" message={failed} />}
      {!!rows.length && <>
        <div>{rows.length} dòng · {ready.length} có thể thêm · {rows.length - ready.length} bỏ qua</div>
        <Table size="small" rowKey="line" dataSource={rows} scroll={{ y: 210, x: 560 }} pagination={false}
          columns={[
            { title: 'Dòng', dataIndex: 'line', width: 60 },
            { title: 'Fanpage', dataIndex: 'name', ellipsis: true },
            { title: 'Page ID', dataIndex: 'id', width: 185 },
            { title: 'Trạng thái', width: 198, render: (_, r) =>
              <Tag color={r.reason ? 'gold' : 'green'}>{r.reason || 'Sẵn sàng'}</Tag> },
          ]} />
      </>}
    </div>
  </Modal>;
}
