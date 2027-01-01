import { useMemo, useState, type ReactNode } from 'react';
import { Alert, App, Button, Card, DatePicker, Dropdown, Input, Modal, Pagination, Select, Table, type TableColumnsType } from 'antd';
import {
  CheckCircleOutlined, ClearOutlined, DeleteOutlined, EditOutlined, EyeOutlined, FileTextOutlined, HistoryOutlined,
  LinkOutlined, MoreOutlined, PictureOutlined, PlusOutlined, RedoOutlined, ReloadOutlined, SearchOutlined, SettingOutlined, TeamOutlined,
  ThunderboltOutlined, VideoCameraOutlined,
} from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import api from '../../config/axios';
import PostDetailModal, { type PostQueueItem } from '../../components/modals/PostDetailModal';
import { stripVietnameseAccents } from '../playwright-poster/shared';
import {
  apiError, boardStatus, cleanPageName, EMPTY_STAT, isReady, mediaSrc, shortTime,
  type BoardStatus, type GraphPage, type GraphReceipt, type PageStat,
} from './scheduleStats';

type Row = GraphReceipt & { status: BoardStatus; page: string };
type GroupRow = { group: true; key: string; status: BoardStatus; label: string; count: number };
type Detail = { message?: string | null; media: string[]; permalink?: string; warning?: string };
type PageRow = { id: number; name: string; ready: boolean } & PageStat;
type PageChip = 'ALL' | 'EMPTY' | 'ERROR' | 'LOST';
type DayFilter = 'ALL' | 'TODAY' | 'TOMORROW' | 'NEXT7' | 'YESTERDAY' | 'LAST7';

interface Props {
  pages: GraphPage[];
  rows: GraphReceipt[];
  stats: Map<number, PageStat>;
  loading: boolean;
  error: boolean;
  fetching: boolean;
  onRefresh: () => void;
  status: BoardStatus | 'ALL';
  onStatusChange: (s: BoardStatus | 'ALL') => void;
  pageFilter: number | 'ALL';
  onPageFilterChange: (id: number | 'ALL') => void;
  onCompose: (accountId: number) => void;
  onConnect: () => void;
}

const LABEL: Record<BoardStatus, string> = { UPCOMING: 'Chờ đăng', POSTING: 'Đang đăng', PUBLISHED: 'Đã đăng', REVIEW: 'Chưa xác nhận', REJECTED: 'Lỗi đăng' };
const TONE: Record<BoardStatus, string> = { UPCOMING: 'pending', POSTING: 'live', PUBLISHED: 'ok', REVIEW: 'warn', REJECTED: 'error' };
const ROW_CLASS: Record<BoardStatus, string> = { UPCOMING: 'pending', POSTING: 'processing', PUBLISHED: 'published', REVIEW: 'needs_review', REJECTED: 'failed' };
const RANK: Record<BoardStatus, number> = { POSTING: 0, UPCOMING: 1, REJECTED: 2, REVIEW: 3, PUBLISHED: 4 };
const QUEUE_STATUS: Record<BoardStatus, PostQueueItem['status']> = { UPCOMING: 'PENDING', POSTING: 'PROCESSING', PUBLISHED: 'PUBLISHED', REVIEW: 'NEEDS_REVIEW', REJECTED: 'FAILED' };
const DAYS: Record<Exclude<DayFilter, 'ALL'>, [number, number]> = { TODAY: [0, 0], TOMORROW: [1, 1], NEXT7: [0, 6], YESTERDAY: [-1, -1], LAST7: [-6, 0] };
const URL_BASE = '/facebook-schedules';
const PAGE_SIZE = 20;
const num = (n: number) => n.toLocaleString('vi-VN');
const isVideo = (r: GraphReceipt) => r.kind === 'VIDEO';
const plain = (s: string) => stripVietnameseAccents(s.toLowerCase());

const dayLabel = (unix: number) => {
  const diff = dayjs.unix(unix).startOf('day').diff(dayjs().startOf('day'), 'day');
  return diff === 0 ? 'Hôm nay' : diff === 1 ? 'Ngày mai' : diff === -1 ? 'Hôm qua' : dayjs.unix(unix).format('DD/MM/YYYY');
};

function Thumb({ row }: { row: GraphReceipt }) {
  const [broken, setBroken] = useState(false);
  const icon = isVideo(row) ? <VideoCameraOutlined /> : row.mediaCount ? <PictureOutlined /> : <FileTextOutlined />;
  return (
    <span className="gp-thumb">
      {!row.thumb || broken ? icon : isVideo(row)
        ? <video src={mediaSrc(row.thumb)} muted preload="metadata" onError={() => setBroken(true)} />
        : <img src={mediaSrc(row.thumb)} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />}
    </span>
  );
}

