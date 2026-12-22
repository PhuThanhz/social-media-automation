import { useMemo, useState } from 'react';
import { App, Button, Input, Modal, Select, Table } from 'antd';
import { LinkOutlined, SearchOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import api from '../../config/axios';
import MediaThumb from './MediaThumb';
import AppTabs from '../../components/common/AppTabs';

/**
 * Chọn video từ các bài tool đã đăng (Đăng tự động…) để làm Story — mặc định đăng lên ĐÚNG page đã đăng bài đó.
 * Cùng 1 video được 1 page đăng vào nhiều nhóm → gộp thành 1 dòng.
 */

interface QueuePost {
  id: number;
  title?: string;
  content?: string;
  mediaUrls?: string;
  status: string;
  postType?: string;
  publishedAt?: string;
  targetFanpageId?: string;
  targetGroupNames?: string;
  originalUrl?: string;
}

export interface PickedRow {
  key: string;
  postId: number;
  pid: string;
  pageValue: number;
  pageName: string;
  video: string;
  text: string;
  publishedAt: string;
  groups: number;
  wall: boolean;
  originalUrl?: string;
}

const VIDEO_RE = /\.(mp4|mov|webm)(\?|$)|\/o1\/v\/|\/v\/t16\/|\/m84\/|\/m86\/|video/i;

interface Props {
  open: boolean;
  onClose: () => void;
  pageByPid: Map<string, { value: number; name: string; graph: boolean }>;
  /** thêm video vào danh sách chung + chọn các page của bài */
  onAdd: (rows: PickedRow[]) => void;
  /** đăng ngay: mỗi video lên đúng page của nó (giờ/khoảng cách lấy theo form) */
  timing: { startAt: string | null; gapMinutes: number };
}

type Range = '1' | '3' | '7';

/** Link video Threads/Instagram (fbcdn) hết hạn sau ~1 ngày → bài cũ hơn 12 giờ thì cào lại link mới từ bài nguồn. */
const STALE_HOURS = 12;
const isStale = (r: PickedRow) => !!r.publishedAt && dayjs().diff(dayjs(r.publishedAt), 'hour') >= STALE_HOURS;

async function freshVideo(r: PickedRow): Promise<string | null> {
  if (!isStale(r)) return r.video;
  if (!r.originalUrl) return null;
  try {
    const item = (await api.post('/queue/preview-url', { url: r.originalUrl }, { timeout: 120000 })).data?.item;
    const urls: string[] = item?.mediaUrls || [];
    const kinds: string[] = item?.mediaKinds || [];
    return urls.find((u, i) => kinds[i] === 'video' || VIDEO_RE.test(u)) || null;
  } catch {
    return null;
  }
}

/** Cào lại song song 2 bài một lúc; bài không lấy được video thì bỏ ra. */
async function refreshRows(rows: PickedRow[]): Promise<{ ok: PickedRow[]; failed: PickedRow[] }> {
  const ok: PickedRow[] = [];
  const failed: PickedRow[] = [];
  const queue = [...rows];
  await Promise.all([0, 1].map(async () => {
    for (let r = queue.shift(); r; r = queue.shift()) {
      const v = await freshVideo(r);
      if (v) ok.push({ ...r, video: v }); else failed.push(r);
    }
  }));
  const order = new Map(rows.map((r, i) => [r.key, i]));
  ok.sort((a, b) => order.get(a.key)! - order.get(b.key)!);
  return { ok, failed };
}

export default function FromPostsModal({ open, onClose, pageByPid, onAdd, timing }: Props) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [days, setDays] = useState<Range>('1');
  const [pageFilter, setPageFilter] = useState<string | undefined>();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [posting, setPosting] = useState(false);
  const [adding, setAdding] = useState(false);

  const { data = [], isFetching } = useQuery({
    queryKey: ['storyFromPosts', days],
    enabled: open,
    queryFn: async () => (await api.get('/queue/recent', { params: { days, excludeType: 'STORY' } })).data as QueuePost[],
  });

  const rows = useMemo(() => {
    const map = new Map<string, PickedRow>();
    for (const p of data) {
      if (p.status !== 'PUBLISHED' && p.status !== 'WARNING') continue;
      const pid = (p.targetFanpageId || '').split(':')[0];
      const page = pageByPid.get(pid);
      if (!page) continue; // nick cá nhân / page không còn kết nối
      const video = (p.mediaUrls || '').split(',').map((u) => u.trim()).find((u) => VIDEO_RE.test(u));
      if (!video) continue;
      const key = `${pid}|${video}`;
      const inGroup = !!(p.targetGroupNames && p.targetGroupNames.trim());
      const prev = map.get(key);
      if (prev) {
        if (inGroup) prev.groups += 1; else prev.wall = true;
        if ((p.publishedAt || '') > prev.publishedAt) prev.publishedAt = p.publishedAt || prev.publishedAt;
        continue;
      }
      map.set(key, {
        key, postId: p.id, pid, pageValue: page.value, pageName: page.name, video,
        text: (p.title || p.content || '').replace(/\s+/g, ' ').trim(),
        publishedAt: p.publishedAt || '', groups: inGroup ? 1 : 0, wall: !inGroup, originalUrl: p.originalUrl,
      });
    }
    const q = search.trim().toLowerCase();
    return [...map.values()]
      .filter((r) => !pageFilter || r.pid === pageFilter)
      .filter((r) => !q || r.text.toLowerCase().includes(q))
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  }, [data, pageByPid, pageFilter, search]);

  const pages = useMemo(() => [...new Map(rows.map((r) => [r.pid, r.pageName])).entries()], [rows]);
  const picked = rows.filter((r) => selected.includes(r.key));

  const refreshPicked = async () => {
    const stale = picked.filter(isStale).length;
    const hide = stale ? message.loading(`Đang lấy lại link video mới cho ${stale} bài cũ…`, 0) : null;
    const res = await refreshRows(picked);
    hide?.();
    if (res.failed.length) message.warning(`${res.failed.length} bài cũ không lấy lại được video (bài nguồn bị xoá hoặc riêng tư) — đã bỏ qua`);
    return res.ok;
  };

  const addToForm = async () => {
    setAdding(true);
    try {
      const rows = await refreshPicked();
      if (rows.length) { onAdd(rows); setSelected([]); onClose(); }
    } finally {
      setAdding(false);
    }
  };

  const postEachToOwnPage = async () => {
    setPosting(true);
    let ok = 0;
    const ready = await refreshPicked();
    const perPage = new Map<number, number>();
    const base = timing.startAt ? dayjs(timing.startAt) : dayjs();
    try {
      for (const r of ready) {
        const i = perPage.get(r.pageValue) || 0;
        perPage.set(r.pageValue, i + 1);
        const at = i === 0 && !timing.startAt ? null : base.add(i * timing.gapMinutes, 'minute').format('YYYY-MM-DDTHH:mm:ss');
        await api.post('/queue/stories', { connectionIds: [r.pageValue], mediaUrls: [r.video], startAt: at, gapMinutes: 0 });
        ok += 1;
      }
      if (ok) message.success(`Đã xếp ${ok} story, mỗi video lên đúng page đã đăng bài`);
      queryClient.invalidateQueries({ queryKey: ['storyHistory'] });
      setSelected([]);
      onClose();
    } catch (e: any) {
      message.error(`Đã xếp ${ok}/${ready.length} story — lỗi: ${e?.response?.data?.message || 'không xếp được'}`);
    } finally {
      setPosting(false);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      width={980}
      title="Lấy video từ bài đã đăng"
      destroyOnHidden
      footer={(
        <div className="ps-modal-foot">
          <span className="pm-muted">{picked.length > 0 ? `Đã chọn ${picked.length} video · ${new Set(picked.map((r) => r.pid)).size} page` : 'Chọn video muốn làm story'}</span>
          <Button disabled={picked.length === 0 || posting} loading={adding} onClick={addToForm}>
            Thêm vào danh sách
          </Button>
          <Button type="primary" disabled={picked.length === 0 || adding} loading={posting} onClick={postEachToOwnPage}>
            {timing.startAt ? 'Hẹn giờ' : 'Đăng'} story lên đúng page ({picked.length})
          </Button>
        </div>
      )}
    >
      <div className="ps-modal-toolbar">
        <Input prefix={<SearchOutlined />} placeholder="Tìm theo nội dung bài…" value={search} onChange={(e) => setSearch(e.target.value)} allowClear style={{ width: 260 }} />
        <Select allowClear placeholder="Tất cả page" value={pageFilter} onChange={setPageFilter} style={{ width: 220 }}
          options={pages.map(([id, name]) => ({ value: id, label: name }))} />
        <AppTabs<Range> className="cb-tabs" ariaLabel="Khoảng thời gian" value={days} onChange={setDays}
          items={[{ value: '1', label: '24 giờ' }, { value: '3', label: '3 ngày' }, { value: '7', label: '7 ngày' }]} />
      </div>
      <Table<PickedRow>
        rowKey="key"
        size="small"
        loading={isFetching}
        dataSource={rows}
        rowSelection={{ selectedRowKeys: selected, onChange: (keys) => setSelected(keys as string[]) }}
        onRow={(r) => ({ onClick: () => setSelected((s) => (s.includes(r.key) ? s.filter((k) => k !== r.key) : [...s, r.key])), style: { cursor: 'pointer' } })}
        pagination={rows.length > 8 ? { pageSize: 8, size: 'small', showSizeChanger: false } : false}
        scroll={{ y: 460 }}
        locale={{ emptyText: <div className="cb-empty">Không có bài video nào đã đăng trong khoảng này.</div> }}
        columns={[
          { title: '', key: 'm', width: 64, render: (_: unknown, r) => (
            <div className="ps-thumb ps-thumb-sm">
              {isStale(r) ? <span className="ps-thumb-fail">{r.originalUrl ? 'Lấy lại khi chọn' : 'Link hết hạn'}</span> : <MediaThumb url={r.video} video />}
            </div>
          ) },
          {
            title: 'Bài', key: 't', render: (_: unknown, r) => (
              <div className="pm-comment">
                <span className="pm-comment-msg ps-clamp">{r.text || <span className="pm-muted">(không có chữ)</span>}</span>
                {r.originalUrl && <a href={r.originalUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="pm-muted"><LinkOutlined /> nguồn</a>}
              </div>
            ),
          },
          { title: 'Page', key: 'p', width: 170, render: (_: unknown, r) => <span>{r.pageName}</span> },
          {
            title: 'Đã đăng', key: 'w', width: 150, render: (_: unknown, r) => (
              <span className="pm-graph-label">
                {[r.wall ? 'tường' : null, r.groups ? `${r.groups} nhóm` : null].filter(Boolean).join(' + ')}
                <br />{r.publishedAt ? dayjs(r.publishedAt).format('HH:mm DD/MM') : ''}
              </span>
            ),
          },
        ]}
      />
    </Modal>
  );
}
