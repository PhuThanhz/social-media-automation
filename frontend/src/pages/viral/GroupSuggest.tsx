import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Checkbox, Empty, Input, Select, Spin, Tooltip, message } from 'antd';
import { ArrowLeftOutlined, CloseOutlined, ExportOutlined, PictureOutlined, PlayCircleFilled, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../../config/axios';
import { runtime } from '../../config/runtime';
import type { LinkRow } from '../../utils/linkStore';
import { stripSourceHashtags } from '../../utils/scrapedCaption';
import type { Connection } from '../../utils/dayPlan';
import DayPlan from './DayPlan';
import { laneByName, suggestForGroups, SUGGEST_MAX_AGE_DAYS, type SuggestPost } from '../../utils/groupSuggest';

interface Post extends SuggestPost {
  images?: string[];
  previewCover?: string;
  mediaCount?: number;
}
interface Lane { id: number; name: string }
interface Memory {
  /** nhóm → bài đã bấm Không hợp */
  hidden: Record<string, number[]>;
  /** nhóm → tuyến lấy thêm bài; 0 = không lấy */
  lane: Record<string, number>;
  last: Record<string, { at: number; ids: number[] }>;
}

const LIMIT = 30;
const MEMORY_KEY = 'groupSuggest.v1';
/** Dùng chung dấu "Đã lấy" với Hộp bài để một bài không bị lấy hai lần. */
const TAKEN_KEY = 'viralHub.taken';
const vn = (n?: number) => (n || 0).toLocaleString('vi-VN');
const img = (u?: string) => (u?.startsWith('/uploads/') ? `${runtime.backendBase}${u}` : u || '');
const readMemory = (): Memory => {
  try {
    const v = JSON.parse(localStorage.getItem(MEMORY_KEY) || 'null');
    return { hidden: v?.hidden || {}, lane: v?.lane || {}, last: v?.last || {} };
  } catch {
    return { hidden: {}, lane: {}, last: {} };
  }
};
const readTaken = (): [number, number][] => {
  try {
    return (JSON.parse(localStorage.getItem(TAKEN_KEY) || '[]') as [number, number][]).filter(([, at]) => Date.now() - at < 14 * 86_400_000);
  } catch {
    return [];
  }
};

/** Mỗi nhóm một dòng: 30 bài mới cào về hợp nhóm đó nhất. Người dùng xem, bỏ bài không ưng rồi lấy. */
export default function GroupSuggest({ modeTabs }: { modeTabs: ReactNode }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<LinkRow[]>([]);
  const [inbox, setInbox] = useState<Post[]>([]);
  const [lanes, setLanes] = useState<Lane[]>([]);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [connections, setConnections] = useState<Connection[]>([]);
  const [planning, setPlanning] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [openId, setOpenId] = useState('');
  const [query, setQuery] = useState('');
  const [memory, setMemory] = useState(readMemory);
  const [taken, setTaken] = useState(readTaken);
  const [off, setOff] = useState<Set<number>>(new Set());
  const [broken, setBroken] = useState<Set<number>>(new Set());
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setFailed(false);
    Promise.all([
      api.get('/queue/links', { params: { days: 0 } }),
      api.get('/viral-sources/inbox', { params: { lite: true, days: SUGGEST_MAX_AGE_DAYS } }),
      api.get('/connections'),
      api.get('/content-lanes'),
    ]).then(([links, posts, conns, laneRows]) => {
      if (!alive) return;
      const list = <T,>(d: unknown) => (Array.isArray(d) ? d as T[] : []);
      setRows(list(links.data));
      setInbox(list(posts.data));
      setLanes(list(laneRows.data));
      setConnections(list(conns.data));
      setNames(new Map(list<{ platformAccountId?: string; pageName?: string }>(conns.data)
        .filter((c) => c.platformAccountId && c.pageName).map((c) => [c.platformAccountId!, c.pageName!])));
      setNow(Date.now());
    }).catch(() => { if (alive) setFailed(true); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [reload]);

  const laneOf = (id: string) => memory.lane[id] ?? laneByName(names.get(id) || '', lanes) ?? 0;
  const takenIds = useMemo(() => new Set(taken.map(([id]) => id)), [taken]);
  const groups = useMemo(() => suggestForGroups(rows, inbox, {
    now, limit: LIMIT, skip: takenIds, hidden: memory.hidden, laneOf,
  }).map((g) => ({ ...g, name: names.get(g.id) || g.id })),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [rows, inbox, now, takenIds, memory.hidden, memory.lane, names, lanes]);
  const q = query.trim().toLowerCase();
  const shown = groups.filter((g) => !q || g.name.toLowerCase().includes(q));
  const group = groups.find((g) => g.id === openId);
  const chosen = group ? group.list.filter((s) => !off.has(s.post.inboxId)) : [];

  const open = (id: string) => { setOpenId(id); setOff(new Set()); window.scrollTo({ top: 0 }); };
  const update = (next: Memory) => { setMemory(next); try { localStorage.setItem(MEMORY_KEY, JSON.stringify(next)); } catch { /* đầy bộ nhớ: chỉ mất phần ghi nhớ */ } };
  const updateTaken = (next: [number, number][]) => { setTaken(next); try { localStorage.setItem(TAKEN_KEY, JSON.stringify(next)); } catch { /* như trên */ } };
  const toggle = (id: number) => setOff((prev) => { const s = new Set(prev); if (!s.delete(id)) s.add(id); return s; });
  const hide = (id: number) => { if (group) update({ ...memory, hidden: { ...memory.hidden, [group.id]: [...(memory.hidden[group.id] || []), id].slice(-500) } }); };

  const take = (id: string, name: string, posts: Post[]) => {
    if (posts.length === 0) return;
    const at = Date.now();
    const ids = posts.map((p) => p.inboxId);
    updateTaken([...taken, ...ids.map((i): [number, number] => [i, at])]);
    update({ ...memory, last: { ...memory.last, [id]: { at, ids } } });
    localStorage.setItem('toolzutter_prefill_playwright_urls', posts.map((p) => p.url).join('\n'));
    navigate(`/dashboard/playwright?${new URLSearchParams({ targetGroupId: id, mode: 'GROUP_ONLY', groupName: name, from: 'suggest' })}`);
  };
  const giveBack = (id: string) => {
    const back = new Set(memory.last[id]?.ids);
    const last = { ...memory.last };
    delete last[id];
    updateTaken(taken.filter(([i]) => !back.has(i)));
    update({ ...memory, last });
    message.success('Đã trả lại. Bài nào đã vào hàng đợi thì không hiện lại nữa.');
  };

  const lanePicker = (id: string) => (
    <label className="gs-lane">
      <span>Lấy thêm từ tuyến</span>
      <Select value={laneOf(id)} onChange={(v) => update({ ...memory, lane: { ...memory.lane, [id]: v } })}
        options={[{ value: 0, label: 'Không' }, ...lanes.map((l) => ({ value: l.id, label: l.name }))]} />
    </label>
  );

  if (planning && !loading && !failed) {
    return (
      <DayPlan modeTabs={modeTabs} rows={rows} inbox={inbox} names={names} connections={connections} laneOf={laneOf} takenIds={takenIds} hidden={memory.hidden}
        onTaken={(ids) => updateTaken([...taken, ...ids.map((i): [number, number] => [i, Date.now()])])} onBack={() => setPlanning(false)} />
    );
  }

  return (
    <div className="ch">
      <div className="ch-top">{modeTabs}</div>
      {loading ? <div className="ch-center"><Spin /></div> : failed ? (
        <div className="ch-center"><Empty description="Không tải được bài. Kiểm tra máy chủ rồi thử lại."><Button icon={<ReloadOutlined />} onClick={() => setReload((n) => n + 1)}>Tải lại</Button></Empty></div>
      ) : groups.length === 0 ? <div className="ch-center"><Empty description="Chưa có nhóm nào đăng bài trong 14 ngày qua nên app chưa biết gợi ý gì." /></div> : !group ? (
        <section className="lk rs">
          <div className="rs-take">
            <span className="gs-intro">Bài mới trong {SUGGEST_MAX_AGE_DAYS} ngày, chọn theo nguồn mỗi nhóm hay đăng</span>
            <Input allowClear prefix={<SearchOutlined />} placeholder="Tìm nhóm" value={query} onChange={(e) => setQuery(e.target.value)} className="rs-find" />
            <Button icon={<ReloadOutlined />} onClick={() => setReload((n) => n + 1)}>Tải bài mới</Button>
            <Button type="primary" onClick={() => setPlanning(true)}>Lên bài cho mọi nhóm</Button>
          </div>
          <div className="rs-rows">
            {shown.map((g) => {
              const last = memory.last[g.id];
              const n = g.list.length;
              return (
                <div key={g.id} className="rs-row">
                  <div className="rs-name">
                    <b>{g.name}</b>
                    {last ? <span className="is-taken">Đã lấy {last.ids.length} bài lúc {dayjs(last.at).format('HH:mm DD/MM')} <Button type="link" size="small" onClick={() => giveBack(g.id)}>Trả lại</Button></span>
                      : n === 0 && <span>{laneOf(g.id) ? 'Tuyến này chưa có bài mới từ page, group. Thêm nguồn cho tuyến ở Hộp bài, hoặc chọn tuyến khác.' : 'Chưa cào nguồn nào nhóm này hay đăng. Chọn tuyến để lấy bài.'}</span>}
                  </div>
                  {n === 0 ? lanePicker(g.id) : (
                    <>
                      <span className="rs-count"><b>{n}</b> bài hợp</span>
                      <Button onClick={() => open(g.id)}>Xem bài</Button>
                      <Button type="primary" className="rs-go" onClick={() => take(g.id, g.name, g.list.map((s) => s.post))}>Lấy {n} bài</Button>
                    </>
                  )}
                </div>
              );
            })}
            {shown.length === 0 && <div className="ch-center"><Empty description="Không có nhóm nào khớp." /></div>}
          </div>
        </section>
      ) : (
        <section className="lk rs">
          <header className="rs-head">
            <Button icon={<ArrowLeftOutlined />} onClick={() => open('')}>Tất cả nhóm</Button>
            <h2>{group.name}</h2>
            {lanePicker(group.id)}
            {group.list.length > 0 && <Button onClick={() => setOff(chosen.length ? new Set(group.list.map((s) => s.post.inboxId)) : new Set())}>{chosen.length ? 'Bỏ chọn hết' : 'Chọn hết'}</Button>}
            <Button type="primary" disabled={chosen.length === 0} onClick={() => take(group.id, group.name, chosen.map((s) => s.post))}>Lấy {chosen.length} bài đã chọn</Button>
          </header>
          <div className="gs-scroll">
            {group.list.length === 0 ? <div className="ch-center"><Empty description="Không còn bài nào hợp nhóm này. Chọn tuyến ở trên để lấy thêm." /></div> : (
              <div className="ch-grid">
                {group.list.map(({ post: p, why, time }) => {
                  const on = !off.has(p.inboxId);
                  const cover = broken.has(p.inboxId) ? '' : img(p.previewCover || p.images?.[0]);
                  const text = stripSourceHashtags(p.caption || p.title || '') || 'Bài không có chữ';
                  const count = p.mediaCount || p.images?.length || 0;
                  return (
                    <article key={p.inboxId} className={`ch-card gs-card ${on ? 'is-checked' : ''}`} onClick={() => toggle(p.inboxId)}>
                      <div className="ch-card-media">
                        {cover ? <img src={cover} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBroken((s) => new Set(s).add(p.inboxId))} />
                          : <div className="ch-card-text">{text.slice(0, 160)}</div>}
                        {p.mediaType === 'VIDEO' && <PlayCircleFilled className="ch-card-play" />}
                        {count > 1 && <span className="ch-card-count"><PictureOutlined /> {count}</span>}
                        <Checkbox className="ch-card-check" aria-label="Chọn bài này" checked={on} onClick={(e) => e.stopPropagation()} onChange={() => toggle(p.inboxId)} />
                      </div>
                      <div className="ch-card-body">
                        <p className="ch-card-caption" title={text}>{text}</p>
                        <p className="ch-card-why">{why}</p>
                        <div className="gs-src"><b>{p.sourceGroup || p.author || 'Không rõ nguồn'}</b><span>{p.reactions ? `${vn(p.reactions)} thích, ` : ''}{p.comments ? `${vn(p.comments)} bình luận, ` : ''}{dayjs(time).format('HH:mm DD/MM')}</span></div>
                        <footer className="gs-foot" onClick={(e) => e.stopPropagation()}>
                          <Button size="small" icon={<CloseOutlined />} onClick={() => hide(p.inboxId)}>Không hợp</Button>
                          <Tooltip title="Mở bài gốc"><Button size="small" icon={<ExportOutlined />} href={p.url} target="_blank" rel="noopener noreferrer" aria-label="Mở bài gốc" /></Tooltip>
                        </footer>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
