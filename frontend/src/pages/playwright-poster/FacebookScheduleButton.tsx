import { useState } from 'react';
import { Alert, App, Button, DatePicker, Input, InputNumber, Modal, Select, Tag } from 'antd';
import { CloudUploadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import api from '../../config/axios';
import type { SocialAccount } from './types';

type Receipt = {
  id: number; pageName: string; pageId: string; remoteId?: string; publishAt: number;
  preview: string; state: 'CONFIRMED' | 'PUBLISHED' | 'UNKNOWN' | 'REJECTED';
};
const url = '/facebook-schedules';
const format = 'DD/MM/YYYY HH:mm';

export default function FacebookScheduleButton({ accounts }: {accounts: SocialAccount[]}) {
  const { message } = App.useApp();
  const [open, show] = useState(false);
  const [busy, lock] = useState(false);
  const [via, select] = useState<number>();
  const [start, setStart] = useState<Dayjs | null>(null);
  const [interval, setIntervalMinutes] = useState(30);
  const [text, edit] = useState('');
  const [photo, setPhoto] = useState('');
  const [notice, report] = useState('');
  const history = useQuery({
    queryKey: ['facebook-schedules'], enabled: open, refetchOnMount: 'always',
    queryFn: async () => (await api.get<Receipt[]>(url)).data,
  });
  const pages = accounts.filter(a => a.platform === 'FACEBOOK_PAGE' && a.accountType === 'PAGE_TOKEN'
    && a.tokenStatus !== 'EXPIRED' && !(a as SocialAccount & {paused?: boolean}).paused);
  const posts = text.split(/^---\s*$/m).map(s => s.trim()).filter(Boolean);
  const last = start?.add((posts.length - 1) * interval, 'minute');
  const valid = pages.some(p => p.id === via) && start && posts.length && interval >= 1 &&
    (!photo.trim() || (posts.length === 1 && /^https:\/\/\S+$/.test(photo.trim())));

  async function send() {
    if (!valid || busy || !start || !last) return;
    if (start.diff(dayjs(), 'second') < 660 || last.isAfter(dayjs().add(75, 'day'))) {
      report('Chọn giờ đầu cách hiện tại ít nhất 11 phút và giờ cuối trong 75 ngày tới.');
      return;
    }
    lock(true);
    let done = 0;
    try {
      for (const body of posts) {
        report('Đang gửi bài ' + (done + 1) + '/' + posts.length + '. Giữ app mở.');
        const { data } = await api.post<Receipt>(url, {
          accountId: via, message: body, photo: photo.trim(),
          publishAt: start.add(done * interval, 'minute').unix(),
        });
        if (data.state !== 'CONFIRMED') {
          report(data.state === 'REJECTED' ? 'Facebook từ chối bài này. Kiểm tra quyền Page, giờ và nội dung.'
            : 'Chưa xác nhận được lịch. Kiểm tra Meta Business Suite trước khi gửi lại.');
          return;
        }
        done++;
        edit(posts.slice(done).join('\n---\n'));
        setStart(start.add(done * interval, 'minute'));
        setPhoto('');
      }
      report('');
      message.success('Facebook đã xác nhận ' + done + ' lịch. Bạn có thể tắt máy cho các bài này.');
    } catch (e: any) {
      report(e.response?.status === 409 ? 'Đã có yêu cầu trùng. Kiểm tra lịch bên dưới.'
        : 'Dừng ở bài ' + (done + 1) + '. Kiểm tra lịch trên Facebook và kết nối Page trước khi gửi lại.');
    } finally {
      lock(false);
      void history.refetch();
    }
  }

  async function check(row: Receipt) {
    lock(true);
    try {
      await api.post(url + '/' + row.id + '/check');
      await history.refetch();
    } catch { message.error('Không kiểm tra được. Xem lịch trong Meta Business Suite.'); }
    finally { lock(false); }
  }

  return <>
    <Button icon={<CloudUploadOutlined />} onClick={() => show(true)}>Hẹn giờ trên Facebook</Button>
    <Modal title="Hẹn giờ trên Facebook" open={open} width={680} centered className="dark-modal"
      onCancel={() => show(false)} closable={!busy} keyboard={!busy} maskClosable={false} footer={null}>
      <div className="flex flex-col gap-3 my-3" style={{maxHeight:'73vh',overflowY:'auto',paddingRight:6}}>
        <Alert type={pages.length ? 'info' : 'warning'} showIcon message={pages.length
          ? 'Soạn riêng cho Fanpage. Giữ app mở đến khi Facebook xác nhận lịch. Các bài trong hàng đợi trên máy vẫn cần máy chạy.'
          : 'Vào Quản lý kết nối → Thêm khác → Kết nối hàng loạt Fanpage (Graph API) để thêm Page có token hợp lệ.'}/>
        <Select disabled={busy} placeholder="Chọn Fanpage Graph API" value={via} onChange={select}
          options={pages.map(p => ({value:p.id,label:p.pageName + ' · ' + p.platformAccountId}))}/>
        <Input.TextArea disabled={busy} rows={4} value={text} onChange={e => edit(e.target.value)}
          placeholder="Nhập nội dung. Để hẹn nhiều bài, ngăn cách các bài bằng một dòng chỉ có ---"/>
        <Input disabled={busy || (posts.length > 1 && !photo)} value={photo} onChange={e => setPhoto(e.target.value)}
          placeholder="Link ảnh HTTPS công khai (tùy chọn, chỉ khi gửi một bài)"/>
        {photo && !/^https:\/\/\S+$/.test(photo.trim()) && <span>Link ảnh phải bắt đầu bằng https://</span>}
        {photo && posts.length > 1 && <span>Xóa link ảnh hoặc chỉ nhập một bài.</span>}
        <span>Giờ trên máy ({Intl.DateTimeFormat().resolvedOptions().timeZone}) · Từ 11 phút đến 75 ngày tới</span>
        <DatePicker disabled={busy} value={start} showTime={{format:'HH:mm'}} format={format}
          placeholder="Chọn giờ đăng đầu tiên" onChange={v => setStart(v?.startOf('minute') ?? null)}/>
        {posts.length > 1 && <div>Giãn cách (phút) <InputNumber disabled={busy} value={interval} min={1} precision={0}
          onChange={v => setIntervalMinutes(v || 1)}/> · Bài cuối {last?.format(format)}</div>}
        {notice && <Alert type={busy ? 'info' : 'warning'} message={notice}/>}
        <Button type="primary" loading={busy} disabled={!valid} onClick={send}>Gửi lịch lên Facebook ({posts.length} bài)</Button>
        <div className="flex justify-between items-center"><strong>Lịch đã gửi gần đây</strong>
          <a href="https://business.facebook.com/latest/planner" target="_blank" rel="noreferrer">Sửa hoặc hủy trong Meta Business Suite</a></div>
        {history.isError && <Alert type="error" message="Không tải được lịch. Kiểm tra đăng nhập và phiên bản máy chủ."/>}
        {history.data?.map(r => {
          const confirmed = r.state === 'CONFIRMED' && r.publishAt > dayjs().unix();
          return <div key={r.id} className="border-t border-slate-500/30 pt-2">
            <div>{dayjs.unix(r.publishAt).format(format)} · {r.pageName || r.pageId}</div>
            <div className="truncate">{r.preview}</div>
            <Tag color={confirmed || r.state === 'PUBLISHED' ? 'green' : 'orange'}>{confirmed ? 'Facebook đã xác nhận lịch'
              : r.state === 'PUBLISHED' ? 'Đã đăng' : r.state === 'REJECTED' ? 'Bị từ chối' : 'Cần kiểm tra'}</Tag>
            {r.remoteId && <Button size="small" disabled={busy} onClick={() => check(r)}>Kiểm tra lại</Button>}
          </div>;
        })}
      </div>
    </Modal>
  </>;
}
