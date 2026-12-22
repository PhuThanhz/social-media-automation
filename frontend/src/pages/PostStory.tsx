import { useMemo, useState } from 'react';
import { App, Button, DatePicker, Input, InputNumber, Modal, Radio, Select, Table, Tooltip, Upload } from 'antd';
import { InboxOutlined, CloseOutlined, LinkOutlined, LoadingOutlined, PlayCircleFilled } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs, { Dayjs } from 'dayjs';
import api from '../config/axios';
import MediaThumb from './post-story/MediaThumb';
import FromPostsModal from './post-story/FromPostsModal';

/**
 * Đăng Story cho Fanpage: chọn nhiều page × nhiều ảnh/video, đăng ngay / hẹn giờ / rải cách nhau N phút.
 * Page có token Graph API → backend đăng Story qua Graph (không mở trình duyệt); page khác đi cookie.
 */

interface Conn {
  id: number;
  platform: string;
  platformAccountId: string;
  pageName?: string;
  accountType: string;
  tokenStatus?: string;
  paused?: boolean | null;
  graphPageId?: string | null;
}

interface StoryRow {
  id: number;
  title?: string;
  mediaUrls?: string;
  status: string;
  scheduledAt?: string;
  publishedAt?: string;
  errorMessage?: string;
  fbPostId?: string;
  targetFanpageId?: string;
}

export interface PageOption {
  value: number;
  name: string;
  graph: boolean;
  pid: string;
}

const isVideo = (u: string) => /\.(mp4|mov|webm|mkv|avi)(\?|$)/i.test(u) || /\/o1\/v\/|\/v\/t16\/|\/m84\/|\/m86\/|video/i.test(u);
const isDirectMedia = (u: string) => /\.(mp4|mov|webm|jpe?g|png|webp|gif)(\?|$)/i.test(u);

interface MediaItem {
  url: string;
  kind: 'video' | 'image';
  source?: string; // link bài gốc đã cào ra media này
  poster?: string; // ảnh bìa (ảnh đi kèm video trong bài gốc)
}

interface LinkJob {
  link: string;
  status: 'loading' | 'ok' | 'error';
  note?: string;
}
const stripGraph = (n?: string) => (n || '').replace(/\s*\(Graph API\)\s*$/, '').trim();
const STATUS: Record<string, { label: string; cls: string }> = {
  PUBLISHED: { label: 'Đã đăng', cls: 'ok' },
  PENDING: { label: 'Chờ đăng', cls: 'unknown' },
  PROCESSING: { label: 'Đang đăng', cls: 'expiring_soon' },
  FAILED: { label: 'Lỗi', cls: 'expired' },
};

/** 1 lựa chọn / page: ưu tiên kết nối cookie còn sống; page chỉ có token cũng được chọn. */
function buildPageOptions(conns: Conn[]): PageOption[] {
  const tokens = new Map<string, Conn>();
  conns.filter((c) => c.accountType === 'PAGE_TOKEN')
    .forEach((c) => { if (c.tokenStatus !== 'EXPIRED') tokens.set(c.platformAccountId, c); });
  const cookiePages = new Map<string, Conn[]>();
  conns.filter((c) => c.platform === 'FACEBOOK_PAGE' && c.accountType === 'PERSONAL_COOKIE')
    .forEach((c) => cookiePages.set(c.platformAccountId, [...(cookiePages.get(c.platformAccountId) || []), c]));
  const pagesByGraph = new Map<string, Set<string>>();
  cookiePages.forEach((list, pid) => {
    const g = list.find((c) => c.graphPageId)?.graphPageId || pid;
    pagesByGraph.set(g, new Set([...(pagesByGraph.get(g) || []), pid]));
  });
  const used = new Set<string>();
  const out: PageOption[] = [];
  cookiePages.forEach((list, pid) => {
    const best = [...list].sort((a, b) => score(a) - score(b))[0];
    const g = list.find((c) => c.graphPageId)?.graphPageId || pid;
    const graph = tokens.has(g) && (pagesByGraph.get(g)?.size ?? 0) <= 1;
    if (graph) used.add(g);
    out.push({ value: best.id, name: stripGraph(best.pageName) || pid, graph, pid });
  });
  tokens.forEach((t, gid) => {
    if (used.has(gid) || (pagesByGraph.get(gid)?.size ?? 0) > 1) return;
    out.push({ value: t.id, name: stripGraph(t.pageName) || gid, graph: true, pid: gid });
  });
  return out.sort((a, b) => Number(b.graph) - Number(a.graph) || a.name.localeCompare(b.name, 'vi'));
}
const score = (c: Conn) => (c.tokenStatus === 'EXPIRED' ? 2 : 0) + (c.paused ? 1 : 0);

