import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Checkbox, Empty, InputNumber, Modal, Popover, Progress, Segmented, Spin, Switch, Tooltip, message } from 'antd';
import { ArrowLeftOutlined, CloseOutlined, DownOutlined, ExportOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../../config/axios';
import { runtime } from '../../config/runtime';
import { formatWhen, toLocalIso } from '../../components/common/postingSchedule';
import { cleanScrapeError, formatScrapedCaption, isFbRestrictionText, stripSourceHashtags } from '../../utils/scrapedCaption';
import { suggestForGroups, type SuggestPost } from '../../utils/groupSuggest';
import { assignPages, buildDayPlan, planPayload, type Assigned, type Connection, type Loaded, type QueueRow } from '../../utils/dayPlan';
import { readMemory as readRecycle, saveMemory as saveRecycle } from '../../utils/recycleStore';
import type { LinkRow } from '../../utils/linkStore';

interface Post extends SuggestPost { images?: string[]; previewCover?: string }
interface Settings {
  targets: Record<string, number>;
  pagesOff: Record<string, string[]>;
  noRecycle: Record<string, boolean>;
  groupsOff: Record<string, boolean>;
}
interface Props {
  modeTabs: ReactNode;
  rows: LinkRow[];
  inbox: Post[];
  names: Map<string, string>;
  connections: Connection[];
  laneOf: (groupId: string) => number;
  takenIds: Set<number>;
  hidden: Record<string, number[]>;
  onTaken: (inboxIds: number[]) => void;
  onBack: () => void;
}

const SETTINGS_KEY = 'dayPlan.v1';
/** Đủ nhiều để bù khi bấm Bỏ và khi nhiều nhóm cùng thích một nguồn. */
const POOL = 150;
/** Cùng số luồng với ô dán link ở Đăng tự động. */
const LOADERS = 4;
/** Đo ngày 1/1/2027: bài mới vừa cào khoảng 3 giây, bài cũ phải mở lại khoảng 15 giây. */
const LOAD_SECONDS = { fresh: 3, old: 15 };
const readSettings = (): Settings => {
  try {
    const v = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
    return { targets: v?.targets || {}, pagesOff: v?.pagesOff || {}, noRecycle: v?.noRecycle || {}, groupsOff: v?.groupsOff || {} };
  } catch {
    return { targets: {}, pagesOff: {}, noRecycle: {}, groupsOff: {} };
  }
};
const img = (u?: string) => (u?.startsWith('/uploads/') ? `${runtime.backendBase}${u}` : u || '');

async function loadPost(url: string): Promise<Loaded> {
  let data;
  try {
    data = (await api.post('/queue/preview-url', { url })).data;
  } catch (e) {
    throw new Error(cleanScrapeError((e as { response?: { data?: { message?: string } } })?.response?.data?.message, 'Không tải được bài'));
  }
  if (!data?.success || !data.item) throw new Error(cleanScrapeError(data?.message, 'Không tải được bài'));
  const raw = data.item.content || data.item.title || '';
  if (isFbRestrictionText(raw)) throw new Error('Bài gốc đã bị ẩn hoặc nằm trong nhóm kín');
  if (!data.item.mediaUrls?.length) throw new Error('Bài không có ảnh hoặc video');
  return { caption: formatScrapedCaption(raw), mediaUrls: data.item.mediaUrls };
}

type Run = { total: number; done: number; ok: (Assigned<Post> & { loaded: Loaded })[]; errors: { url: string; why: string }[]; sending: boolean };

/** Lên bài cho tất cả nhóm trong một lượt. Chỉ tạo lịch khi người dùng bấm nút. */
export default function DayPlan({ modeTabs, rows, inbox, names, connections, laneOf, takenIds, hidden, onTaken, onBack }: Props) {
  const [queue, setQueue] = useState<QueueRow[] | null>(null);
  const [hours, setHours] = useState({ start: '08:00', end: '22:00' });
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [pickedDay, setPickedDay] = useState<0 | 1 | null>(null);
  const [settings, setSettings] = useState(readSettings);
  const [recycle, setRecycle] = useState(readRecycle);
  const [dropped, setDropped] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState('');
  const [run, setRun] = useState<Run | null>(null);
  const runNo = useRef(0);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    Promise.all([api.get('/queue/recent', { params: { days: 7, excludeType: 'STORY' } }), api.get('/queue/posting-window')]).then(([q, w]) => {
      if (!alive) return;
      setNow(Date.now());
      if (w.data?.enabled) setHours({ start: w.data.start, end: w.data.end });
      setQueue(Array.isArray(q.data) ? q.data : []);
    }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [reload]);
  useEffect(() => () => { runNo.current += 1; }, []);

  const at = (offset: 0 | 1, hm: string) => { const [h, m] = hm.split(':').map(Number); return dayjs(now).startOf('day').add(offset, 'day').hour(h).minute(m); };
  const todayLeft = at(0, hours.end).diff(dayjs(now), 'minute');

  const suggestions = useMemo(() => suggestForGroups(rows, inbox, { now, limit: POOL, skip: takenIds, hidden, laneOf }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, inbox, now, takenIds, hidden]);
  const planFor = (offset: 0 | 1) => buildDayPlan({
    now, day: dayjs(now).add(offset, 'day').valueOf(), rows, queue: queue || [], connections, suggestions, recycle, ...settings, dropped,
  });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const today = useMemo(() => planFor(0), [queue, connections, suggestions, recycle, settings, dropped]);
  // Hôm nay gần hết giờ hoặc các nhóm đã đủ bài thì mở sẵn ngày mai
  const [autoDay, setAutoDay] = useState<0 | 1 | null>(null);
  useEffect(() => { if (queue && autoDay === null) setAutoDay(todayLeft < 180 || today.every((g) => g.items.length === 0) ? 1 : 0); }, [queue, autoDay, todayLeft, today]);
  const day = pickedDay ?? autoDay ?? 0;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const plans = useMemo(() => (day === 0 ? today : planFor(1)), [day, today]);
  const total = plans.reduce((n, g) => n + g.items.length, 0);
  const group = plans.find((g) => g.id === openId);
  const nameOf = (id: string) => names.get(id) || id;

  const save = (next: Settings) => { setSettings(next); try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)); } catch { /* đầy bộ nhớ: chỉ mất phần ghi nhớ */ } };
  const drop = (groupId: string, key: string) => setDropped((s) => new Set(s).add(`${groupId}|${key}`));
  const open = (id: string) => { setOpenId(id); window.scrollTo({ top: 0 }); };

  const start = async () => {
    const tasks = assignPages(plans, queue || [], dayjs(now).add(day, 'day').valueOf(), settings.pagesOff);
    if (tasks.length === 0) return;
    const no = ++runNo.current;
    const state: Run = { total: tasks.length, done: 0, ok: [], errors: [], sending: false };
    const ok: (Run['ok'][number] | null)[] = tasks.map(() => null);
    setRun({ ...state });
    let cursor = 0;
    await Promise.all(Array.from({ length: LOADERS }, async () => {
      while (cursor < tasks.length && runNo.current === no) {
        const i = cursor++;
        try {
          ok[i] = { ...tasks[i], loaded: await loadPost(tasks[i].item.url) };
        } catch (e) {
          state.errors = [...state.errors, { url: tasks[i].item.url, why: (e as Error).message }];
        }
        state.done += 1;
        if (runNo.current === no) setRun({ ...state });
      }
    }));
    if (runNo.current !== no) return;
    // Giữ thứ tự đã xáo, không theo thứ tự tải xong
    state.ok = ok.filter((x) => x !== null);
    setRun({ ...state });
    if (state.errors.length === 0) await send(state, no);
  };

  const send = async (state: Run, no: number) => {
    if (state.ok.length === 0) return;
    setRun({ ...state, sending: true });
    const from = day === 0 ? dayjs() : at(1, hours.start);
    try {
      const { data } = await api.post('/queue/add-from-urls', planPayload(state.ok, toLocalIso(from), toLocalIso(at(day, hours.end))));
      const skipped = data?.skippedDuplicates?.length || 0;
      const last = data?.estimatedFinishAt ? `, bài cuối khoảng ${formatWhen(data.estimatedFinishAt)}` : '';
      if (data?.count) message.success(`Đã lên lịch ${data.count} bài${last}.${skipped ? ` Bỏ qua ${skipped} bài trùng.` : ''}`, 8);
      else message.warning('Không thêm bài nào vì đều đã có trong lịch.', 8);
      const stamp = Date.now();
      const taken = { ...recycle.taken };
      state.ok.forEach((t) => { if (t.item.old) taken[t.groupId] = { ...taken[t.groupId], [t.item.key]: stamp }; });
      setRecycle({ ...recycle, taken });
      saveRecycle({ ...recycle, taken });
      onTaken(state.ok.flatMap((t) => (t.item.fresh ? [t.item.fresh.inboxId] : [])));
    } catch (e) {
      const why = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      message.error(`${why || 'Mất kết nối khi tạo lịch.'} Xem Lịch đăng trước khi bấm lại, có thể một số bài đã được tạo.`, 12);
    } finally {
      if (runNo.current === no) { setRun(null); setQueue(null); setReload((n) => n + 1); } // đọc lại lịch rồi mới cho bấm tiếp
    }
  };
  const stop = () => { runNo.current += 1; setRun(null); };

  const minutes = Math.max(1, Math.ceil(plans.flatMap((g) => g.items).reduce((n, x) => n + (x.old ? LOAD_SECONDS.old : LOAD_SECONDS.fresh), 0) / LOADERS / 60));
  const confirm = () => Modal.confirm({
    title: `Lên lịch ${total} bài cho ${day === 0 ? 'hôm nay' : 'ngày mai'}?`,
    content: `App tải nội dung từng bài rồi rải đều từ ${day === 0 ? 'bây giờ' : hours.start} tới ${hours.end}, cho ${plans.filter((g) => g.items.length).length} nhóm. Tải mất khoảng ${minutes} phút, trong lúc đó giữ màn này mở.`,
    okText: 'Lên lịch', cancelText: 'Xem lại', onOk: () => { void start(); },
  });

  const pagePicker = (id: string, pages: { pageId: string; name: string }[]) => {
    const off = settings.pagesOff[id] || [];
    return (
      <Popover trigger="click" placement="bottomRight" content={(
        <Checkbox.Group className="dp-pages" value={pages.filter((p) => !off.includes(p.pageId)).map((p) => p.pageId)}
          onChange={(on) => save({ ...settings, pagesOff: { ...settings.pagesOff, [id]: pages.filter((p) => !on.includes(p.pageId)).map((p) => p.pageId) } })}
          options={pages.map((p) => ({ value: p.pageId, label: p.name }))} />
      )}>
        <Button>{pages.filter((p) => !off.includes(p.pageId)).length} Trang <DownOutlined /></Button>
      </Popover>
    );
  };

  const noteOf = (g: (typeof plans)[number]) => {
    const off = settings.pagesOff[g.id] || [];
    if (settings.groupsOff[g.id]) return 'Đang tắt';
    if (g.pages.length === 0) return 'Chưa có Trang nào đăng được vào nhóm này trong 7 ngày qua';
    if (g.pages.every((p) => off.includes(p.pageId))) return 'Chưa chọn Trang nào';
    if (g.target === 0) return 'Điền số bài mỗi ngày để lên bài';
    if (g.need === 0) return `Đã có ${g.have} bài, đủ rồi`;
    const old = g.items.filter((x) => x.old).length;
    const fresh = g.items.length - old;
    const parts = [fresh && `${fresh} bài mới`, old && `${old} bài cũ`].filter(Boolean).join(' và ');
    const short = g.need - g.items.length;
    if (g.items.length === 0) return `Hết bài hợp nhóm này, còn thiếu ${short} bài. Thêm nguồn hoặc dán link`;
    return `${g.have ? `Đã có ${g.have} bài, thêm` : 'Thêm'} ${parts}${short ? `, còn thiếu ${short}` : ''}`;
  };

  const allLoaded = !!run && run.done === run.total;
  return (
    <div className="ch">
      <div className="ch-top">{modeTabs}</div>
      {failed ? (
        <div className="ch-center"><Empty description="Không tải được lịch đăng. Kiểm tra máy chủ rồi thử lại."><Button onClick={() => setReload((n) => n + 1)}>Tải lại</Button></Empty></div>
      ) : !queue || autoDay === null ? <div className="ch-center"><Spin /></div> : (
        <section className="lk rs">
          {!group ? (
            <header className="rs-head">
              <Button icon={<ArrowLeftOutlined />} onClick={onBack}>Gợi ý</Button>
              <h2>Lên bài cho mọi nhóm</h2>
              <Segmented value={day} onChange={(v) => setPickedDay(v as 0 | 1)} options={[{ value: 0, label: 'Hôm nay', disabled: todayLeft < 30 }, { value: 1, label: 'Ngày mai' }]} />
              <Button type="primary" disabled={total === 0} onClick={confirm}>Lên lịch {total} bài</Button>
            </header>
          ) : (
            <header className="rs-head">
              <Button icon={<ArrowLeftOutlined />} onClick={() => open('')}>Tất cả nhóm</Button>
              <h2>{nameOf(group.id)}</h2>
              <label className="gs-lane"><span>Bù bằng bài cũ khi thiếu</span>
                <Switch checked={!settings.noRecycle[group.id]} onChange={(on) => save({ ...settings, noRecycle: { ...settings.noRecycle, [group.id]: !on } })} /></label>
              {pagePicker(group.id, group.pages)}
            </header>
          )}
          {!group ? (
            <div className="rs-rows">
              {plans.map((g) => (
                <div key={g.id} className={`rs-row dp-row ${settings.groupsOff[g.id] ? 'is-off' : ''}`}>
                  <Checkbox aria-label={`Lên bài cho ${nameOf(g.id)}`} checked={!settings.groupsOff[g.id]}
                    onChange={(e) => save({ ...settings, groupsOff: { ...settings.groupsOff, [g.id]: !e.target.checked } })} />
                  <div className="rs-name"><b>{nameOf(g.id)}</b><span>{noteOf(g)}</span></div>
                  <label className="gs-lane"><span>Mỗi ngày</span>
                    <InputNumber min={0} max={100} value={g.target} onChange={(v) => { if (v !== null) save({ ...settings, targets: { ...settings.targets, [g.id]: v } }); }} /></label>
                  {g.pages.length > 0 && pagePicker(g.id, g.pages)}
                  <Button disabled={g.items.length === 0} onClick={() => open(g.id)}>Xem bài</Button>
                </div>
              ))}
            </div>
          ) : (
            <div className="gs-scroll">
              {group.items.length === 0 ? <div className="ch-center"><Empty description={noteOf(group)} /></div> : (
                <div className="ch-grid">
                  {group.items.map(({ key, url, fresh, old, why }) => {
                    const cover = img(fresh?.previewCover || fresh?.images?.[0]);
                    const text = stripSourceHashtags(fresh?.caption || fresh?.title || old?.title || '') || 'Bài không có chữ';
                    return (
                      <article key={key} className="ch-card gs-card is-checked">
                        <div className="ch-card-media">{cover ? <img src={cover} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />
                          : <div className="ch-card-text">{text.slice(0, 160)}</div>}</div>
                        <div className="ch-card-body">
                          <p className="ch-card-caption" title={text}>{text}</p>
                          <p className={old ? 'dp-old' : 'ch-card-why'}>{why}</p>
                          <div className="gs-src"><b>{fresh?.sourceGroup || fresh?.author || ''}</b>
                            {old && <span>Đăng lần cuối {dayjs(old.last).format('DD/MM/YYYY')}, đã lên {old.times} lần</span>}</div>
                          <footer className="gs-foot">
                            <Button size="small" icon={<CloseOutlined />} onClick={() => drop(group.id, key)}>Đổi bài khác</Button>
                            <Tooltip title="Mở bài gốc"><Button size="small" icon={<ExportOutlined />} href={url} target="_blank" rel="noopener noreferrer" aria-label="Mở bài gốc" /></Tooltip>
                          </footer>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </section>
      )}
      <Modal open={!!run} closable={false} maskClosable={false} keyboard={false} title={run?.sending ? 'Đang tạo lịch' : allLoaded ? 'Có bài không tải được' : 'Đang tải nội dung bài'}
        footer={run?.sending ? null : [
          <Button key="stop" onClick={stop}>{allLoaded ? 'Thôi, không lên lịch' : 'Dừng'}</Button>,
          allLoaded && <Button key="go" type="primary" disabled={run.ok.length === 0} onClick={() => void send(run, runNo.current)}>Lên lịch {run.ok.length} bài tải được</Button>,
        ]}>
        {run && (
          <>
            <Progress percent={Math.round((run.done / run.total) * 100)} format={() => `${run.done}/${run.total}`} />
            {run.errors.length > 0 && (
              <div className="dp-errors">
                <b>{run.errors.length} bài lỗi</b>
                {run.errors.map((e) => <p key={e.url}>{e.why}. <a href={e.url} target="_blank" rel="noopener noreferrer">Mở bài gốc</a></p>)}
              </div>
            )}
            {!allLoaded && <p className="dp-note">Chưa có bài nào được tạo cho tới khi tải xong.</p>}
          </>
        )}
      </Modal>
    </div>
  );
}
