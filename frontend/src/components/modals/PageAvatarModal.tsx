import { useState } from 'react';
import { Alert, Button, Checkbox, Input, Modal, Radio, Tag } from 'antd';
import api from '../../config/axios';
import type { SocialAccount } from '../../pages/Connections';

function valid(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && value.length <= 4096;
  } catch { return false; }
}

const errors: Record<number,string> = {
  190: 'Token hết hạn hoặc không hợp lệ',
  10: 'Thiếu quyền quản lý Page',
  200: 'Thiếu quyền quản lý Page',
  324: 'Facebook không đọc được ảnh',
  100: 'Kiểm tra link ảnh và quyền Page',
};

export default function PageAvatarModal({accounts, close}: {accounts: SocialAccount[]; close: () => void}) {
  const pages = Array.from(new Map(accounts.filter(a => a.platform === 'FACEBOOK_PAGE' &&
    a.accountType === 'PAGE_TOKEN' && a.tokenStatus !== 'EXPIRED' && !a.paused)
    .map(p => [p.platformAccountId, p])).values());
  const [chosen, choose] = useState<number[]>([]);
  const [shared, setShared] = useState(true);
  const [links, setLinks] = useState<Record<number,string>>({});
  const [phase, setPhase] = useState<'edit'|'review'|'sending'|'done'>('edit');
  const [plan, setPlan] = useState<{id:number; pageId:string; name:string; picture:string}[]>([]);
  const [results, record] = useState<Record<number,string>>({});
  const [loaded, setLoaded] = useState<Record<number,string>>({});
  const editing = phase === 'edit';
  const busy = phase === 'sending';
  const selected = pages.filter(p => chosen.includes(p.id));
  const rows = selected.map(p => ({id:p.id, name:p.pageName || 'Fanpage', pageId:p.platformAccountId,
    picture:(links[shared ? 0 : p.id] || '').trim()}));
  const input = (id:number) => <Input aria-label="Link ảnh" placeholder="https://…/anh.jpg" value={links[id] || ''}
    onChange={e => setLinks({...links,[id]:e.target.value})} allowClear/>;

  async function send() {
    if (phase !== 'review') return;
    setPhase('sending');
    for (const row of plan) {
      let result = 'Chưa xác nhận. Kiểm tra trên Facebook trước khi thử lại.';
      try {
        const { data } = await api.post('/page-avatars/' + row.id, {pageId:row.pageId, picture:row.picture});
        if (data.state === 'OK') result = 'Đã đổi';
        else if (data.state === 'REJECTED') result = errors[data.code] || 'Facebook từ chối (mã ' + data.code + ')';
      } catch (error: any) {
        if (error.response?.status === 403) result = 'Kiểm tra quyền và kết nối Page';
        if (error.response?.status === 400) result = 'Link ảnh không hợp lệ';
      }
      record(prev => ({...prev, [row.id]:result}));
    }
    setPhase('done');
  }

  return <Modal open title="Đổi avatar Fanpage" centered width={700} className="dark-modal"
    closable={!busy} keyboard={!busy} maskClosable={false} onCancel={close} footer={<>
      <Button disabled={busy} onClick={close}>Đóng</Button>
      {editing && <Button type="primary" disabled={!rows.length || rows.some(r => !valid(r.picture))}
        onClick={() => {setPlan(rows); setLoaded({}); setPhase('review');}}>Xem trước ({rows.length})</Button>}
      {phase === 'review' && <>
        <Button onClick={() => setPhase('edit')}>Quay lại</Button>
        <Button type="primary" disabled={plan.some(r => loaded[r.id] !== 'ok')} onClick={send}>
          Xác nhận đổi avatar cho {plan.length} Page
        </Button>
      </>}
    </>}>
    <div className="flex flex-col gap-3 my-4" style={{maxHeight:'64vh',overflowY:'auto'}}>
      {editing ? !pages.length ? <Alert type="warning" message="Cần Fanpage có token Graph API còn hiệu lực. Vào Thêm khác → Kết nối hàng loạt Fanpage (Graph API)."/> : <>
        <Radio.Group value={shared} onChange={e=>setShared(e.target.value)}>
          <Radio value={true}>Dùng chung một ảnh</Radio><Radio value={false}>Ảnh riêng từng Page</Radio>
        </Radio.Group>
        <div>Dán link HTTPS trực tiếp tới ảnh công khai. Chọn Page có quyền quản lý qua Graph API.</div>
        {shared && input(0)}
        <Checkbox checked={selected.length === pages.length} indeterminate={!!selected.length && selected.length < pages.length}
          onChange={e=>choose(e.target.checked ? pages.map(p=>p.id) : [])}>Chọn tất cả ({pages.length})</Checkbox>
        {pages.map(p=><div key={p.id} className="border-t border-slate-500/30 pt-2">
          <Checkbox checked={chosen.includes(p.id)} onChange={e=>choose(e.target.checked ? [...chosen,p.id] : chosen.filter(id=>id!==p.id))}>
            {p.pageName} · {p.platformAccountId}
          </Checkbox>
          {!shared && chosen.includes(p.id) && input(p.id)}
        </div>)}
        {rows.some(r=>r.picture && !valid(r.picture)) && <Alert type="warning" message="Kiểm tra lại link HTTPS của ảnh."/>}
      </> : <>
        {phase === 'review' ? <Alert type="warning" message="Xác nhận sẽ thay ảnh đại diện công khai ngay trên các Page dưới đây. Facebook có thể hiển thị thay đổi trên bảng tin."/> :
          <strong>{busy ? 'Đang xử lý' : 'Hoàn tất'} · Đã đổi {Object.values(results).filter(x=>x==='Đã đổi').length}/{plan.length} Page</strong>}
        {plan.map(r=><div key={r.id} className="flex items-center gap-3">
          <img src={r.picture} alt="Ảnh mới" referrerPolicy="no-referrer" className="w-16 h-16 rounded-full object-cover"
            onLoad={()=>setLoaded(prev=>({...prev,[r.id]:'ok'}))}
            onError={()=>setLoaded(prev=>({...prev,[r.id]:'error'}))}/>
          <div><div>{r.name} · {r.pageId}</div>
            {loaded[r.id]==='error' && <Tag color="red">Không tải được ảnh. Kiểm tra lại link.</Tag>}
            {results[r.id] && <Tag color={results[r.id]==='Đã đổi'?'green':'orange'}>{results[r.id]}</Tag>}
          </div>
        </div>)}
      </>}
    </div>
  </Modal>;
}
