import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Checkbox, Empty, Input, Select, Spin, Switch, message } from 'antd';
import { CopyOutlined, ExportOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../../config/axios';
import AppTabs from '../../components/common/AppTabs';
import { linksOf, toItems, type LinkItem, type LinkKind, type LinkRow } from '../../utils/linkStore';

const COPIED_KEY = 'linkStore.copied';
const MAX_REMEMBERED = 20_000;
const PAGE = 100;
const BATCHES = [50, 100, 200];

const readCopied = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(COPIED_KEY) || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

/** Kho link: mọi bài đã đăng, bấm một lần là copy 50, 100, 200 link; lần sau lấy tiếp mẻ kế. */
export default function LinkStore({ modeTabs }: { modeTabs: ReactNode }) {
  const [rows, setRows] = useState<LinkRow[]>([]);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [days, setDays] = useState(30);
  const [kind, setKind] = useState<LinkKind>('POSTED');
  const [place, setPlace] = useState<string | undefined>();
  const [query, setQuery] = useState('');
  const [hideCopied, setHideCopied] = useState(true);
  const [copied, setCopied] = useState<Set<string>>(() => new Set(readCopied()));
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState(PAGE);
  const listRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api.get('/queue/links', { params: { days } })
      .then((r) => { if (alive) setRows(Array.isArray(r.data) ? r.data : []); })
      .catch(() => { if (alive) message.error('Không tải được kho link. Kiểm tra máy chủ đã chạy bản mới chưa.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [days]);

  useEffect(() => {
    api.get('/connections').then((r) => {
      const m = new Map<string, string>();
      (Array.isArray(r.data) ? r.data : []).forEach((c: { platformAccountId?: string; pageName?: string }) => {
        if (c.platformAccountId && c.pageName) m.set(c.platformAccountId, c.pageName);
      });
      setNames(m);
    }).catch(() => {});
  }, []);

  const pageId = (r: LinkRow) => (r.target || '').split(':')[0];
  const groupIds = (r: LinkRow) => (r.groups || '').split(',').map((g) => g.trim().replace(/^GROUP_ONLY:/, '')).filter(Boolean);
  const nameOf = (id: string) => names.get(id) || id;

  const posted = useMemo(() => toItems(rows, 'POSTED'), [rows]);
  const source = useMemo(() => toItems(rows, 'SOURCE'), [rows]);
  const all = kind === 'POSTED' ? posted : source;
  /** Bài đăng xong mà app chỉ ghi được link trang chủ của page. */
  const noLink = useMemo(() => rows.filter((r) => linksOf(r, 'POSTED').length === 0).length, [rows]);
  /** Page và nhóm có bài trong khoảng đang xem, nhiều bài đứng trước. */
  const places = useMemo(() => {
    const n = new Map<string, number>();
    all.forEach((i) => new Set([pageId(i.row), ...groupIds(i.row)]).forEach((id) => { if (id) n.set(id, (n.get(id) || 0) + 1); }));
    return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, label: `${nameOf(value)} (${count.toLocaleString('vi-VN')})` }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, names]);
  const matched = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((i) => (!place || pageId(i.row) === place || groupIds(i.row).includes(place))
      && (!q || `${i.row.title || ''} ${i.url}`.toLowerCase().includes(q)));
  }, [all, place, query]);
  const copiedHere = useMemo(() => matched.reduce((n, i) => n + (copied.has(i.key) ? 1 : 0), 0), [matched, copied]);
  const list = useMemo(() => (hideCopied ? matched.filter((i) => !copied.has(i.key)) : matched), [matched, hideCopied, copied]);

  useEffect(() => {
    setLimit(PAGE);
    setPicked(new Set());
    listRef.current?.scrollTo({ top: 0 });
  }, [kind, days, place, query, hideCopied]);

  const hasMore = list.length > limit;
  useEffect(() => {
    const el = moreRef.current;
    if (!el || !hasMore) return undefined;
    const io = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) setLimit((l) => l + PAGE); }, { root: listRef.current, rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, limit]);

  const copy = async (items: LinkItem[]) => {
    if (items.length === 0) return;
    try {
      await navigator.clipboard.writeText(items.map((i) => i.url).join('\n'));
    } catch {
      message.error('Trình duyệt không cho copy. Bấm vào trang rồi thử lại.');
      return;
    }
    const next = [...new Set([...copied, ...items.map((i) => i.key)])].slice(-MAX_REMEMBERED);
    setCopied(new Set(next));
    setPicked(new Set());
    try { localStorage.setItem(COPIED_KEY, JSON.stringify(next)); } catch { /* hết chỗ lưu: chỉ nhớ trong phiên này */ }
    message.success(`Đã copy ${items.length.toLocaleString('vi-VN')} link.`);
  };
  const toggle = (key: string) => setPicked((prev) => {
    const n = new Set(prev);
    if (n.has(key)) n.delete(key);
    else n.add(key);
    return n;
  });
  const pickedItems = list.filter((i) => picked.has(i.key));

  return (
    <div className="ch">
      <div className="ch-top">{modeTabs}</div>
      <section className="lk">
        <div className="lk-bar">
          <AppTabs<LinkKind> size="small" ariaLabel="Loại link" value={kind} onChange={setKind} items={[{ value: 'POSTED', label: `Link bài đã đăng (${posted.length.toLocaleString('vi-VN')})` }, { value: 'SOURCE', label: `Link nguồn (${source.length.toLocaleString('vi-VN')})` }]} />
          <Select value={days} onChange={setDays} aria-label="Khoảng thời gian" style={{ width: 130 }} options={[{ value: 7, label: '7 ngày' }, { value: 30, label: '30 ngày' }, { value: 90, label: '90 ngày' }, { value: 0, label: 'Tất cả' }]} />
          <Select allowClear showSearch optionFilterProp="label" placeholder="Mọi page và nhóm" value={place} onChange={setPlace} aria-label="Page hoặc nhóm" className="lk-place" options={places} />
          <Input allowClear prefix={<SearchOutlined />} placeholder="Tìm theo tiêu đề hoặc link" value={query} onChange={(e) => setQuery(e.target.value)} className="lk-find" />
        </div>
        <div className="lk-copy">
          <b>{list.length.toLocaleString('vi-VN')} link</b>
          <span className="lk-copy-btns">
            {pickedItems.length > 0 && <Button type="primary" icon={<CopyOutlined />} onClick={() => copy(pickedItems)}>Copy {pickedItems.length} link đã chọn</Button>}
            {BATCHES.filter((n) => list.length > n).map((n) => (
              <Button key={n} type={n === 100 && pickedItems.length === 0 ? 'primary' : 'default'} icon={<CopyOutlined />} onClick={() => copy(list.slice(0, n))}>Copy {n}</Button>
            ))}
            <Button disabled={list.length === 0} onClick={() => copy(list)}>Copy tất cả</Button>
          </span>
          <label className="lk-hide"><Switch size="small" checked={hideCopied} onChange={setHideCopied} /> Ẩn link đã copy{copiedHere > 0 ? ` (${copiedHere.toLocaleString('vi-VN')})` : ''}</label>
        </div>
        {kind === 'POSTED' && noLink > 0 && <p className="lk-note">{noLink.toLocaleString('vi-VN')} bài khác đã đăng nhưng app không ghi được link bài. Link nguồn của các bài đó có ở mục "Link nguồn".</p>}
        <div className="lk-list" ref={listRef}>
          {loading && rows.length === 0 ? <div className="ch-center"><Spin /></div> : list.length === 0 ? (
            <div className="ch-center"><Empty description={matched.length > 0 ? 'Đã copy hết link ở đây. Tắt "Ẩn link đã copy" để xem lại.' : 'Không có link nào khớp.'} /></div>
          ) : (
            <>
              {list.slice(0, limit).map((i, n) => {
                const where = groupIds(i.row);
                return (
                  <div key={i.key} className={`lk-row ${picked.has(i.key) ? 'is-picked' : ''}`}>
                    <Checkbox checked={picked.has(i.key)} onChange={() => toggle(i.key)} aria-label={`Chọn link ${n + 1}`} />
                    <span className="lk-no">{n + 1}</span>
                    <button type="button" className="lk-main" onClick={() => toggle(i.key)}>
                      <b>{i.row.title || 'Bài không có tiêu đề'}</b>
                      <span>{i.url}</span>
                    </button>
                    <span className="lk-where">
                      <b>{nameOf(pageId(i.row))}</b>
                      <span>{where.length > 0 ? nameOf(where[0]) + (where.length > 1 ? ` và ${where.length - 1} nhóm khác` : '') : 'Trên page'}</span>
                    </span>
                    <span className="lk-time">{i.row.at ? dayjs(i.row.at).format('HH:mm DD/MM') : ''}{copied.has(i.key) && <em>Đã copy</em>}</span>
                    <Button type="text" size="small" icon={<CopyOutlined />} aria-label="Copy link này" onClick={() => copy([i])} />
                    <a href={i.url} target="_blank" rel="noopener noreferrer" aria-label="Mở bài"><ExportOutlined /></a>
                  </div>
                );
              })}
              {hasMore && <div ref={moreRef} className="lk-more">Đang hiện {limit} trên {list.length.toLocaleString('vi-VN')} link</div>}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