export default function PostStory() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [pageIds, setPageIdsRaw] = useState<number[]>(() => {
    try { return JSON.parse(localStorage.getItem('ps-last-pages') || '[]'); } catch { return []; }
  });
  const setPageIds = (ids: number[]) => {
    setPageIdsRaw(ids);
    localStorage.setItem('ps-last-pages', JSON.stringify(ids));
  };
  const [fromOpen, setFromOpen] = useState(false);
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [links, setLinks] = useState('');
  const [jobs, setJobs] = useState<LinkJob[]>([]);
  const [previewItem, setPreviewItem] = useState<MediaItem | null>(null);
  const [when, setWhen] = useState<'NOW' | 'AT'>('NOW');
  const [startAt, setStartAt] = useState<Dayjs | null>(null);
  const [gap, setGap] = useState<number>(60);
  const [uploading, setUploading] = useState(0);

  const { data: conns = [] } = useQuery({
    queryKey: ['connections'],
    queryFn: async () => (await api.get('/connections')).data as Conn[],
  });
  const options = useMemo(() => buildPageOptions(conns), [conns]);
  const optionById = useMemo(() => new Map(options.map((o) => [o.value, o])), [options]);
  const pageByPid = useMemo(() => new Map(options.map((o) => [o.pid, o])), [options]);
  // bỏ page đã lưu từ lần trước nhưng nay không còn kết nối
  const validPageIds = useMemo(() => (options.length ? pageIds.filter((id) => optionById.has(id)) : pageIds), [pageIds, optionById, options.length]);

  const { data: stories = [], isLoading: storiesLoading } = useQuery({
    queryKey: ['storyHistory'],
    queryFn: async () => ((await api.get('/queue/stories')).data as StoryRow[]).slice(0, 100),
    refetchInterval: 15_000,
  });

  const allMedia = useMemo(() => media.map((m) => m.url), [media]);
  const addMedia = (items: MediaItem[]) =>
    setMedia((prev) => [...prev, ...items.filter((it) => !prev.some((p) => p.url === it.url))]);
  const scraping = jobs.some((j) => j.status === 'loading');

  /** Cào từng link (2 link song song) bằng đúng API của "Đăng tự động"; link ảnh/video trực tiếp thì thêm luôn. */
  const fetchLinks = async () => {
    const list = [...new Set(links.split(/\s+/).map((s) => s.trim()).filter((s) => /^https?:\/\//i.test(s)))];
    if (list.length === 0) return;
    const direct = list.filter(isDirectMedia);
    addMedia(direct.map((url) => ({ url, kind: isVideo(url) ? 'video' : 'image' })));
    const toScrape = list.filter((u) => !isDirectMedia(u));
    setJobs((prev) => [
      ...prev.filter((j) => !toScrape.includes(j.link)),
      ...toScrape.map((link) => ({ link, status: 'loading' as const })),
    ]);
    setLinks('');
    const setJob = (link: string, patch: Partial<LinkJob>) =>
      setJobs((prev) => prev.map((j) => (j.link === link ? { ...j, ...patch } : j)));
    const queue = [...toScrape];
    const worker = async () => {
      for (let link = queue.shift(); link; link = queue.shift()) {
        try {
          const res = await api.post('/queue/preview-url', { url: link });
          const item = res.data?.item;
          const urls: string[] = item?.mediaUrls || [];
          const kinds: Array<'video' | 'image'> = item?.mediaKinds || [];
          const all = urls.map((url, i) => ({ url, kind: (kinds[i] || (isVideo(url) ? 'video' : 'image')) as 'video' | 'image', source: link }));
          // Story: bài có video thì lấy video; không có video thì lấy ảnh
          const cover = all.find((m) => m.kind === 'image')?.url;
          const videos = all.filter((m) => m.kind === 'video').map((m) => ({ ...m, poster: cover }));
          const picked = videos.length > 0 ? videos : all;
          if (!res.data?.success || picked.length === 0) {
            setJob(link, { status: 'error', note: res.data?.message || 'Không tìm thấy ảnh/video trong link này' });
            continue;
          }
          addMedia(picked);
          setJob(link, { status: 'ok', note: videos.length > 0 ? `${videos.length} video` : `${picked.length} ảnh` });
        } catch (e: any) {
          setJob(link, { status: 'error', note: e?.response?.data?.message || 'Cào thất bại' });
        }
      }
    };
    await Promise.all([worker(), worker()]);
  };

  const graphCount = validPageIds.filter((id) => optionById.get(id)?.graph).length;
  const total = validPageIds.length * allMedia.length;

  const submit = useMutation({
    mutationFn: async () => (await api.post('/queue/stories', {
      connectionIds: validPageIds,
      mediaUrls: allMedia,
      startAt: when === 'AT' && startAt ? startAt.format('YYYY-MM-DDTHH:mm:ss') : null,
      gapMinutes: allMedia.length > 1 ? gap : 0,
    })).data as { message: string },
    onSuccess: (d) => {
      message.success(d.message);
      setMedia([]);
      setLinks('');
      setJobs([]);
      queryClient.invalidateQueries({ queryKey: ['storyHistory'] });
    },
    onError: (e: any) => message.error(e?.response?.data?.message || 'Không xếp được Story'),
  });

  const upload = async (file: File) => {
    setUploading((n) => n + 1);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await api.post('/media/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      if (res.data?.url) addMedia([{ url: res.data.url, kind: res.data.mediaType === 'video' ? 'video' : 'image' }]);
    } catch {
      message.error(`Không tải lên được ${file.name}`);
    } finally {
      setUploading((n) => n - 1);
    }
    return false;
  };

  const pageNameOf = (target?: string) => {
    const id = Number((target || '').split(':')[2]);
    const c = conns.find((x) => x.id === id);
    return stripGraph(c?.pageName) || (target || '').split(':')[0];
  };

  return (
    <div className="cb-board ps-board">
      <div className="cb-head">
        <div>
          <div className="cb-eyebrow">Đăng Story</div>
          <div className="cb-title">Story cho Fanpage</div>
          <div className="pm-sub">Page có token Graph API đăng Story qua Graph, không mở trình duyệt. Page khác đăng bằng cookie.</div>
        </div>
      </div>

      <div className="ps-form">
        <div className="ps-row">
          <div className="ps-label">Page</div>
          <div className="ps-control">
            <Select<number[]>
              mode="multiple"
              value={validPageIds}
              onChange={setPageIds}
              placeholder="Chọn page đăng Story"
              optionFilterProp="label"
              maxTagCount="responsive"
              style={{ width: '100%' }}
              options={options.map((o) => ({ value: o.value, label: o.name, graph: o.graph }))}
              optionRender={(o) => (
                <span className="ps-opt">
                  <span>{o.data.label}</span>
                  <span className="pm-muted">{o.data.graph ? 'Graph API' : 'Cookie'}</span>
                </span>
              )}
            />
            <div className="ps-hint">
              <Button size="small" onClick={() => setPageIds(options.filter((o) => o.graph).map((o) => o.value))}>
                Chọn page có Graph API ({options.filter((o) => o.graph).length})
              </Button>
              {validPageIds.length > 0 && <Button size="small" onClick={() => setPageIds([])}>Bỏ chọn</Button>}
            </div>
          </div>
        </div>

        <div className="ps-row">
          <div className="ps-label">Ảnh / video</div>
          <div className="ps-control">
            <div className="ps-hint">
              <Button onClick={() => setFromOpen(true)}>Lấy từ bài đã đăng</Button>
              <span className="pm-muted">Chọn video từ các bài tool vừa đăng, story lên đúng page đã đăng bài đó.</span>
            </div>
            <FromPostsModal
              open={fromOpen}
              onClose={() => setFromOpen(false)}
              pageByPid={pageByPid}
              timing={{ startAt: when === 'AT' && startAt ? startAt.format('YYYY-MM-DDTHH:mm:ss') : null, gapMinutes: gap }}
              onAdd={(rows) => {
                addMedia(rows.map((r) => ({ url: r.video, kind: 'video' as const, source: r.originalUrl })));
                setPageIds([...new Set([...validPageIds, ...rows.map((r) => r.pageValue)])]);
              }}
            />
            <Upload.Dragger
              multiple
              showUploadList={false}
              accept="image/*,video/*"
              beforeUpload={(f) => { upload(f as unknown as File); return false; }}
              className="ps-drop"
            >
              <p className="ant-upload-drag-icon"><InboxOutlined /></p>
              <p className="ant-upload-text">{uploading > 0 ? `Đang tải lên ${uploading} file…` : 'Kéo thả hoặc bấm để chọn ảnh/video'}</p>
              <p className="ant-upload-hint">Story đẹp nhất ở khung dọc 9:16. Video tối đa 60 giây.</p>
            </Upload.Dragger>
            <div className="ps-links">
              <Input.TextArea
                value={links}
                onChange={(e) => setLinks(e.target.value)}
                placeholder={'Dán link Threads / X / TikTok / Instagram / Facebook (mỗi dòng 1 link) — tool tự lấy video.\nLink ảnh/video trực tiếp cũng được.'}
                autoSize={{ minRows: 2, maxRows: 6 }}
              />
              <Button onClick={fetchLinks} loading={scraping} disabled={!links.trim()}>Lấy video</Button>
            </div>
            {jobs.length > 0 && (
              <div className="ps-jobs">
                {jobs.map((j) => (
                  <div key={j.link} className={`ps-job is-${j.status}`}>
                    {j.status === 'loading' ? <LoadingOutlined spin /> : <span className="cb-dot" />}
                    <a href={j.link} target="_blank" rel="noreferrer" className="ps-job-link">{j.link}</a>
                    <span className="ps-job-note">{j.status === 'loading' ? 'Đang cào…' : j.note}</span>
                    {j.status !== 'loading' && (
                      <Button size="small" type="text" icon={<CloseOutlined />} aria-label="Bỏ dòng"
                        onClick={() => setJobs((prev) => prev.filter((x) => x.link !== j.link))} />
                    )}
                  </div>
                ))}
              </div>
            )}
            {media.length > 0 && (
              <div className="ps-thumbs">
                {media.map((m, i) => (
                  <div key={m.url} className="ps-thumb is-clickable" onClick={() => setPreviewItem(m)} title="Bấm để xem">
                    <MediaThumb url={m.url} video={m.kind === 'video'} poster={m.poster} />
                    {m.kind === 'video' && <PlayCircleFilled className="ps-thumb-play" />}
                    <span className="ps-thumb-idx">{i + 1}</span>
                    <Button size="small" type="text" icon={<CloseOutlined />} className="ps-thumb-x" aria-label="Bỏ"
                      onClick={(e) => { e.stopPropagation(); setMedia((prev) => prev.filter((x) => x.url !== m.url)); }} />
                  </div>
                ))}
              </div>
            )}
            <Modal open={!!previewItem} onCancel={() => setPreviewItem(null)} footer={null} width={420} centered destroyOnHidden
              title={previewItem?.source ? <a href={previewItem.source} target="_blank" rel="noreferrer" className="ps-preview-src">{previewItem.source}</a> : 'Xem trước'}>
              {previewItem && (previewItem.kind === 'video'
                ? <video className="ps-preview" src={previewItem.url} controls autoPlay playsInline />
                : <img className="ps-preview" src={previewItem.url} alt="" />)}
            </Modal>
          </div>
        </div>

        <div className="ps-row">
          <div className="ps-label">Thời gian</div>
          <div className="ps-control ps-inline">
            <Radio.Group value={when} onChange={(e) => setWhen(e.target.value)} optionType="button"
              options={[{ value: 'NOW', label: 'Đăng ngay' }, { value: 'AT', label: 'Hẹn giờ' }]} />
            {when === 'AT' && (
              <DatePicker showTime={{ format: 'HH:mm' }} format="HH:mm DD/MM/YYYY" value={startAt} onChange={setStartAt}
                disabledDate={(d) => d.isBefore(dayjs(), 'day')} placeholder="Chọn giờ bắt đầu" />
            )}
            {allMedia.length > 1 && (
              <span className="ps-inline">
                <span className="pm-muted">Mỗi story cách nhau</span>
                <InputNumber min={0} max={1440} value={gap} onChange={(v) => setGap(v ?? 0)} suffix="phút" style={{ width: 120 }} />
              </span>
            )}
          </div>
        </div>

        <div className="ps-submit">
          <span className="pm-sub">
            {total > 0
              ? `${total} story · ${validPageIds.length} page × ${allMedia.length} ảnh/video · ${graphCount} page qua Graph API, ${validPageIds.length - graphCount} qua cookie`
              : validPageIds.length === 0 ? (allMedia.length ? 'Chưa chọn page — chọn page ở ô Page phía trên' : 'Chọn page và ảnh/video để xếp Story') : 'Thêm ảnh/video để xếp Story'}
          </span>
          <Button type="primary" disabled={total === 0 || uploading > 0 || scraping || (when === 'AT' && !startAt)}
            loading={submit.isPending} onClick={() => submit.mutate()}>
            {when === 'NOW' ? 'Đăng Story' : 'Hẹn giờ Story'}
          </Button>
        </div>
      </div>

      <div className="ps-history-head">Story gần đây</div>
      <Table<StoryRow>
        className="cb-table"
        rowKey="id"
        size="small"
        loading={storiesLoading}
        dataSource={stories}
        pagination={stories.length > 20 ? { pageSize: 20, size: 'small', showSizeChanger: false } : false}
        locale={{ emptyText: <div className="cb-empty">Chưa có Story nào.</div> }}
        columns={[
          {
            title: 'Media', key: 'm', width: 72, render: (_: unknown, s) => {
              const u = (s.mediaUrls || '').split(',')[0]?.trim();
              if (!u) return null;
              return <div className="ps-thumb ps-thumb-sm"><MediaThumb url={u} video={isVideo(u)} /></div>;
            },
          },
          { title: 'Page', key: 'p', render: (_: unknown, s) => <span className="cb-page-name"><span>{pageNameOf(s.targetFanpageId)}</span></span> },
          {
            title: 'Giờ', key: 't', width: 130,
            render: (_: unknown, s) => {
              const t = s.publishedAt || s.scheduledAt;
              return t ? dayjs(t).format('HH:mm DD/MM') : '—';
            },
          },
          {
            title: 'Trạng thái', key: 's', width: 260, render: (_: unknown, s) => {
              const st = STATUS[s.status] || { label: s.status, cls: 'unknown' };
              return (
                <span className="ps-status">
                  <span className={`cb-status cb-status-${st.cls}`}><span className="cb-dot" />{st.label}</span>
                  {s.fbPostId && <a href={`https://www.facebook.com/${s.fbPostId}`} target="_blank" rel="noreferrer"><LinkOutlined /></a>}
                  {s.status === 'FAILED' && s.errorMessage && (
                    <Tooltip title={s.errorMessage}><span className="ps-err">{s.errorMessage}</span></Tooltip>
                  )}
                </span>
              );
            },
          },
        ]}
      />
    </div>
  );
}
