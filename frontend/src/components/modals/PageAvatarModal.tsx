import { useState, useEffect } from 'react';
import { Alert, Button, Checkbox, Input, Modal, Segmented, Tag } from 'antd';
import { AvatarCrop, AvatarDrop, jpeg, readAvatar, type Crop } from './AvatarPicker';
import './PageAvatar.css';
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
  const [crops, setCrops] = useState<Record<number,Crop>>({});
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const rows = selected.map(p => {
    const key = shared ? 0 : p.id;
    return {id:p.id, name:p.pageName || 'Fanpage', pageId:p.platformAccountId,
      crop:crops[key], picture:(links[key] || '').trim()};
  });

  async function pick(files: File[], ids: number[]) {
    if (reading || !files.length) return;
    if (files.length !== ids.length) {
      setError('Đã chọn ' + ids.length + ' vị trí nhưng có ' + files.length + ' ảnh. Chọn đúng số ảnh hoặc thêm từng ảnh.');
      return;
    }
    setError('');
    setReading(true);
    try {
      const next: Record<number,Crop> = {};
      for (const [i,file] of files.entries()) next[ids[i]] = await readAvatar(file);
      setCrops(prev => ({...prev, ...next}));
    } catch (err) {
      setError(err instanceof Error && err.name === 'Error' ? err.message : 'Không đọc được ảnh. Hãy chọn lại file.');
    } finally { setReading(false); }
  }

  const [active, focusPage] = useState<number>();
  const [query, search] = useState('');
  const visible = pages.filter(p=>((p.pageName || '')+' '+p.platformAccountId).toLowerCase().includes(query.toLowerCase().trim()));
  const current = selected.find(p=>p.id===active) || selected[0];
  const key = shared ? 0 : current?.id;
  const missing = rows.filter(r=>!r.crop && !valid(r.picture));
  const toggle = (id:number) => {
    choose(prev=>prev.includes(id) ? prev.filter(x=>x!==id) : [...prev,id]);
    focusPage(id);
    setError('');
  };
  useEffect(()=>{
    if (!editing || reading) return;
    function paste(event: ClipboardEvent) {
      const files = Array.from(event.clipboardData?.files || []);
      if (!files.length) return;
      event.preventDefault();
      if (key == null) return setError('Chọn Page trước khi dán ảnh.');
      void pick(files, !shared && files.length > 1 ? selected.map(p=>p.id) : [key]);
    }
    document.addEventListener('paste',paste);
    return ()=>document.removeEventListener('paste',paste);
  });
  const hint = !selected.length ? 'Chọn ít nhất một Page' : missing.length ?
    (shared ? 'Chọn ảnh hoặc dán link HTTPS' : missing.length+' Page còn thiếu ảnh hợp lệ') :
    rows.length+' Page đã sẵn sàng';

  function review() {
    const common = shared && crops[0] ? jpeg(crops[0]) : '';
    setPlan(rows.map(({crop,...row})=>({...row,picture:common || (crop ? jpeg(crop) : row.picture)})));
    setLoaded({});
    setPhase('review');
  }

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
        if (error.response?.status === 404 || error.response?.status === 405) {
          record(prev=>({...prev,[row.id]:'Máy chủ chưa hỗ trợ đổi avatar.'}));
          setError('Máy chủ chưa có API avatar. Đã dừng gửi các Page còn lại.');
          break;
        }
        if (error.response?.status === 401) result = 'Hãy đăng nhập lại PhuSocial';
        if (error.response?.status === 403) result = 'Kiểm tra quyền và kết nối Page';
        if (error.response?.status === 400) result = 'Ảnh hoặc link không hợp lệ';
      }
      record(prev => ({...prev, [row.id]:result}));
    }
    setPhase('done');
  }

  const allVisible = visible.length>0 && visible.every(p=>chosen.includes(p.id));
  return <Modal open title="Đổi avatar Fanpage" centered width={920} className="av-modal"
    closable={!busy} keyboard={!busy} maskClosable={false} onCancel={close}
    footer={<div className="av-footer"><span className="av-muted">{editing ? hint :
      phase==='review' ? 'Kiểm tra ảnh và ID trước khi xác nhận' : Object.keys(results).length+' / '+plan.length+' Page đã xử lý'}</span>
      <div><Button disabled={busy} onClick={phase==='review'?()=>setPhase('edit'):close}>{phase==='review'?'Quay lại':'Đóng'}</Button>
      {editing && <Button type="primary" disabled={reading || !rows.length || !!missing.length}
        onClick={()=>{setError('');review();}}>Xem trước ({rows.length})</Button>}
      {phase==='review' && <Button type="primary" disabled={plan.some(r=>loaded[r.id]!=='ok')} onClick={send}>
          Xác nhận đổi avatar cho {plan.length} Page</Button>}</div>
    </div>}>
    <div className="av-body">
      {editing ? !pages.length ? <Alert type="warning" message="Vào Thêm khác → Kết nối hàng loạt Fanpage (Graph API) để thêm Page có token hợp lệ."/> :
      <div className="av-grid">
        <section className="av-list">
          <div className="av-between"><strong>Chọn Fanpage</strong><span className="av-muted">{selected.length} / {pages.length} đã chọn</span></div>
          <Input placeholder="Tìm tên hoặc ID Page" value={query} onChange={e=>search(e.target.value)} allowClear/>
          <Checkbox disabled={reading || !visible.length} checked={allVisible} indeterminate={!allVisible && visible.some(p=>chosen.includes(p.id))}
            onChange={e=>choose(e.target.checked ? Array.from(new Set([...chosen,...visible.map(p=>p.id)])) : chosen.filter(id=>!visible.some(p=>p.id===id)))}>
            {query?'Chọn kết quả':'Chọn tất cả'} ({visible.length})
          </Checkbox>
          <div className="av-pages">
            {!visible.length && <span>Không tìm thấy Page.</span>}
            {visible.map(p=><div key={p.id} className={'av-row'+(chosen.includes(p.id) && (shared || current?.id===p.id)?' active':'')}>
              <Checkbox aria-label={'Chọn '+p.platformAccountId} disabled={reading} checked={chosen.includes(p.id)} onChange={()=>toggle(p.id)}/>
              <button type="button" disabled={reading} onClick={()=>shared || !chosen.includes(p.id)?toggle(p.id):focusPage(p.id)}>
                <strong title={p.pageName}>{p.pageName}</strong><small>{p.platformAccountId}</small>
              </button>
              {!shared && chosen.includes(p.id) && <span className="av-muted">{crops[p.id] || valid(links[p.id])?'✓ Có ảnh':'Chưa có'}</span>}
            </div>)}
          </div>
        </section>
        <section className="av-editor">
          <Segmented block disabled={reading} value={shared?'one':'many'} onChange={v=>{setShared(v==='one');setError('');}}
            options={[{label:'Dùng chung một ảnh',value:'one'},{label:'Ảnh riêng từng Page',value:'many'}]}/>
          {!shared && selected.length>1 && <>
            <AvatarDrop multiple disabled={reading} pick={files=>pick(files,selected.map(p=>p.id))}/>
            <span className="av-muted">Chọn {selected.length} ảnh theo thứ tự danh sách, kể cả Page bị ẩn khi tìm kiếm. Bấm tên Page để chỉnh riêng.</span>
          </>}
          {error && <div role="alert" className="av-error">{error}</div>}
          {reading && <span>Đang đọc ảnh…</span>}
          {!shared && (current ? <strong>{current.pageName} · {current.platformAccountId}</strong> : <div>Chọn Page để thêm ảnh riêng.</div>)}
          {key!=null && <>
            {crops[key] && <AvatarCrop crop={crops[key]} update={value=>setCrops(prev=>({...prev,[key]:value}))}/>}
            <AvatarDrop disabled={reading} pick={files=>pick(files,[key])}/>
            {crops[key] ? <Button onClick={()=>setCrops(prev=>{const next={...prev};delete next[key];return next;})}>Bỏ ảnh / dùng link</Button> :
            <Input aria-label="Link ảnh" placeholder="Hoặc dán link https://…/anh.jpg" value={links[key] || ''}
              onChange={e=>setLinks({...links,[key]:e.target.value})} allowClear/>}
            {!crops[key] && links[key] && !valid(links[key]) && <span className="av-error">Cần link HTTPS trực tiếp đến ảnh.</span>}
            <span className="av-muted">JPG, PNG hoặc WebP · Tối đa 15 MB mỗi ảnh</span>
          </>}
        </section>
      </div> : <>
        {error && <div role="alert" className="av-error">{error}</div>}
        {phase==='review' ? <Alert type="warning" message="Xác nhận sẽ đổi ảnh đại diện công khai. Facebook có thể hiển thị thay đổi trên bảng tin."/> :
          <strong>{busy?'Đang xử lý':'Đã xử lý'} · Đã đổi {Object.values(results).filter(x=>x==='Đã đổi').length}/{plan.length} Page</strong>}
        {plan.map(r=><div key={r.id} className="av-review">
          <img src={r.picture} alt="Ảnh mới" referrerPolicy="no-referrer"
            onLoad={()=>setLoaded(prev=>({...prev,[r.id]:'ok'}))}
            onError={()=>setLoaded(prev=>({...prev,[r.id]:'error'}))}/>
          <div><strong>{r.name}</strong><div className="av-muted">{r.pageId}</div>
            {loaded[r.id]==='error' && <Tag color="red">Không tải được ảnh. Kiểm tra lại link.</Tag>}
            {results[r.id] && <Tag color={results[r.id]==='Đã đổi'?'green':'orange'}>{results[r.id]}</Tag>}
          </div>
        </div>)}
      </>}
    </div>
  </Modal>;
}