/** Hàng đợi và lịch sử của các bài gửi bằng Graph API: số theo từng Trang ở trên, từng bài ở dưới. */
export default function ScheduleBoard({
  pages, rows, stats, loading, error, fetching, onRefresh, status, onStatusChange, pageFilter, onPageFilterChange, onCompose, onConnect,
}: Props) {
  const { message, modal } = App.useApp();
  const queryClient = useQueryClient();
  const [view, setView] = useState<'CARD' | 'TABLE' | null>(() => localStorage.getItem('graph_pages_view') as 'CARD' | 'TABLE' | null);
  const [pageSearch, setPageSearch] = useState('');
  const [chip, setChip] = useState<PageChip>('ALL');
  const [cardPage, setCardPage] = useState(1);
  const [format, setFormat] = useState<'ALL' | 'VIDEO' | 'IMAGE' | 'TEXT'>('ALL');
  const [day, setDay] = useState<DayFilter>('ALL');
  const [search, setSearch] = useState('');
  const [paging, setPaging] = useState({ key: '', page: 1, size: PAGE_SIZE });
  const [selected, setSelected] = useState<number[]>([]);
  const [busyIds, setBusyIds] = useState<Set<number>>(new Set());
  const [bulk, setBulk] = useState('');
  const [detail, setDetail] = useState<{ row: Row; data?: Detail } | null>(null);
  const [edit, setEdit] = useState<{ row: Row; text: string; original: string; at: Dayjs | null; media: string[]; loading: boolean; saving?: boolean; warning?: string } | null>(null);

  const pageRows = useMemo<PageRow[]>(() => pages.map((p) => ({
    id: p.id, name: cleanPageName(p.pageName, p.platformAccountId), ready: isReady(p), ...(stats.get(p.id) || EMPTY_STAT),
  })), [pages, stats]);
  const inChip = (p: PageRow, c: PageChip) => (c === 'EMPTY' ? p.ready && !p.today && !p.later : c === 'ERROR' ? p.failed > 0 || p.review > 0 : c === 'LOST' ? !p.ready : p.ready);
  const shownPages = pageRows.filter((p) => inChip(p, chip) && (!pageSearch.trim() || plain(p.name).includes(plain(pageSearch.trim()))))
    .sort((a, b) => b.today + b.later - a.today - a.later || a.name.localeCompare(b.name, 'vi'));
  const mode = view ?? (pages.length > 12 ? 'TABLE' : 'CARD');
  const sum = pageRows.reduce((s, p) => ({ done: s.done + p.done, today: s.today + p.today, later: s.later + p.later, failed: s.failed + p.failed }), { done: 0, today: 0, later: 0, failed: 0 });
  const cardsAt = Math.min(cardPage, Math.max(1, Math.ceil(shownPages.length / 24)));

  const all = useMemo<Row[]>(() => {
    const now = dayjs().unix();
    const names = new Map(pages.map((p) => [p.id, p.pageName]));
    return rows.map((r) => ({ ...r, status: boardStatus(r, now), page: cleanPageName(names.get(r.accountId) || r.pageName, r.pageId) }));
  }, [rows, pages]);
  // Số trên các tab tính theo mọi bộ lọc khác, để bấm tab nào ra đúng số đó
  const scoped = useMemo(() => {
    const q = plain(search.trim());
    const range = day === 'ALL' ? null : DAYS[day];
    const from = range ? dayjs().startOf('day').add(range[0], 'day').unix() : 0;
    const to = range ? dayjs().endOf('day').add(range[1], 'day').unix() : Infinity;
    return all.filter((r) => (pageFilter === 'ALL' || r.accountId === pageFilter)
      && (format === 'ALL' || (format === 'VIDEO' ? isVideo(r) : format === 'IMAGE' ? !isVideo(r) && !!r.mediaCount : !isVideo(r) && !r.mediaCount))
      && r.publishAt >= from && r.publishAt <= to
      && (!q || plain(`${r.preview} ${r.page} ${r.id} ${r.remoteId || ''}`).includes(q)));
  }, [all, pageFilter, format, day, search]);
  const count = (s: BoardStatus) => scoped.filter((r) => r.status === s).length;
  const posts = useMemo(() => {
    const dayOf = (r: Row) => dayjs.unix(r.publishAt).startOf('day').unix();
    return scoped.filter((r) => status === 'ALL' || r.status === status).sort((a, b) => {
      const ahead = (r: Row) => (r.status === 'POSTING' ? 0 : r.status === 'UPCOMING' ? 1 : 2);
      if (ahead(a) !== ahead(b)) return ahead(a) - ahead(b);
      if (ahead(a) < 2) return a.publishAt - b.publishAt || a.id - b.id;
      return dayOf(b) - dayOf(a) || RANK[a.status] - RANK[b.status] || b.publishAt - a.publishAt || b.id - a.id;
    });
  }, [scoped, status]);

  const filterKey = [status, pageFilter, format, day, search].join('|');
  const current = Math.min(paging.key === filterKey ? paging.page : 1, Math.max(1, Math.ceil(posts.length / paging.size)));
  const tableRows = useMemo(() => {
    const groupOf = (r: Row) => `${r.status}:${dayjs.unix(r.publishAt).format('YYYYMMDD')}`;
    const counts = new Map<string, number>();
    posts.forEach((r) => counts.set(groupOf(r), (counts.get(groupOf(r)) || 0) + 1));
    const out: Array<Row | GroupRow> = [];
    let prev = '';
    posts.slice((current - 1) * paging.size, current * paging.size).forEach((r) => {
      const k = groupOf(r);
      if (k !== prev) out.push({ group: true, key: `g:${k}`, status: r.status, label: `${LABEL[r.status]} · ${dayLabel(r.publishAt)}`, count: counts.get(k) || 0 });
      prev = k;
      out.push(r);
    });
    return out;
  }, [posts, current, paging.size]);

  const reload = () => {
    onRefresh();
    void queryClient.invalidateQueries({ queryKey: ['postCalendar'] });
  };
  /** Chạy một việc trên một bài: khoá nút của bài đó, báo kết quả, tải lại danh sách. */
  async function act(row: Row, work: () => Promise<unknown>, done: string, fail: string) {
    setBusyIds((s) => new Set(s).add(row.id));
    try {
      await work();
      message.success(done);
      reload();
      return true;
    } catch (e) {
      message.error(apiError(e, fail));
      reload();
      return false;
    } finally {
      setBusyIds((s) => { const n = new Set(s); n.delete(row.id); return n; });
    }
  }
  const loadDetail = async (row: Row) => (await api.get<Detail>(`${URL_BASE}/${row.id}/detail`)).data;
  const check = (row: Row) => act(row, () => api.post(`${URL_BASE}/${row.id}/check`), 'Đã cập nhật trạng thái từ Facebook', 'Không kiểm tra được bài này trên Facebook');

  const openDetail = (row: Row) => {
    setDetail({ row });
    loadDetail(row).then((data) => setDetail((d) => (d?.row.id === row.id ? { row, data } : d)))
      .catch((e) => message.warning(apiError(e, 'Chưa tải được nội dung đầy đủ')));
  };
  const openEdit = async (row: Row) => {
    const again = row.status === 'REJECTED';
    setDetail(null);
    setEdit({ row, text: '', original: '', at: again ? dayjs().add(20, 'minute').startOf('minute') : dayjs.unix(row.publishAt), media: [], loading: true });
    try {
      const data = await loadDetail(row);
      if (data.message == null || (again && !!row.mediaCount && !data.media.length)) {
        setEdit(null);
        message.warning(again ? 'Bài này gửi trước khi có lưu nội dung, hãy soạn lại ở tab Soạn bài' : data.warning || 'Không đọc được nội dung bài này');
        return;
      }
      setEdit((e) => (e?.row.id === row.id ? { ...e, text: data.message!, original: data.message!, media: data.media, loading: false, warning: data.warning } : e));
    } catch (e) {
      setEdit(null);
      message.error(apiError(e, 'Không tải được nội dung bài'));
    }
  };
  const saveEdit = async () => {
    if (!edit?.at) return;
    const { row, text, original, at, media } = edit;
    setEdit({ ...edit, saving: true });
    const ok = row.status === 'REJECTED'
      ? await act(row, async () => {
        const { data } = await api.post<GraphReceipt>(URL_BASE, {
          accountId: row.accountId, message: text, publishAt: at.unix(), media: media.map((url) => ({ url, kind: isVideo(row) ? 'video' : 'image' })),
        }, { timeout: 600000 });
        if (data.state === 'REJECTED') throw { response: { data: { message: data.detail || 'Facebook từ chối' } } };
        // Lịch mới đã có, dòng lỗi cũ không còn cần
        await api.delete(`${URL_BASE}/${row.id}`, { params: { onlyList: true } }).catch(() => undefined);
      }, 'Đã hẹn lại bài', 'Không hẹn lại được')
      : await act(row, () => api.patch(`${URL_BASE}/${row.id}`, {
        ...(text !== original ? { message: text } : {}), ...(at.unix() !== row.publishAt ? { publishAt: at.unix() } : {}),
      }), 'Facebook đã nhận thay đổi', 'Không sửa được bài này');
    setEdit((e) => (ok ? null : e && { ...e, saving: false }));
  };
  const publishNow = (row: Row) => modal.confirm({
    title: 'Đăng bài này ngay?', content: `Bài lên Trang ${row.page} ngay, không chờ tới ${shortTime(row.publishAt)}.`, okText: 'Đăng ngay', cancelText: 'Huỷ',
    onOk: async () => { await act(row, () => api.post(`${URL_BASE}/${row.id}/publish-now`), 'Bài đã lên Facebook', 'Không đăng ngay được'); },
  });
  const dropFromList = (row: Row) => act(row, () => api.delete(`${URL_BASE}/${row.id}`, { params: { onlyList: true } }), 'Đã bỏ khỏi danh sách', 'Không bỏ được');
  const remove = (row: Row) => {
    const waiting = row.status === 'UPCOMING';
    modal.confirm({
      title: waiting ? 'Xoá bài đang chờ?' : 'Bỏ bài khỏi danh sách?',
      content: waiting ? 'Bài bị xoá cả trên Facebook và sẽ không đăng nữa. Không khôi phục được.' : 'Chỉ bỏ dòng này ở đây. Bài đã lên Facebook thì vẫn còn trên Trang.',
      okText: waiting ? 'Xoá bài' : 'Bỏ khỏi danh sách', okButtonProps: { danger: true }, cancelText: 'Huỷ',
      onOk: async () => {
        setDetail(null);
        try {
          await api.delete(`${URL_BASE}/${row.id}`);
          message.success(waiting ? 'Đã xoá bài trên Facebook' : 'Đã bỏ khỏi danh sách');
        } catch (e) {
          const reason = apiError(e, 'Không xoá được');
          if (!waiting || !(e as { response?: { data?: { message?: string } } }).response?.data?.message) message.error(reason);
          else modal.confirm({
            title: 'Chưa xoá được trên Facebook', content: `${reason}. Nếu chỉ bỏ khỏi danh sách, bài vẫn có thể tự đăng đúng giờ.`,
            okText: 'Chỉ bỏ khỏi danh sách', cancelText: 'Giữ lại', onOk: async () => { await dropFromList(row); },
          });
        }
        reload();
      },
    });
  };

  const picked = all.filter((r) => selected.includes(r.id));
  const runBulk = async (label: string, list: Row[], work: (r: Row) => Promise<unknown>) => {
    let done = 0;
    let failed = 0;
    let reason = '';
    const queue = [...list];
    setBulk(`${label} 0/${list.length}`);
    await Promise.all([1, 2, 3].map(async () => {
      for (let r = queue.shift(); r; r = queue.shift()) {
        try { await work(r); } catch (e) { failed += 1; reason = apiError(e, 'Lỗi không rõ'); }
        done += 1;
        setBulk(`${label} ${done}/${list.length}`);
      }
    }));
    setBulk('');
    setSelected([]);
    reload();
    if (failed) message.warning(`Xong ${done - failed}/${list.length} bài, ${failed} bài lỗi: ${reason}`);
    else message.success(`Xong ${done} bài`);
  };
  const bulkDelete = () => {
    const waiting = picked.filter((r) => r.status === 'UPCOMING').length;
    modal.confirm({
      title: `Xoá ${picked.length} bài đã chọn?`,
      content: waiting ? `${waiting} bài đang chờ bị xoá cả trên Facebook và sẽ không đăng nữa. Bài đã qua giờ chỉ bỏ khỏi danh sách.` : 'Chỉ bỏ khỏi danh sách, bài đã lên Facebook vẫn còn.',
      okText: 'Xoá', okButtonProps: { danger: true }, cancelText: 'Huỷ',
      onOk: () => { void runBulk('Đang xoá', picked, (r) => api.delete(`${URL_BASE}/${r.id}`)); },
    });
  };

  const pickPage = (id: number, next?: BoardStatus | 'ALL') => {
    onPageFilterChange(next === undefined && pageFilter === id ? 'ALL' : id);
    if (next) onStatusChange(next);
  };
  const cell = (value: number, tone: string, id: number, to: BoardStatus): ReactNode => (value
    ? <button type="button" className={`gp-num is-${tone}`} onClick={(e) => { e.stopPropagation(); pickPage(id, to); }}>{num(value)}</button>
    : <span className="gp-num is-zero">0</span>);
  const pageColumns: TableColumnsType<PageRow> = [
    { title: 'Trang', dataIndex: 'name', width: 220, ellipsis: true, sorter: (a, b) => a.name.localeCompare(b.name, 'vi'), render: (v: string, p) => <span className="gp-page-name" title={v}>{v}{!p.ready && <em>Mất kết nối</em>}</span> },
    { title: 'Đã đăng nay', dataIndex: 'done', width: 140, align: 'right', sorter: (a, b) => a.done - b.done, render: (v: number, p) => cell(v, 'ok', p.id, 'PUBLISHED') },
    { title: 'Còn chờ nay', dataIndex: 'today', width: 140, align: 'right', sorter: (a, b) => a.today - b.today, render: (v: number, p) => cell(v, 'pending', p.id, 'UPCOMING') },
    { title: 'Hẹn ngày sau', dataIndex: 'later', width: 145, align: 'right', sorter: (a, b) => a.later - b.later, render: (v: number, p) => cell(v, 'pending', p.id, 'UPCOMING') },
    { title: 'Lỗi', dataIndex: 'failed', width: 80, align: 'right', sorter: (a, b) => a.failed - b.failed, render: (v: number, p) => cell(v, 'error', p.id, 'REJECTED') },
    { title: 'Bài kế tiếp', dataIndex: 'next', width: 130, align: 'right', sorter: (a, b) => (a.next || Infinity) - (b.next || Infinity), render: (v: number, p) => (p.posting ? <span className="gp-live">Đang đăng</span> : v ? shortTime(v) : '') },
    { title: 'Có bài tới', dataIndex: 'last', width: 130, align: 'right', sorter: (a, b) => a.last - b.last, render: (v: number) => (v ? shortTime(v) : <span className="gp-warn">Hết bài</span>) },
    { title: '', key: 'go', width: 125, align: 'right', render: (_, p) => (p.ready
      ? <Button size="small" icon={<PlusOutlined />} onClick={(e) => { e.stopPropagation(); onCompose(p.id); }}>Soạn bài</Button>
      : <Button size="small" icon={<SettingOutlined />} onClick={(e) => { e.stopPropagation(); onConnect(); }}>Kết nối</Button>) },
  ];

  const postColumns: TableColumnsType<Row | GroupRow> = [
    {
      title: 'Giờ đăng', key: 'time', width: 110,
      onCell: (r) => ('group' in r ? { colSpan: 3 } : {}),
      render: (_, r) => ('group' in r
        ? <div className="qt-group"><b>{r.label}</b><span>{num(r.count)} bài</span></div>
        : <span className={`qt-time is-${TONE[r.status]}`}><i /><b>{dayjs.unix(r.publishAt).format('HH:mm')}</b></span>),
    },
    {
      title: 'Bài viết', key: 'post',
      onCell: (r) => ('group' in r ? { colSpan: 0 } : {}),
      render: (_, r) => ('group' in r ? null : (
        <div className="gp-post">
          <button type="button" className="gp-thumb-btn" onClick={() => openDetail(r)} aria-label="Xem chi tiết"><Thumb row={r} /></button>
          <div className="gp-post-body">
            <button type="button" className="gp-post-title" title={r.preview} onClick={() => openDetail(r)}>{r.preview || 'Bài không có chữ'}</button>
            <div className="qr-meta">
              <button type="button" className={`qr-meta-link qr-page${pageFilter === r.accountId ? ' is-active' : ''}`} onClick={() => pickPage(r.accountId)}>{r.page}</button>
              <span className="qr-meta-text">{isVideo(r) ? 'Video' : r.mediaCount ? `${r.mediaCount} ảnh` : 'Chỉ chữ'}</span>
            </div>
            {r.status === 'REJECTED' && r.detail && <div className="qt-line is-error" title={r.detail}>{r.detail}</div>}
          </div>
        </div>
      )),
    },
    {
      title: '', key: 'actions', width: 230, align: 'right',
      onCell: (r) => ('group' in r ? { colSpan: 0 } : {}),
      render: (_, r) => {
        if ('group' in r) return null;
        const busy = busyIds.has(r.id);
        const main = r.status === 'UPCOMING' ? { icon: <ThunderboltOutlined />, text: 'Đăng ngay', go: () => { publishNow(r); } }
          : r.status === 'REJECTED' ? { icon: <RedoOutlined />, text: 'Hẹn lại', go: () => void openEdit(r) }
            : r.status === 'REVIEW' || r.status === 'POSTING' ? (r.remoteId ? { icon: <CheckCircleOutlined />, text: 'Kiểm tra lại', go: () => void check(r) } : null)
              : { icon: <LinkOutlined />, text: 'Xem bài', go: () => window.open(`https://www.facebook.com/${r.remoteId}`, '_blank', 'noopener,noreferrer') };
        return (
          <div className="qr-actions">
            {r.status === 'UPCOMING' && <Button size="small" className="qr-act-main" icon={<EditOutlined />} disabled={busy} onClick={() => void openEdit(r)}>Sửa</Button>}
            {main && <Button size="small" className="qr-act-main" icon={main.icon} loading={busy} onClick={main.go}>{main.text}</Button>}
            <Dropdown trigger={['click']} placement="bottomRight" disabled={busy} menu={{ items: [
              { key: 'detail', icon: <EyeOutlined />, label: 'Xem chi tiết', onClick: () => openDetail(r) },
              ...(r.status === 'UPCOMING' ? [
                { key: 'check', icon: <CheckCircleOutlined />, label: 'Kiểm tra lại', onClick: () => void check(r) },
              ] : []),
              { type: 'divider' as const },
              { key: 'del', danger: true, icon: <DeleteOutlined />, label: r.status === 'UPCOMING' ? 'Xoá bài' : 'Bỏ khỏi danh sách', onClick: () => remove(r) },
            ] }}>
              <Button size="small" type="text" className="qr-act-more" icon={<MoreOutlined />} aria-label="Thao tác khác" />
            </Dropdown>
          </div>
        );
      },
    },
  ];

  const filtered = status !== 'ALL' || pageFilter !== 'ALL' || format !== 'ALL' || day !== 'ALL' || !!search;
  const d = detail?.row;
  const editTooSoon = !!edit?.at && edit.at.diff(dayjs(), 'second') < 660;
  const unchanged = !!edit && edit.row.status !== 'REJECTED' && edit.text === edit.original && edit.at?.unix() === edit.row.publishAt;

  return (
    <>
      <Card
        className="poster-history-card"
        styles={{ body: { padding: '16px 20px 20px' } }}
        title={(
          <div className="ph-head">
            <div className="ph-head-title"><HistoryOutlined /><span>Hàng đợi và lịch sử Graph API</span><em>{num(all.length)} bài</em></div>
            <div className="ph-head-actions">
              <Button size="small" className="ph-btn" icon={<LinkOutlined />} href="https://business.facebook.com/latest/planner" target="_blank">Lịch trên Facebook</Button>
              <Button size="small" className="ph-btn" icon={<ReloadOutlined />} loading={fetching} onClick={onRefresh}>Tải lại</Button>
            </div>
          </div>
        )}
      >
        {error && <Alert type="error" showIcon className="gp-alert" message="Không tải được lịch đã gửi. Kiểm tra đăng nhập và máy chủ." />}

        <div className="ph-overview">
          <div className="ph-overview-head">
            <Input className="gp-page-search" allowClear prefix={<SearchOutlined />} placeholder="Tìm Trang" value={pageSearch} onChange={(e) => setPageSearch(e.target.value)} />
            <div className="ph-overview-switch" role="tablist" aria-label="Lọc Trang">
              {([['ALL', 'Đang dùng'], ['EMPTY', 'Hết bài chờ'], ['ERROR', 'Cần xem'], ['LOST', 'Mất kết nối']] as [PageChip, string][]).map(([key, label]) => (
                <button key={key} type="button" role="tab" aria-selected={chip === key} className={chip === key ? 'is-active' : ''} onClick={() => setChip(key)}>
                  {label} <b>{pageRows.filter((p) => inChip(p, key)).length}</b>
                </button>
              ))}
            </div>
            <div className="ph-overview-stats">
              <span>Hôm nay:</span>
              <span className="is-ok">{num(sum.done)} đã đăng</span>
              <span className="is-pending">{num(sum.today)} còn chờ</span>
              <span>{num(sum.later)} hẹn ngày sau</span>
              {sum.failed > 0 && <span className="is-error">{num(sum.failed)} lỗi</span>}
            </div>
            <div className="ph-overview-switch gp-view" role="tablist" aria-label="Kiểu xem">
              {(['CARD', 'TABLE'] as const).map((v) => (
                <button key={v} type="button" role="tab" aria-selected={mode === v} className={mode === v ? 'is-active' : ''} onClick={() => { setView(v); localStorage.setItem('graph_pages_view', v); }}>{v === 'CARD' ? 'Thẻ' : 'Bảng'}</button>
              ))}
            </div>
          </div>

          {shownPages.length === 0 ? <div className="ph-overview-empty">Không có Trang nào khớp</div> : mode === 'TABLE' ? (
            <Table<PageRow>
              className="gp-pages-table"
              size="small"
              rowKey="id"
              columns={pageColumns}
              dataSource={shownPages}
              scroll={{ x: 1110 }}
              showSorterTooltip={false}
              pagination={shownPages.length > 10 ? { size: 'small', defaultPageSize: 10, pageSizeOptions: [10, 25, 50, 100], showSizeChanger: true, showTotal: (t, [a, b]) => `${a}–${b} / ${t} Trang` } : false}
              rowClassName={(p) => (p.id === pageFilter ? 'is-picked' : '')}
              onRow={(p) => ({ onClick: () => pickPage(p.id) })}
            />
          ) : (
            <>
              <div className="ph-tcards">
                {shownPages.slice((cardsAt - 1) * 24, cardsAt * 24).map((p) => (
                  <div key={p.id} role="button" tabIndex={0} className={`ph-tcard${p.id === pageFilter ? ' is-selected' : ''}`}
                    onClick={() => pickPage(p.id)} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) pickPage(p.id); }}>
                    <span className="ph-tcard-head">
                      <i className={p.failed ? 'is-error' : p.today || p.later ? 'is-pending' : p.done ? 'is-ok' : ''} /><b title={p.name}>{p.name}</b>
                    </span>
                    <span className="ph-tcard-stats gp-stats">
                      <span className={p.done ? 'is-ok' : 'is-zero'}><strong>{num(p.done)}</strong><small>Đã đăng</small></span>
                      <span className={p.today ? 'is-pending' : 'is-zero'}><strong>{num(p.today)}</strong><small>Còn nay</small></span>
                      <span className={p.later ? 'is-pending' : 'is-zero'}><strong>{num(p.later)}</strong><small>Ngày sau</small></span>
                      <span className={p.failed ? 'is-error' : 'is-zero'}><strong>{num(p.failed)}</strong><small>Lỗi</small></span>
                    </span>
                    <span className="gp-card-foot">
                      <span>{!p.ready ? 'Mất kết nối' : p.posting ? 'Đang đăng' : p.next ? `Kế tiếp ${shortTime(p.next)}` : 'Hết bài chờ'}</span>
                      {p.ready
                        ? <Button size="small" icon={<PlusOutlined />} onClick={(e) => { e.stopPropagation(); onCompose(p.id); }}>Soạn bài</Button>
                        : <Button size="small" icon={<SettingOutlined />} onClick={(e) => { e.stopPropagation(); onConnect(); }}>Kết nối</Button>}
                    </span>
                  </div>
                ))}
              </div>
              {shownPages.length > 24 && <div className="qt-pager"><Pagination size="small" current={cardsAt} pageSize={24} total={shownPages.length} showSizeChanger={false} onChange={setCardPage} /></div>}
            </>
          )}
        </div>

        <div className="ph-status-tabs" role="tablist" aria-label="Lọc theo trạng thái">
          {([['ALL', 'Tất cả', 'all'], ['POSTING', LABEL.POSTING, 'live'], ['UPCOMING', LABEL.UPCOMING, 'pending'], ['PUBLISHED', LABEL.PUBLISHED, 'ok'], ['REVIEW', LABEL.REVIEW, 'warn'], ['REJECTED', LABEL.REJECTED, 'error']] as [BoardStatus | 'ALL', string, string][]).map(([key, label, tone]) => {
            const n = key === 'ALL' ? scoped.length : count(key);
            return (
              <button key={key} type="button" role="tab" aria-selected={status === key} onClick={() => onStatusChange(key)}
                className={`ph-status-tab is-${tone}${status === key ? ' is-active' : ''}${n === 0 && key !== 'ALL' ? ' is-zero' : ''}`}>
                {key !== 'ALL' && <i aria-hidden="true" />}<span>{label}</span><b>{num(n)}</b>
              </button>
            );
          })}
        </div>

        <div className="ph-filter-row">
          <Select className="gp-filter-day" value={day} onChange={setDay} options={[
            { value: 'ALL', label: 'Mọi ngày' }, { value: 'TODAY', label: 'Hôm nay' }, { value: 'TOMORROW', label: 'Ngày mai' },
            { value: 'NEXT7', label: '7 ngày tới' }, { value: 'YESTERDAY', label: 'Hôm qua' }, { value: 'LAST7', label: '7 ngày qua' },
          ]} />
          <Select className="gp-filter-day" value={format} onChange={setFormat} options={[
            { value: 'ALL', label: 'Mọi định dạng' }, { value: 'VIDEO', label: 'Video' }, { value: 'IMAGE', label: 'Hình ảnh' }, { value: 'TEXT', label: 'Chỉ chữ' },
          ]} />
          <Select className="ph-filter-target" suffixIcon={<TeamOutlined />} showSearch optionFilterProp="label" value={pageFilter} onChange={onPageFilterChange}
            options={[{ value: 'ALL' as const, label: 'Tất cả Trang' }, ...pageRows.map((p) => ({ value: p.id, label: p.today + p.later ? `${p.name} (${p.today + p.later} chờ)` : p.name }))]} />
          <Input className="ph-filter-search" allowClear prefix={<SearchOutlined />} placeholder="Tìm nội dung, tên Trang hoặc ID" value={search} onChange={(e) => setSearch(e.target.value)} />
          {filtered && <Button icon={<ClearOutlined />} onClick={() => { onStatusChange('ALL'); onPageFilterChange('ALL'); setFormat('ALL'); setDay('ALL'); setSearch(''); }}>Xoá bộ lọc</Button>}
        </div>

        {(picked.length > 0 || bulk) && (
          <div className="gp-bulk">
            <b>{bulk || `Đã chọn ${picked.length} bài`}</b>
            <Button size="small" icon={<CheckCircleOutlined />} loading={!!bulk} onClick={() => void runBulk('Đang kiểm tra', picked.filter((r) => r.remoteId && r.status !== 'PUBLISHED'), (r) => api.post(`${URL_BASE}/${r.id}/check`))}>Kiểm tra lại</Button>
            <Button size="small" danger icon={<DeleteOutlined />} disabled={!!bulk} onClick={bulkDelete}>Xoá</Button>
            <Button size="small" type="text" disabled={!!bulk} onClick={() => setSelected([])}>Bỏ chọn</Button>
          </div>
        )}

        <Table<Row | GroupRow>
          className="history-table qt-table"
          rowKey={(r) => ('group' in r ? r.key : r.id)}
          columns={postColumns}
          dataSource={tableRows}
          loading={loading}
          pagination={false}
          tableLayout="fixed"
          scroll={{ x: 680 }}
          locale={{ emptyText: 'Không có bài nào khớp bộ lọc' }}
          rowSelection={{
            selectedRowKeys: selected,
            preserveSelectedRowKeys: true,
            onChange: (keys) => setSelected(keys.filter((k): k is number => typeof k === 'number')),
            getCheckboxProps: (r) => ({ disabled: 'group' in r }),
          }}
          rowClassName={(r) => ('group' in r ? `qt-group-row qt-group-${ROW_CLASS[r.status]}` : `history-row history-row-${ROW_CLASS[r.status]}`)}
        />
        {posts.length > 10 && (
          <div className="qt-pager">
            <Pagination size="small" current={current} pageSize={paging.size} total={posts.length} showSizeChanger pageSizeOptions={[20, 50, 100]}
              showTotal={(t, [a, b]) => `${a}–${b} / ${num(t)} bài`} onChange={(page, size) => setPaging({ key: filterKey, page, size })} />
          </div>
        )}
      </Card>

      <PostDetailModal
        open={!!d}
        onClose={() => setDetail(null)}
        post={d ? {
          id: d.id,
          content: detail?.data?.message ?? d.preview,
          mediaUrls: (detail?.data?.media ?? (d.thumb ? [d.thumb] : [])).map((u) => mediaSrc(u).replace(/,/g, '%2C')).join(','),
          status: QUEUE_STATUS[d.status],
          scheduledAt: dayjs.unix(d.publishAt).format('YYYY-MM-DDTHH:mm:ss'),
          createdAt: d.createdAt ? dayjs.unix(d.createdAt).format('YYYY-MM-DDTHH:mm:ss') : undefined,
          targetFanpageId: `${d.pageId}:PAGE_TOKEN:${d.accountId}`,
          errorMessage: d.detail || detail?.data?.warning,
          publishedPostUrl: d.status === 'PUBLISHED' ? detail?.data?.permalink || `https://www.facebook.com/${d.remoteId}` : undefined,
        } : null}
        extraActions={d && (
          <>
            {d.status === 'UPCOMING' && <Button icon={<ThunderboltOutlined />} onClick={() => { setDetail(null); publishNow(d); }}>Đăng ngay</Button>}
            {(d.status === 'UPCOMING' || d.status === 'REJECTED') && <Button icon={<EditOutlined />} onClick={() => void openEdit(d)}>{d.status === 'UPCOMING' ? 'Sửa' : 'Hẹn lại'}</Button>}
            <Button danger icon={<DeleteOutlined />} onClick={() => remove(d)}>{d.status === 'UPCOMING' ? 'Xoá' : 'Bỏ khỏi danh sách'}</Button>
          </>
        )}
      />

      <Modal
        open={!!edit}
        title={edit?.row.status === 'REJECTED' ? 'Hẹn lại bài lỗi' : 'Sửa bài đang chờ'}
        okText={edit?.row.status === 'REJECTED' ? 'Hẹn lại' : 'Lưu lên Facebook'}
        cancelText="Huỷ"
        width={640}
        confirmLoading={edit?.saving}
        okButtonProps={{ disabled: !edit || edit.loading || !edit.at || unchanged || (editTooSoon && edit.at.unix() !== edit.row.publishAt) || (!edit.text.trim() && !edit.row.mediaCount) }}
        onOk={() => void saveEdit()}
        onCancel={() => { if (!edit?.saving) setEdit(null); }}
      >
        {edit && (
          <div className="gp-form">
            <span className="gp-muted">{edit.row.page} · {isVideo(edit.row) ? 'Video' : edit.row.mediaCount ? `${edit.row.mediaCount} ảnh` : 'Chỉ chữ'}. Ảnh và video giữ nguyên.</span>
            {edit.warning && <Alert type="warning" showIcon message={edit.warning} />}
            <label>Nội dung
              <Input.TextArea value={edit.text} disabled={edit.loading || edit.saving} placeholder={edit.loading ? 'Đang tải nội dung đầy đủ' : ''} autoSize={{ minRows: 8, maxRows: 18 }} onChange={(e) => setEdit({ ...edit, text: e.target.value })} />
            </label>
            <label>Giờ đăng
              <DatePicker value={edit.at} disabled={edit.loading || edit.saving} showTime={{ format: 'HH:mm' }} format="HH:mm DD/MM/YYYY" allowClear={false} onChange={(v) => setEdit({ ...edit, at: v?.startOf('minute') || null })} />
            </label>
            {editTooSoon && edit.at?.unix() !== edit.row.publishAt && <span className="gp-warn">Giờ đăng phải cách hiện tại ít nhất 11 phút</span>}
          </div>
        )}
      </Modal>
    </>
  );
}
