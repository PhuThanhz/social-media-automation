import { useMemo, useState } from 'react';
import { App, Button, Input, Select, Table, Tooltip } from 'antd';
import { LinkOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import api from '../../config/axios';
import AppTabs from '../../components/common/AppTabs';

/** Khung "Bình luận" và "Bài nổi bật" của trang Theo dõi Page — chỉ page có token Graph API. */

interface CommentRow {
  id: string;
  pageId: string;
  pageName: string;
  message: string;
  createdTime: string;
  fromName?: string | null;
  hidden: boolean;
  canHide: boolean;
  replies: number;
  replied: boolean;
  attachmentType?: string | null;
  attachmentImage?: string | null;
  postId: string;
  postUrl?: string | null;
  postMessage: string;
  postPicture?: string | null;
}

interface TopPost {
  id: string;
  pageId: string;
  pageName: string;
  createdTime: string;
  message: string;
  url?: string | null;
  picture?: string | null;
  views: number;
  viewers: number;
  reactions: number;
  comments: number;
  shares: number;
  place?: 'PAGE' | 'REEL' | 'GROUP';
  isVideo?: boolean;
}

const PLACE_LABEL: Record<string, string> = { PAGE: 'Tường page', REEL: 'Reel', GROUP: 'Trong nhóm' };
const metric = (n: number) => (n < 0 ? <span className="pm-muted">—</span> : compact(n));

const nf = new Intl.NumberFormat('vi-VN');
const compact = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace('.0', '')}M`
  : n >= 10_000 ? `${(n / 1000).toFixed(1).replace('.0', '')}K` : nf.format(n));
const ago = (t: string) => {
  const m = dayjs().diff(dayjs(t), 'minute');
  if (m < 60) return `${Math.max(1, m)} phút trước`;
  if (m < 24 * 60) return `${Math.floor(m / 60)} giờ trước`;
  return dayjs(t).format('HH:mm DD/MM');
};

const TEMPLATES_KEY = 'pm-reply-templates';
const DEFAULT_TEMPLATES = [
  'Cảm ơn bạn đã ghé page ạ!',
  'Bạn xem link ở bình luận đầu tiên của bài nhé.',
  'Page đã ghi nhận, cảm ơn bạn nhiều ạ.',
];
const loadTemplates = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(TEMPLATES_KEY) || 'null');
    return Array.isArray(v) && v.length ? v : DEFAULT_TEMPLATES;
  } catch {
    return DEFAULT_TEMPLATES;
  }
};

type CFilter = 'OPEN' | 'ALL' | 'HIDDEN';

export function CommentsPanel() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<CFilter>('OPEN');
  const [pageFilter, setPageFilter] = useState<string | undefined>();
  const [search, setSearch] = useState('');
  const [replying, setReplying] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [templates, setTemplates] = useState<string[]>(loadTemplates);

  const { data = [], isFetching, refetch, isError } = useQuery({
    queryKey: ['pmComments'],
    queryFn: async () => (await api.get('/page-monitor/comments')).data as CommentRow[],
    refetchInterval: 120_000,
  });

  const setRow = (id: string, patch: Partial<CommentRow>) =>
    queryClient.setQueryData<CommentRow[]>(['pmComments'], (old) => (old || []).map((c) => (c.id === id ? { ...c, ...patch } : c)));

  const reply = useMutation({
    mutationFn: async (c: CommentRow) => (await api.post('/page-monitor/comments/reply', { pageId: c.pageId, commentId: c.id, message: draft })).data,
    onSuccess: (_d, c) => {
      message.success(`Đã trả lời dưới tên ${c.pageName}`);
      setRow(c.id, { replied: true, replies: c.replies + 1 });
      if (draft.trim() && !templates.includes(draft.trim())) {
        const next = [draft.trim(), ...templates].slice(0, 12);
        setTemplates(next);
        localStorage.setItem(TEMPLATES_KEY, JSON.stringify(next));
      }
      setReplying(null);
      setDraft('');
    },
    onError: (e: any) => message.error(e?.response?.data?.message || 'Không trả lời được'),
  });

  const hide = useMutation({
    mutationFn: async (c: CommentRow) => (await api.post('/page-monitor/comments/hide', { pageId: c.pageId, commentId: c.id, hidden: !c.hidden })).data,
    onSuccess: (_d, c) => {
      setRow(c.id, { hidden: !c.hidden });
      message.success(c.hidden ? 'Đã hiện lại bình luận' : 'Đã ẩn bình luận (người viết và bạn bè họ vẫn thấy)');
    },
    onError: (e: any) => message.error(e?.response?.data?.message || 'Không ẩn được bình luận'),
  });

  const pages = useMemo(() => [...new Map(data.map((c) => [c.pageId, c.pageName])).entries()], [data]);
  const counts = useMemo(() => ({
    OPEN: data.filter((c) => !c.replied && !c.hidden).length,
    ALL: data.length,
    HIDDEN: data.filter((c) => c.hidden).length,
  }), [data]);
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data
      .filter((c) => (filter === 'OPEN' ? !c.replied && !c.hidden : filter === 'HIDDEN' ? c.hidden : true))
      .filter((c) => !pageFilter || c.pageId === pageFilter)
      .filter((c) => !q || c.message.toLowerCase().includes(q) || c.postMessage.toLowerCase().includes(q));
  }, [data, filter, pageFilter, search]);

  return (
    <>
      <div className="cb-toolbar">
        <Input className="cb-search" prefix={<SearchOutlined />} placeholder="Tìm trong bình luận hoặc bài…" value={search}
          onChange={(e) => setSearch(e.target.value)} allowClear />
        <Select allowClear placeholder="Tất cả page" value={pageFilter} onChange={setPageFilter} style={{ width: 220 }}
          options={pages.map(([id, name]) => ({ value: id, label: name }))} />
        <Button icon={<ReloadOutlined />} loading={isFetching}
          onClick={async () => { await api.get('/page-monitor/comments', { params: { refresh: true } }).then((r) => queryClient.setQueryData(['pmComments'], r.data)).catch(() => refetch()); }}>
          Tải lại
        </Button>
        <AppTabs<CFilter>
          className="cb-tabs"
          ariaLabel="Lọc bình luận"
          value={filter}
          onChange={setFilter}
          items={[
            { value: 'OPEN', label: 'Chưa trả lời', count: counts.OPEN, tone: counts.OPEN > 0 ? 'live' : 'default' },
            { value: 'ALL', label: 'Tất cả', count: counts.ALL },
            { value: 'HIDDEN', label: 'Đã ẩn', count: counts.HIDDEN },
          ]}
        />
      </div>
      <div className="pm-note">
        Bình luận trên 30 bài gần nhất của mỗi page có token Graph API. Facebook không cho token hiện tại xem tên người bình luận.
      </div>

      <Table<CommentRow>
        className="cb-table"
        rowKey="id"
        size="middle"
        loading={isFetching && data.length === 0}
        dataSource={rows}
        pagination={rows.length > 30 ? { pageSize: 30, size: 'small', showSizeChanger: false } : false}
        locale={{ emptyText: <div className="cb-empty">{isError ? 'Không tải được bình luận.' : filter === 'OPEN' ? 'Không còn bình luận nào chưa trả lời.' : 'Chưa có bình luận.'}</div> }}
        columns={[
          {
            title: 'Bình luận', key: 'c', render: (_: unknown, c) => (
              <div className="pm-comment">
                <div className="pm-sub">
                  <b className="pm-comment-page">{c.pageName}</b> · {ago(c.createdTime)}
                  {c.hidden && ' · Đã ẩn'}{c.replied && ' · Page đã trả lời'}{!c.replied && c.replies > 0 && ` · ${c.replies} trả lời`}
                </div>
                <div className={`pm-comment-msg ${c.hidden ? 'is-hidden' : ''}`}>
                  {c.message || <span className="pm-muted">({c.attachmentType === 'sticker' ? 'nhãn dán' : c.attachmentType ? 'ảnh/GIF' : 'không có chữ'})</span>}
                </div>
                {c.attachmentImage && <img className="pm-comment-img" src={c.attachmentImage} alt="" />}
                {replying === c.id && (
                  <div className="pm-reply">
                    <Input.TextArea autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} autoSize={{ minRows: 1, maxRows: 4 }}
                      placeholder={`Trả lời dưới tên ${c.pageName}…`}
                      onPressEnter={(e) => { if (!e.shiftKey) { e.preventDefault(); if (draft.trim()) reply.mutate(c); } }} />
                    <div className="pm-reply-actions">
                      <Select size="small" placeholder="Câu mẫu" value={null} style={{ width: 200 }} popupMatchSelectWidth={false}
                        onChange={(v: string) => setDraft(v)} options={templates.map((t) => ({ value: t, label: t }))} />
                      <Button size="small" onClick={() => { setReplying(null); setDraft(''); }}>Huỷ</Button>
                      <Button size="small" type="primary" disabled={!draft.trim()} loading={reply.isPending} onClick={() => reply.mutate(c)}>Gửi</Button>
                    </div>
                  </div>
                )}
              </div>
            ),
          },
          {
            title: 'Trên bài', key: 'p', width: 280, render: (_: unknown, c) => (
              <div className="pm-comment-post">
                {c.postPicture && <img src={c.postPicture} alt="" />}
                <span>{c.postMessage || <span className="pm-muted">(không có chữ)</span>}</span>
                {c.postUrl && <a href={c.postUrl} target="_blank" rel="noreferrer" aria-label="Mở bài"><LinkOutlined /></a>}
              </div>
            ),
          },
          {
            title: '', key: 'a', width: 170, render: (_: unknown, c) => (
              <div className="pm-actions">
                <Button size="small" onClick={() => { setReplying(c.id); setDraft(''); }}>Trả lời</Button>
                {c.canHide && (
                  <Tooltip title={c.hidden ? 'Hiện lại cho mọi người' : 'Ẩn với mọi người, trừ người viết và bạn bè họ'}>
                    <Button size="small" loading={hide.isPending && hide.variables?.id === c.id} onClick={() => hide.mutate(c)}>
                      {c.hidden ? 'Hiện' : 'Ẩn'}
                    </Button>
                  </Tooltip>
                )}
              </div>
            ),
          },
        ]}
      />
    </>
  );
}

type Days = '1' | '7' | '30';

export function TopPostsPanel() {
  const [days, setDays] = useState<Days>('7');
  const [pageFilter, setPageFilter] = useState<string | undefined>();
  const [place, setPlace] = useState<string | undefined>();
  const queryClient = useQueryClient();
  const { data = [], isFetching, isError } = useQuery({
    queryKey: ['pmTop', days],
    queryFn: async () => (await api.get('/page-monitor/top-posts', { params: { days } })).data as TopPost[],
  });
  const pages = useMemo(() => [...new Map(data.map((p) => [p.pageId, p.pageName])).entries()], [data]);
  const rows = useMemo(() => data.filter((p) => (!pageFilter || p.pageId === pageFilter) && (!place || (p.place || 'PAGE') === place)), [data, pageFilter, place]);

  return (
    <>
      <div className="cb-toolbar">
        <Select allowClear placeholder="Tất cả page" value={pageFilter} onChange={setPageFilter} style={{ width: 220 }}
          options={pages.map(([id, name]) => ({ value: id, label: name }))} />
        <Select allowClear placeholder="Mọi nơi đăng" value={place} onChange={setPlace} style={{ width: 160 }}
          options={[{ value: 'GROUP', label: 'Trong nhóm' }, { value: 'REEL', label: 'Reel' }, { value: 'PAGE', label: 'Tường page' }]} />
        <Button icon={<ReloadOutlined />} loading={isFetching}
          onClick={async () => { const r = await api.get('/page-monitor/top-posts', { params: { days, refresh: true } }); queryClient.setQueryData(['pmTop', days], r.data); }}>
          Tải lại
        </Button>
        <AppTabs<Days>
          className="cb-tabs"
          ariaLabel="Khoảng thời gian"
          value={days}
          onChange={setDays}
          items={[{ value: '1', label: '24 giờ' }, { value: '7', label: '7 ngày' }, { value: '30', label: '30 ngày' }]}
        />
      </div>
      <div className="pm-note">100 bài nhiều lượt xem nhất của mọi page có token Graph API, gồm bài trên tường, Reels và video page đăng vào nhóm. Video lấy từ mục video nên không có số cảm xúc.</div>
      <Table<TopPost>
        className="cb-table"
        rowKey="id"
        size="middle"
        loading={isFetching && data.length === 0}
        dataSource={rows}
        pagination={rows.length > 25 ? { pageSize: 25, size: 'small', showSizeChanger: false } : false}
        locale={{ emptyText: <div className="cb-empty">{isError ? 'Không tải được bài.' : 'Chưa có bài trong khoảng này.'}</div> }}
        columns={[
          { title: '#', key: 'i', width: 46, render: (_: unknown, _p, i) => <span className="pm-muted">{i + 1}</span> },
          {
            title: 'Bài', key: 'b', render: (_: unknown, p) => (
              <div className="pm-comment-post pm-top-post">
                {p.picture && <img src={p.picture} alt="" />}
                <div>
                  <div className="pm-sub"><b className="pm-comment-page">{p.pageName}</b> · {dayjs(p.createdTime).format('HH:mm DD/MM')}</div>
                  <span>{p.message || <span className="pm-muted">(không có chữ)</span>}</span>
                </div>
                {p.url && <a href={p.url} target="_blank" rel="noreferrer" aria-label="Mở bài"><LinkOutlined /></a>}
              </div>
            ),
          },
          { title: 'Nơi đăng', key: 'pl', width: 110, render: (_: unknown, p) => <span className="pm-graph-label">{PLACE_LABEL[p.place || 'PAGE']}{p.isVideo && p.place !== 'REEL' ? ' · video' : ''}</span> },
          { title: 'Lượt xem', key: 'v', width: 100, align: 'right' as const, sorter: (a, b) => a.views - b.views, render: (_: unknown, p) => <b>{compact(p.views)}</b> },
          { title: 'Cảm xúc', key: 'r', width: 90, align: 'right' as const, sorter: (a, b) => a.reactions - b.reactions, render: (_: unknown, p) => metric(p.reactions) },
          { title: 'B.luận', key: 'c', width: 80, align: 'right' as const, sorter: (a, b) => a.comments - b.comments, render: (_: unknown, p) => metric(p.comments) },
          { title: 'Chia sẻ', key: 's', width: 80, align: 'right' as const, sorter: (a, b) => a.shares - b.shares, render: (_: unknown, p) => metric(p.shares) },
        ]}
      />
    </>
  );
}
