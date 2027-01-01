import { useMemo, useState } from 'react';
import { Button, Dropdown, Input, InputNumber, Modal, Select, Switch, message } from 'antd';
import { EllipsisOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../../config/axios';
import SourceLogo, { sourceKindLabel } from './SourceLogo';
import { DEFAULT_REVIEW_LIMIT, type ReviewMedia } from '../../utils/reviewDeck';

export interface ContinuousSource {
  id: number;
  name: string;
  url: string;
  type: string;
  laneId?: number | null;
  logoUrl?: string | null;
  /** null = không cào liên tục, true = đang cào, false = tạm tắt */
  continuous?: boolean | null;
  lastScannedAt?: string | null;
  lastScanStatus?: string | null;
  lastScanError?: string | null;
  lastNewCount?: number | null;
  /** Số bài đọc được ở lượt gần nhất (gồm bài đã lấy từ trước) */
  lastReadCount?: number | null;
  /** Lưu ý dù lượt quét thành công, VD có thể sót bài */
  lastScanNote?: string | null;
}

interface ScanState {
  /** false = máy này không tự lấy bài */
  machineEnabled?: boolean;
  enabled?: boolean;
  keywordRunning?: boolean;
  peekMinutes?: number;
  /** Facebook chặn xem không cần nick: page tạm cào bằng nick */
  peekPaused?: boolean;
  /** Nguồn đang được ngó không cần nick */
  peekIds?: number[];
  keywordPausedUntil?: string | null;
  targetMinutes?: number;
  targetParallel?: number;
  targetNicks?: number;
  targetRunning?: boolean;
  targetNextRunAt?: string | null;
  targetCurrentSource?: string | null;
  targetLastDurationSec?: number;
  /** Giây cho mỗi nguồn ở lượt gần nhất (0 = chưa đo) */
  targetSecPerSource?: number;
  /** Nguồn phải chờ vòng sau vì mọi nick đã đủ lượt mở trong giờ */
  targetWaiting?: number;
  nickOpensPerHour?: number;
}

interface AddResult {
  url: string;
  status: 'ADDED' | 'ENABLED' | 'ALREADY' | 'ERROR';
  error?: string;
  source?: ContinuousSource;
}

export interface SourceLane {
  id: number;
  name: string;
  /** null = mọi bài */
  reviewMedia?: ReviewMedia;
  keywordMinLikes?: number | null;
  /** Chỉ nhận bài có caption tiếng này, null = mọi tiếng */
  captionLang?: 'VI' | 'EN' | null;
  reviewLimit?: number | null;
  /** Bỏ clip ghép khung và clip gắn hashtag AI */
  rawOnly?: boolean | null;
}

export const isTikTokTag = (s: { type?: string }) => s.type === 'TIKTOK_TAG';
export const isKeywordSource = (s: { type?: string; url: string }) => isTikTokTag(s) || (s.type === 'THREADS' && s.url.includes('/search?'));
/** Công tắc của máy: bật khi được phép tự lấy bài và có ít nhất một vòng đang chạy. */
export const machineOn = (s: { machineEnabled?: boolean; enabled?: boolean; targetMinutes?: number } | null) =>
  !!s && s.machineEnabled !== false && ((s.targetMinutes ?? 0) > 0 || !!s.enabled);

interface Props {
  onMachineChange: (on: boolean) => void;
  onLaneSaved: (lane: SourceLane) => void;
  onOpenNicks: () => void;
  open: boolean;
  onClose: () => void;
  sources: ContinuousSource[];
  lanes: SourceLane[];
  defaultLaneId: number | null;
  scan: ScanState | null;
  intervalOptions: { value: number; label: string }[];
  onIntervalChange: (minutes: number) => void;
  onParallelChange: (n: number) => void;
  onScanNow: () => void;
  onScanSource: (id: number) => void;
  onReload: () => Promise<unknown> | void;
}

type LaneKey = number | 'NONE';

const RESULT_TEXT: Record<AddResult['status'], string> = {
  ADDED: 'Đã thêm',
  ENABLED: 'Đã có sẵn, vừa bật cào liên tục',
  ALREADY: 'Đang cào rồi',
  ERROR: 'Không thêm được',
};

const timeText = (v?: string | null) => {
  if (!v) return 'Chưa cào lần nào';
  const d = dayjs(v);
  return d.isSame(dayjs(), 'day') ? d.format('HH:mm') : d.format('DD/MM HH:mm');
};

const minutesText = (m: number) => (m < 60 ? `${m} phút` : `${(Math.round(m / 6) / 10).toLocaleString('vi-VN')} giờ`);

/**
 * Mỗi dòng một nguồn: link, @tài khoản Threads hoặc từ khoá, có thể ghi "| tên tuyến" ở cuối.
 * Dòng toàn link thì cho dán nhiều link cách nhau bằng dấu cách, dấu phẩy; dòng từ khoá giữ nguyên cả cụm.
 */
export const parseSourceLines = (text: string): string[] =>
  text.split('\n').flatMap((l) => (l.includes('|') || !/https?:\/\/|www\./i.test(l) ? l.includes('|') ? [l] : l.split(',') : l.split(/[\s,]+/))).map((l) => l.trim()).filter((l) => l && !l.startsWith('|'));

/** Một vòng cào hết bao lâu: lấy cái lâu hơn giữa thời gian mở từng nguồn và trần lượt mỗi giờ của nick. */
export const estimateRound = (sources: number, nicks: number, parallel: number, secPerSource: number, perHour: number, everyMinutes: number) => {
  const lanes = Math.max(1, Math.min(parallel, nicks, sources));
  const byTime = (sources * secPerSource) / lanes / 60;
  const byLimit = nicks > 0 ? (sources / (nicks * perHour)) * 60 : 0;
  return {
    minutes: Math.max(1, Math.ceil(Math.max(byTime, byLimit))),
    /** Chậm vì mở lần lượt từng nguồn (tăng "Cùng lúc" sẽ nhanh hơn), không phải vì trần lượt của nick */
    slowByTime: byTime > byLimit,
    nicksNeeded: Math.max(2, Math.ceil((sources * 60) / (perHour * Math.max(15, everyMinutes)))),
  };
};


/** "Thêm page, group": bấm tuyến bên trái, bên phải là nguồn của tuyến đó; dán link là thêm vào tuyến đang mở. */
export default function ContinuousSources(p: Props) {
  const [links, setLinks] = useState('');
  const [laneId, setLaneId] = useState<LaneKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<AddResult[]>([]);
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null);
  const [find, setFind] = useState('');
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [tuning, setTuning] = useState(false);

  const on = machineOn(p.scan);
  const live = useMemo(() => new Set(on ? p.scan?.peekIds || [] : []), [on, p.scan?.peekIds]);
  // Page đang được xem lại đều (không cần nick) thì lượt nick lỗi không phải chuyện cần xem
  const isFailed = (s: ContinuousSource) => (s.lastScanStatus === 'ERROR' || s.lastScanStatus === 'RETRY') && !live.has(s.id);

  const groups = useMemo(() => {
    const shown = p.sources.filter((s) => s.type === 'GROUP' || s.type === 'PAGE' || typeof s.continuous === 'boolean');
    const order: { key: LaneKey; name: string }[] = [...p.lanes.map((l) => ({ key: l.id as LaneKey, name: l.name })), { key: 'NONE', name: 'Chưa xếp tuyến' }];
    return order
      .map((l) => {
        const own = p.sources.filter((s) => (s.laneId ?? 'NONE') === l.key && s.type !== 'TELEGRAM');
        const items = shown
          .filter((s) => (s.laneId ?? 'NONE') === l.key)
          .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
        return { ...l, items, others: own.length - items.length, on: items.filter((s) => s.continuous).length, problems: items.filter((s) => s.continuous && (isFailed(s) || s.lastScanNote)).length };
      })
      .filter((g) => g.key !== 'NONE' || g.items.length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.sources, p.lanes, live]);

  const activeCount = groups.reduce((n, g) => n + g.on, 0);
  const minutes = p.scan?.targetMinutes ?? 0;
  const lastSec = p.scan?.targetLastDurationSec ?? 0;
  const nicks = p.scan?.targetNicks ?? 0;
  const parallel = p.scan?.targetParallel ?? 1;
  // Tuyến đang mở: tuyến vừa bấm, tuyến đang xem ở Hộp bài, rồi tới tuyến đầu tiên có nguồn
  const current = groups.find((g) => g.key === (laneId ?? p.defaultLaneId)) ?? groups.find((g) => g.items.length > 0) ?? groups[0];
  const lane: LaneKey = current?.key ?? 'NONE';
  const parsed = parseSourceLines(links);
  const fbActive = p.sources.filter((s) => s.continuous && (s.type === 'GROUP' || s.type === 'PAGE')).length;
  const round = estimateRound(fbActive, nicks, parallel, p.scan?.targetSecPerSource || 35, p.scan?.nickOpensPerHour || 30, minutes);
  const problemCount = groups.reduce((n, g) => n + g.problems, 0);
  const q = find.trim().toLowerCase();
  const filtering = q !== '' || onlyProblems;
  const shownGroups = !filtering ? groups : groups
    .map((g) => ({ ...g, items: g.items.filter((s) => (!q || `${s.name} ${s.url}`.toLowerCase().includes(q)) && (!onlyProblems || (!!s.continuous && (isFailed(s) || !!s.lastScanNote)))) }))
    .filter((g) => g.items.length > 0);
  const laneOptions = [...p.lanes.map((l) => ({ value: l.id as LaneKey, label: l.name })), { value: 'NONE' as LaneKey, label: 'Chưa xếp tuyến' }];
  const add = async () => {
    if (parsed.length === 0) return;
    setBusy(true);
    try {
      const res = await api.post('/viral-sources/continuous', { urls: parsed, laneId: lane === 'NONE' ? null : lane });
      const rs: AddResult[] = res.data?.results || [];
      setResults(rs);
      // Link hỏng giữ lại trong ô để sửa, link thêm được thì xoá
      setLinks(rs.filter((r) => r.status === 'ERROR').map((r) => r.url).join('\n'));
      await p.onReload();
    } catch (err: any) {
      message.error(err?.response?.data?.error || 'Không thêm được nguồn.');
    } finally {
      setBusy(false);
    }
  };

  const patch = async (ids: number[], body: Record<string, unknown>) => {
    setBusy(true);
    const done = await Promise.allSettled(ids.map((id) => api.patch(`/viral-sources/${id}`, body)));
    if (done.some((d) => d.status === 'rejected')) message.error('Có nguồn chưa lưu được thay đổi.');
    await p.onReload();
    setBusy(false);
  };

  const saveLane = async (id: number, body: Partial<SourceLane>) => {
    try {
      const res = await api.put(`/content-lanes/${id}`, body);
      p.onLaneSaved(res.data);
    } catch {
      message.error('Không lưu được cài đặt tuyến.');
    }
  };

  const remove = async (s: ContinuousSource) => {
    try {
      await api.delete(`/viral-sources/${s.id}`);
      await p.onReload();
    } catch {
      message.error('Không xoá được từ khoá.');
    }
  };

  const saveName = async () => {
    if (!renaming) return;
    const { id, name } = renaming;
    setRenaming(null);
    if (name.trim() && name.trim() !== p.sources.find((s) => s.id === id)?.name) await patch([id], { name: name.trim() });
  };

  const rowMeta = (s: ContinuousSource) => {
    if (s.continuous && live.has(s.id)) return 'Có bài mới là lấy ngay';
    if (!s.lastScannedAt) return 'Chưa cào';
    return `${timeText(s.lastScannedAt)} · ${s.lastNewCount ?? 0} bài mới`;
  };

  const renderRow = (s: ContinuousSource) => (
    <div key={s.id} className={`ls-row ${s.continuous ? '' : 'is-off'}`}>
      {!isKeywordSource(s) && <SourceLogo url={s.url} type={s.type} logoUrl={s.logoUrl} name={s.name} size={24} />}
      <div className="ls-row-main">
        {renaming?.id === s.id ? (
          <Input
            size="small"
            autoFocus
            value={renaming.name}
            onChange={(e) => setRenaming({ id: s.id, name: e.target.value })}
            onBlur={saveName}
            onPressEnter={(e) => e.currentTarget.blur()}
            aria-label="Tên nguồn"
          />
        ) : (
          <span className="ls-row-name" title={isKeywordSource(s) ? s.name : `${s.name} · ${sourceKindLabel(s.type, s.url)}`}>{isKeywordSource(s) ? s.name.replace(/^(Threads:|TikTok)\s*/, '') : s.name}</span>
        )}
        {!isFailed(s) && !s.lastScanNote && <span className="ls-row-meta">{rowMeta(s)}</span>}
        {isFailed(s) && <span className="ls-row-err">{s.lastScanError || 'Lỗi khi cào'}</span>}
        {!isFailed(s) && s.lastScanNote && <span className="ls-row-note">{s.lastScanNote}</span>}
      </div>
      <Switch size="small" checked={!!s.continuous} disabled={busy} onChange={(v) => patch([s.id], { continuous: v })} aria-label={`Cào liên tục ${s.name}`} />
      <Dropdown
        trigger={['click']}
        menu={{
          items: [
            { key: 'scan', label: 'Cào nguồn này ngay' },
            ...(isKeywordSource(s) ? [{ key: 'delete', label: 'Xoá từ khoá', danger: true }] : []),
            { key: 'open', label: 'Mở trang nguồn', disabled: !s.url.startsWith('http') },
            { key: 'rename', label: 'Đổi tên' },
            {
              key: 'lane',
              label: 'Chuyển sang tuyến',
              children: laneOptions.map((o) => ({ key: `lane:${o.value}`, label: o.label, disabled: (s.laneId ?? 'NONE') === o.value })),
            },
          ],
          onClick: ({ key }) => {
            if (key === 'scan') p.onScanSource(s.id);
            else if (key === 'delete') void remove(s);
            else if (key === 'open') window.open(s.url, '_blank', 'noopener');
            else if (key === 'rename') setRenaming({ id: s.id, name: s.name });
            else if (key.startsWith('lane:')) patch([s.id], { laneId: key === 'lane:NONE' ? null : Number(key.slice(5)) });
          },
        }}
      >
        <Button type="text" size="small" icon={<EllipsisOutlined />} aria-label={`Thao tác với ${s.name}`} />
      </Dropdown>
    </div>
  );

  const renderItems = (items: ContinuousSource[]) => {
    const keywords = items.filter((s) => isKeywordSource(s) && !isTikTokTag(s));
    const tags = items.filter(isTikTokTag);
    const pages = items.filter((s) => !isKeywordSource(s));
    return (
      <>
        {pages.length > 0 && <div className="ls-sub">Page, group, kênh</div>}
        {pages.map(renderRow)}
        {tags.length > 0 && <div className="ls-sub">Hashtag TikTok</div>}
        {tags.length > 0 && <div className="ls-keywords">{tags.map(renderRow)}</div>}
        {keywords.length > 0 && <div className="ls-sub">Từ khoá Threads</div>}
        {keywords.length > 0 && <div className="ls-keywords">{keywords.map(renderRow)}</div>}
      </>
    );
  };
  const rules = p.lanes.find((l) => l.id === lane);
  const running = !!p.scan?.targetRunning || !!p.scan?.keywordRunning;
  const statusText = !on ? 'Đang tắt. Bài đã lên lịch vẫn đăng bình thường.'
    : p.scan?.targetRunning ? `Đang cào ${p.scan.targetCurrentSource || '…'}`
      : p.scan?.keywordRunning ? 'Đang tìm theo từ khoá'
        : p.scan?.peekPaused ? `Đang theo dõi ${activeCount} nguồn. Facebook đang chặn xem nhanh, page tạm cào bằng nick.`
          : `Đang theo dõi ${activeCount} nguồn. Page được xem lại khoảng ${p.scan?.peekMinutes || 3} phút một lần, group cào bằng nick.`;

  return (
    <Modal title="Thêm page, group" open={p.open} onCancel={p.onClose} footer={null} width={920} centered afterClose={() => { setResults([]); setLaneId(null); }} className="ls-modal">
      <div className="ls-machine">
        <Switch checked={on} onChange={p.onMachineChange} aria-label="Máy này tự lấy bài" />
        <div>
          <b>Máy này tự lấy bài</b>
          <span title={statusText}>{statusText}</span>
        </div>
        <Button size="small" type="text" aria-expanded={tuning} onClick={() => setTuning((v) => !v)}>{tuning ? 'Ẩn tuỳ chỉnh' : 'Tuỳ chỉnh'}</Button>
        <Button size="small" onClick={p.onScanNow} disabled={activeCount === 0} loading={running}>Cào ngay</Button>
      </div>
      {tuning && (
        <div className="ls-settings">
          <label>
            <span>Nick quét lại</span>
            <Select size="small" value={minutes} options={p.intervalOptions} onChange={p.onIntervalChange} popupMatchSelectWidth={false} />
          </label>
          <label>
            <span>Cùng lúc</span>
            <Select
              size="small"
              value={parallel}
              options={[1, 2, 3, 4, 6].map((n) => ({ value: n, label: `${n} nguồn` }))}
              onChange={p.onParallelChange}
              popupMatchSelectWidth={false}
            />
          </label>
          <Button type="link" size="small" onClick={p.onOpenNicks}>Chọn nick để cào</Button>
          {minutes > 0 && fbActive > 0 && nicks > 0 && (
            <p>
              {`${fbActive} group, page với ${nicks} nick: khoảng ${minutesText(round.minutes)} một vòng.`}
              {nicks < round.nicksNeeded && ` Nên có ${round.nicksNeeded} nick để giữ nhịp ${minutesText(minutes)}.`}
              {nicks > parallel && round.slowByTime && round.minutes > minutes && ` Đang có ${nicks} nick, tăng "Cùng lúc" để cào nhanh hơn.`}
              {!!p.scan?.targetWaiting && ` ${p.scan.targetWaiting} nguồn đang chờ vòng sau vì nick đã đủ ${p.scan.nickOpensPerHour || 30} lượt trong giờ.`}
            </p>
          )}
        </div>
      )}
      {on && minutes > 0 && fbActive > 0 && nicks === 0 && (
        <div className="ls-warn">Chưa có nick nào cào được, nên group kín sẽ không lấy được bài. <button type="button" onClick={p.onOpenNicks}>Mở mục Kết nối</button></div>
      )}
      {parallel > 1 && nicks > 0 && nicks < parallel && (
        <div className="ls-warn">Đang có {nicks} nick dùng được nên chỉ cào {nicks} nguồn cùng lúc. Mỗi nick chỉ mở một nguồn để tránh bị Facebook chặn.</div>
      )}
      {minutes > 0 && lastSec > minutes * 60 && (
        <div className="ls-warn">Lượt vừa rồi mất {Math.round(lastSec / 60)} phút, lâu hơn nhịp {minutes} phút. Máy mạnh thì tăng "Cùng lúc", không thì chọn nhịp thưa hơn.</div>
      )}
      {p.scan?.keywordPausedUntil && (
        <div className="ls-warn">Threads hoặc TikTok đang không trả kết quả tìm. Tự thử lại lúc {dayjs(p.scan.keywordPausedUntil).format('HH:mm')}.</div>
      )}

      <div className="ls-body">
        <nav className="ls-nav" aria-label="Tuyến">
          <Input allowClear size="small" placeholder="Tìm nguồn" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Tìm nguồn" />
          <div className="ls-nav-list">
            {groups.map((g) => (
              <button
                key={g.key}
                type="button"
                className={!filtering && g.key === lane ? 'is-active' : ''}
                aria-current={!filtering && g.key === lane}
                onClick={() => { setLaneId(g.key); setFind(''); setOnlyProblems(false); setResults([]); }}
              >
                <span>{g.name}</span>
                <em title={g.problems > 0 ? `${g.problems} nguồn cần xem` : undefined} className={g.problems > 0 ? 'is-warn' : ''}>{g.on || ''}</em>
              </button>
            ))}
          </div>
          {(problemCount > 0 || onlyProblems) && (
            <Button size="small" block type={onlyProblems ? 'primary' : 'default'} onClick={() => setOnlyProblems((v) => !v)}>
              {onlyProblems ? 'Xem lại theo tuyến' : `${problemCount} nguồn cần xem`}
            </Button>
          )}
        </nav>

        <div className="ls-pane">
          {filtering ? (
            <>
              {shownGroups.length === 0 && <div className="ls-empty">Không có nguồn nào khớp.</div>}
              {shownGroups.map((g) => (
                <section key={g.key}>
                  <div className="ls-pane-head"><b>{g.name}</b></div>
                  {renderItems(g.items)}
                </section>
              ))}
            </>
          ) : current && (
            <>
              <div className="ls-pane-head">
                <b>{current.name}</b>
                <span>{current.items.length > 0 ? `${current.on}/${current.items.length} nguồn đang cào` : ''}</span>
                {current.items.length > 0 && (
                  <Switch
                    size="small"
                    checked={current.on === current.items.length}
                    disabled={busy}
                    onChange={(v) => patch(current.items.filter((s) => !!s.continuous !== v).map((s) => s.id), { continuous: v })}
                    aria-label={`Cào cả tuyến ${current.name}`}
                  />
                )}
              </div>
              <div className="ls-add">
                <Input.TextArea
                  value={links}
                  onChange={(e) => setLinks(e.target.value)}
                  autoSize={{ minRows: 1, maxRows: 8 }}
                  placeholder="Dán link, gõ từ khoá Threads hoặc #hashtag TikTok, mỗi dòng một nguồn"
                  aria-label={`Thêm nguồn vào ${current.name}`}
                />
                <Button type="primary" loading={busy && parsed.length > 0} disabled={parsed.length === 0} onClick={add}>
                  Thêm{parsed.length > 1 ? ` ${parsed.length} nguồn` : ''}
                </Button>
              </div>
              {results.length > 0 && (
                <div className="ls-results">
                  {results.map((r) => (
                    <div key={r.url} className={r.status === 'ERROR' ? 'is-err' : ''}>
                      <span>{r.source?.name || r.url}</span>
                      <span>{r.error || RESULT_TEXT[r.status]}</span>
                    </div>
                  ))}
                </div>
              )}
              {rules && current.items.length > 0 && (
                <div className="ls-rules" key={rules.id}>
                  <label>
                    <span>Lấy</span>
                    <Select
                      size="small"
                      value={rules.reviewMedia || 'ALL'}
                      options={[{ value: 'ALL', label: 'Mọi bài' }, { value: 'MEDIA', label: 'Có ảnh, video' }, { value: 'VIDEO', label: 'Chỉ video' }]}
                      onChange={(v) => void saveLane(rules.id, { reviewMedia: v === 'ALL' ? null : (v as ReviewMedia) })}
                      popupMatchSelectWidth={false}
                    />
                  </label>
                  <label>
                    <span>Tối đa</span>
                    <InputNumber key={`l${rules.reviewLimit}`} size="small" min={5} max={300} defaultValue={rules.reviewLimit ?? DEFAULT_REVIEW_LIMIT}
                      onBlur={(e) => { const n = Number(e.target.value); if (n && n !== (rules.reviewLimit ?? DEFAULT_REVIEW_LIMIT)) void saveLane(rules.id, { reviewLimit: n }); }} />
                    <span>bài mỗi lượt duyệt</span>
                  </label>
                  {current.items.some((s) => isKeywordSource(s) || s.url.includes('/tiktok/user/')) && (
                    <label>
                      <span title="Áp dụng cho từ khoá Threads, hashtag và kênh TikTok">Từ</span>
                      <InputNumber key={`k${rules.keywordMinLikes}`} size="small" min={0} max={1000000} defaultValue={rules.keywordMinLikes ?? 100}
                        onBlur={(e) => { const n = Number(e.target.value); if (e.target.value !== '' && n !== (rules.keywordMinLikes ?? 100)) void saveLane(rules.id, { keywordMinLikes: n }); }} />
                      <span>thích</span>
                    </label>
                  )}
                  <label>
                    <span>Caption</span>
                    <Select
                      size="small"
                      value={rules.captionLang || 'ALL'}
                      options={[{ value: 'ALL', label: 'Mọi tiếng' }, { value: 'VI', label: 'Tiếng Việt' }, { value: 'EN', label: 'Tiếng Anh' }]}
                      onChange={(v) => void saveLane(rules.id, { captionLang: v === 'ALL' ? null : (v as 'VI' | 'EN') })}
                      popupMatchSelectWidth={false}
                    />
                  </label>
                  <label title="Bỏ clip ghép khung, dải màu và clip gắn hashtag AI">
                    <Switch size="small" checked={!!rules.rawOnly} onChange={(v) => void saveLane(rules.id, { rawOnly: v })} />
                    <span>Chỉ clip thô, không khung</span>
                  </label>
                </div>
              )}
              {current.items.length > 0 ? renderItems(current.items) : <div className="ls-empty">Tuyến này chưa có nguồn. Dán link hoặc gõ từ khoá ở trên để thêm.</div>}
              {current.others > 0 && <div className="ls-more">Ngoài ra có {current.others} báo và kênh khác, quản lý trong Kho nguồn.</div>}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
