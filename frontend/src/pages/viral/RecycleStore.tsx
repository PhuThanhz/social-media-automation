import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Empty, Input, InputNumber, Spin, Tooltip, message } from 'antd';
import { ArrowLeftOutlined, CopyOutlined, DeleteOutlined, ExportOutlined, ReloadOutlined, SearchOutlined, SwapOutlined, UndoOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../../config/axios';
import GroupLogo from './GroupLogo';
import type { LinkRow } from '../../utils/linkStore';
import {
  buildStores, DAY_MS, FRESH_DAYS, lastUsed, queueOf, readMemory, RECYCLE_PREFILL_KEY, saveMemory, shuffle, type RecycleMemory, type RecyclePost,
} from '../../utils/recycleStore';

const PAGE = 100;
const AMOUNTS = [50, 100, 200];
const vn = (n: number) => n.toLocaleString('vi-VN');
const readNumber = (key: string, fallback: number) => Number(localStorage.getItem(key)) || fallback;

/** Kho xào lại: mỗi nhóm một dòng, bấm một nút là lấy mẻ cũ nhất. Muốn đổi bài nào thì mở mẻ ra xem. */
export default function RecycleStore({ modeTabs }: { modeTabs: ReactNode }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<LinkRow[]>([]);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  /** Nhóm đang mở để xem từng bài; rỗng = danh sách nhóm */
  const [openId, setOpenId] = useState('');
  const [groupQuery, setGroupQuery] = useState('');
  const [query, setQuery] = useState('');
  const [amount, setAmount] = useState(() => readNumber('recycleStore.amount', 50));
  const [memory, setMemory] = useState<RecycleMemory>(readMemory);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState(PAGE);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setFailed(false);
    Promise.all([api.get('/queue/links', { params: { days: 0 } }), api.get('/connections')])
      .then(([links, conns]) => {
        if (!alive) return;
        setRows(Array.isArray(links.data) ? links.data : []);
        setNames(new Map((Array.isArray(conns.data) ? conns.data : [])
          .filter((c: { platformAccountId?: string; pageName?: string }) => c.platformAccountId && c.pageName)
          .map((c: { platformAccountId: string; pageName: string }) => [c.platformAccountId, c.pageName])));
      })
      .catch(() => { if (alive) setFailed(true); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [reload]);

  const stores = useMemo(() => buildStores(rows), [rows]);
  const groups = useMemo(() => [...stores].map(([id, posts]) => {
    const queue = queueOf(posts, memory, id);
    return { id, name: names.get(id) || id, total: posts.length, queue, next: queue.slice(0, amount) };
  }).sort((a, b) => b.total - a.total), [stores, names, memory, amount]);
  const shownGroups = groups.filter((g) => !groupQuery.trim() || g.name.toLowerCase().includes(groupQuery.trim().toLowerCase()));
  const group = groups.find((g) => g.id === openId);
  const found = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (group?.queue || []).filter((p) => !skipped.has(p.key) && (!q || p.title.toLowerCase().includes(q)));
  }, [group, query, skipped]);
  const batch = found.slice(0, amount);
  const hiddenCount = group ? memory.hidden[group.id]?.length || 0 : 0;
  const freshOf = (id: string, items: RecyclePost[]) => items.filter((p) => lastUsed(p, memory.taken[id]) > now - FRESH_DAYS * DAY_MS).length;
  const fresh = group ? freshOf(group.id, batch) : 0;

  useEffect(() => { setLimit(PAGE); }, [openId, query]);
  const open = (id: string) => { setOpenId(id); setSkipped(new Set()); setQuery(''); };

  const update = (next: RecycleMemory) => {
    setMemory(next);
    if (!saveMemory(next)) message.warning('Bộ nhớ trình duyệt đầy, lần sau app có thể không nhớ bài nào đã lấy.');
  };
  const changeAmount = (n: number) => { setAmount(n); localStorage.setItem('recycleStore.amount', String(n)); };

  /** Ghi dấu đã lấy để lần sau ra mẻ kế. */
  const markTaken = (id: string, items: RecyclePost[]) => {
    const at = Date.now();
    const keys = items.map((p) => p.key);
    const old = memory.taken[id] || {};
    update({
      ...memory,
      taken: { ...memory.taken, [id]: { ...old, ...Object.fromEntries(keys.map((k) => [k, at])) } },
      lastBatch: { ...memory.lastBatch, [id]: { at, keys, before: Object.fromEntries(keys.filter((k) => old[k]).map((k) => [k, old[k]])) } },
    });
  };
  const compose = (id: string, name: string, items: RecyclePost[]) => {
    if (items.length === 0) return;
    markTaken(id, items);
    localStorage.setItem(RECYCLE_PREFILL_KEY, JSON.stringify(shuffle(items).map((p) => p.url)));
    navigate(`/dashboard/playwright?${new URLSearchParams({ targetGroupId: id, mode: 'GROUP_ONLY', groupName: name, from: 'recycle' })}`);
  };
  const copy = async (id: string, items: RecyclePost[]) => {
    if (items.length === 0) return;
    try {
      await navigator.clipboard.writeText(shuffle(items).map((p) => p.url).join('\n'));
    } catch {
      message.error('Trình duyệt không cho copy. Bấm vào trang rồi thử lại.');
      return;
    }
    markTaken(id, items);
    setSkipped(new Set());
    message.success(`Đã copy ${items.length} link. Lần sau sẽ ra mẻ kế tiếp.`);
  };
  const giveBack = (id: string) => {
    const last = memory.lastBatch[id];
    if (!last) return;
    const taken = { ...memory.taken[id] };
    last.keys.forEach((k) => { if (last.before?.[k]) taken[k] = last.before[k]; else delete taken[k]; });
    const lastBatch = { ...memory.lastBatch };
    delete lastBatch[id];
    update({ ...memory, taken: { ...memory.taken, [id]: taken }, lastBatch });
    message.success(`Đã trả ${last.keys.length} bài về đầu hàng.`);
  };
  const hide = (post: RecyclePost) => {
    if (!group) return;
    update({ ...memory, hidden: { ...memory.hidden, [group.id]: [...(memory.hidden[group.id] || []), post.key] } });
  };
  const showHidden = () => { if (group) update({ ...memory, hidden: { ...memory.hidden, [group.id]: [] } }); };
  /** Bỏ bài này khỏi mẻ đang xem, bài kế trong kho tự thế chỗ. Lần sau bài vẫn còn. */
  const swap = (key: string) => setSkipped((prev) => new Set(prev).add(key));

  const amountPicker = (
    <span className="rs-amounts" role="group" aria-label="Số bài mỗi lần lấy">
      <span>Mỗi lần lấy</span>
      {AMOUNTS.map((n) => <Button key={n} type={amount === n ? 'primary' : 'default'} aria-pressed={amount === n} onClick={() => changeAmount(n)}>{n} bài</Button>)}
      <span>hoặc</span>
      <InputNumber min={1} max={500} precision={0} value={amount} onChange={(v) => changeAmount(v || 1)} aria-label="Số bài khác" />
    </span>
  );

  return (
    <div className="ch">
      <div className="ch-top">{modeTabs}</div>
      {loading ? <div className="ch-center"><Spin /></div> : failed ? (
        <div className="ch-center"><Empty description="Không tải được kho bài. Kiểm tra máy chủ rồi thử lại."><Button icon={<ReloadOutlined />} onClick={() => setReload((n) => n + 1)}>Tải lại</Button></Empty></div>
      ) : groups.length === 0 ? <div className="ch-center"><Empty description="Chưa có bài nào đăng vào nhóm." /></div> : !group ? (
        <section className="lk rs">
          <div className="rs-take">
            {amountPicker}
            <Input allowClear prefix={<SearchOutlined />} placeholder="Tìm nhóm" value={groupQuery} onChange={(e) => setGroupQuery(e.target.value)} className="rs-find" />
          </div>
          <div className="rs-rows">
            {shownGroups.map((g) => {
              const last = memory.lastBatch[g.id];
              const n = g.next.length;
              return (
                <div key={g.id} className="rs-row">
                  <GroupLogo id={g.id} name={g.name} />
                  <div className="rs-name">
                    <b>{g.name}</b>
                    <span>
                      {vn(g.total)} bài trong kho{n > 0 ? `, mẻ này đăng từ ${dayjs(Math.min(...g.next.map((p) => p.last))).format('DD/MM/YYYY')}` : ''}
                      {last && <em>Đã lấy {last.keys.length} bài lúc {dayjs(last.at).format('HH:mm DD/MM')} <Button type="link" size="small" onClick={() => giveBack(g.id)}>Trả lại kho</Button></em>}
                    </span>
                  </div>
                  <Button onClick={() => open(g.id)}>Xem bài</Button>
                  <Button icon={<CopyOutlined />} disabled={n === 0} onClick={() => void copy(g.id, g.next)}>Copy link</Button>
                  <Button type="primary" className="rs-go" disabled={n === 0} onClick={() => compose(g.id, g.name, g.next)}>Lấy {n} bài</Button>
                </div>
              );
            })}
            {shownGroups.length === 0 && <div className="ch-center"><Empty description="Không có nhóm nào khớp." /></div>}
          </div>
        </section>
      ) : (
        <section className="lk rs">
          <header className="rs-head">
            <Button icon={<ArrowLeftOutlined />} onClick={() => open('')}>Tất cả nhóm</Button>
            <GroupLogo id={group.id} name={group.name} />
            <h2>{group.name}</h2>
            <Button icon={<CopyOutlined />} disabled={batch.length === 0} onClick={() => void copy(group.id, batch)}>Copy link</Button>
            <Button type="primary" disabled={batch.length === 0} onClick={() => compose(group.id, group.name, batch)}>Lấy {batch.length} bài này</Button>
          </header>
          <div className="rs-take">
            {amountPicker}
            <Input allowClear prefix={<SearchOutlined />} placeholder="Chỉ lấy bài có chữ…" value={query} onChange={(e) => setQuery(e.target.value)} className="rs-find" />
          </div>
          <div className="rs-note">
            <span>Đây là {batch.length} bài sẽ lấy. Không ưng bài nào thì bấm Đổi bài. Khi lấy, app trộn thứ tự.</span>
            {skipped.size > 0 && <span>Đã đổi {skipped.size} bài <Button size="small" icon={<UndoOutlined />} onClick={() => setSkipped(new Set())}>Hoàn tác</Button></span>}
            {hiddenCount > 0 && <span>{vn(hiddenCount)} bài đã bỏ hẳn <Button size="small" onClick={showHidden}>Lấy lại</Button></span>}
            {batch.length < amount && <span>Chỉ còn {batch.length} bài{query ? ' khớp' : ''}, không đủ {amount}.</span>}
            {fresh > 0 && <span className="rs-warn">{vn(fresh)} bài mới dùng trong {FRESH_DAYS} ngày qua, nên viết lại chữ.</span>}
          </div>
          <div className="rs-list">
            {batch.length === 0 ? <div className="ch-center"><Empty description="Không còn bài nào." /></div> : batch.slice(0, limit).map((p) => (
              <article key={p.key} className="rs-card">
                <div className="rs-text" title={p.title}>{p.title || 'Bài không có tiêu đề'}</div>
                <span className="rs-when">Đăng {dayjs(p.last).format('DD/MM/YYYY')}{p.times > 1 ? `, ${p.times} lần` : ''}</span>
                <footer>
                  <Button icon={<SwapOutlined />} onClick={() => swap(p.key)}>Đổi bài</Button>
                  <Tooltip title="Mở bài gốc"><Button icon={<ExportOutlined />} href={p.url} target="_blank" rel="noopener noreferrer" aria-label="Mở bài gốc" /></Tooltip>
                  <Tooltip title="Bỏ hẳn, không bao giờ lấy lại"><Button icon={<DeleteOutlined />} aria-label="Bỏ hẳn khỏi kho" onClick={() => hide(p)} /></Tooltip>
                </footer>
              </article>
            ))}
            {batch.length > limit && <div className="lk-more"><Button onClick={() => setLimit((n) => n + PAGE)}>Xem thêm {batch.length - limit} bài</Button></div>}
          </div>
        </section>
      )}
    </div>
  );
}
