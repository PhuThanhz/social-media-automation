import { useMemo, useState } from 'react';
import { Button, Dropdown, Input, Modal, Select, Switch, message } from 'antd';
import { EllipsisOutlined, RightOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import api from '../../config/axios';
import SourceLogo, { sourceKindLabel } from './SourceLogo';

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
  targetMinutes?: number;
  targetParallel?: number;
  targetNicks?: number;
  targetRunning?: boolean;
  targetNextRunAt?: string | null;
  targetCurrentSource?: string | null;
  targetLastDurationSec?: number;
}

interface AddResult {
  url: string;
  status: 'ADDED' | 'ENABLED' | 'ALREADY' | 'ERROR';
  error?: string;
  source?: ContinuousSource;
}

interface Props {
  open: boolean;
  onClose: () => void;
  sources: ContinuousSource[];
  lanes: { id: number; name: string }[];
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

const isFailed = (s: ContinuousSource) => s.lastScanStatus === 'ERROR' || s.lastScanStatus === 'RETRY';

/** "Nguồn theo tuyến": mỗi tuyến gom group/page thành một cụm, bật/tắt cả cụm hoặc từng nguồn, dán link là thêm. */
export default function ContinuousSources(p: Props) {
  const [links, setLinks] = useState('');
  const [laneId, setLaneId] = useState<LaneKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<AddResult[]>([]);
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null);
  const [toggled, setToggled] = useState<Set<LaneKey>>(new Set());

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
  }, [p.sources, p.lanes]);

  const activeCount = groups.reduce((n, g) => n + g.on, 0);
  const minutes = p.scan?.targetMinutes ?? 0;
  const lastSec = p.scan?.targetLastDurationSec ?? 0;
  const nicks = p.scan?.targetNicks ?? 0;
  const parallel = p.scan?.targetParallel ?? 1;
  // Đang xem "Tất cả" thì bắt chọn tuyến, tránh nguồn mới rơi vào chỗ chưa xếp
  const lane: LaneKey | undefined = laneId ?? p.defaultLaneId ?? undefined;
  const parsed = links.split(/[\s,]+/).map((l) => l.trim()).filter(Boolean);
  const laneOptions = [...p.lanes.map((l) => ({ value: l.id as LaneKey, label: l.name })), { value: 'NONE' as LaneKey, label: 'Chưa xếp tuyến' }];
  // Tuyến có nguồn thì mở sẵn; tuyến trống gập lại
  const isOpen = (g: { key: LaneKey; items: unknown[] }) => (g.items.length > 0) !== toggled.has(g.key);
  const toggle = (key: LaneKey) =>
    setToggled((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const add = async () => {
    if (parsed.length === 0 || lane === undefined) return;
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

  const saveName = async () => {
    if (!renaming) return;
    const { id, name } = renaming;
    setRenaming(null);
    if (name.trim() && name.trim() !== p.sources.find((s) => s.id === id)?.name) await patch([id], { name: name.trim() });
  };

  const renderRow = (s: ContinuousSource) => (
    <div key={s.id} className={`ls-row ${s.continuous ? '' : 'is-off'}`}>
      <SourceLogo url={s.url} type={s.type} logoUrl={s.logoUrl} name={s.name} size={30} />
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
          <span className="ls-row-name" title={s.name}>{s.name}</span>
        )}
        <span className="ls-row-meta">
          {sourceKindLabel(s.type, s.url)} · {timeText(s.lastScannedAt)}
          {s.lastScannedAt && !isFailed(s) && (s.lastReadCount != null ? ` · đọc ${s.lastReadCount} bài, ${s.lastNewCount ?? 0} bài mới` : ` · ${s.lastNewCount ?? 0} bài mới`)}
        </span>
        {isFailed(s) && <span className="ls-row-err">{s.lastScanError || 'Lỗi khi cào'}</span>}
        {!isFailed(s) && s.lastScanNote && <span className="ls-row-note">{s.lastScanNote}</span>}
      </div>
      <Switch size="small" checked={!!s.continuous} disabled={busy} onChange={(v) => patch([s.id], { continuous: v })} aria-label={`Cào liên tục ${s.name}`} />
      <Dropdown
        trigger={['click']}
        menu={{
          items: [
            { key: 'scan', label: 'Cào nguồn này ngay' },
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

  return (
    <Modal title="Nguồn theo tuyến" open={p.open} onCancel={p.onClose} footer={null} width={760} afterClose={() => setResults([])} className="ls-modal">
      <div className="ls-settings">
        <label>
          <span>Cào lại</span>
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
        <span className="ls-status">
          {p.scan?.targetRunning
            ? `Đang cào ${p.scan.targetCurrentSource || '…'}`
            : minutes > 0
              ? `${activeCount} nguồn${p.scan?.targetNextRunAt ? `, lần tới ${dayjs(p.scan.targetNextRunAt).format('HH:mm')}` : ''}`
              : 'Đang tắt'}
        </span>
        <Button size="small" onClick={p.onScanNow} disabled={activeCount === 0} loading={!!p.scan?.targetRunning}>Cào ngay</Button>
      </div>
      {parallel > 1 && nicks > 0 && nicks < parallel && (
        <div className="ls-warn">Đang có {nicks} nick dùng được nên chỉ cào {nicks} nguồn cùng lúc. Mỗi nick chỉ mở một nguồn để tránh bị Facebook chặn.</div>
      )}
      {minutes > 0 && lastSec > minutes * 60 && (
        <div className="ls-warn">Lượt vừa rồi mất {Math.round(lastSec / 60)} phút, lâu hơn nhịp {minutes} phút. Máy mạnh thì tăng "Cùng lúc", không thì chọn nhịp thưa hơn.</div>
      )}

      <div className="ls-add">
        <Input.TextArea
          value={links}
          onChange={(e) => setLinks(e.target.value)}
          autoSize={{ minRows: 1, maxRows: 8 }}
          placeholder="Dán link group, page hoặc báo, mỗi dòng một link"
          aria-label="Link nguồn"
        />
        <Select<LaneKey> value={lane} placeholder="Chọn tuyến" onChange={setLaneId} options={laneOptions} popupMatchSelectWidth={false} aria-label="Thêm vào tuyến" />
        <Button type="primary" loading={busy && parsed.length > 0} disabled={parsed.length === 0 || lane === undefined} onClick={add}>
          Thêm{parsed.length > 1 ? ` ${parsed.length} link` : ''}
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

      <div className="ls-list">
        {groups.map((g) => (
          <section key={g.key} className="ls-lane">
            <div className="ls-lane-head">
              <button type="button" className="ls-lane-toggle" onClick={() => toggle(g.key)} aria-expanded={isOpen(g)}>
                <RightOutlined className={isOpen(g) ? 'is-open' : ''} />
                <b>{g.name}</b>
                <span>
                  {g.items.length > 0 ? `${g.on}/${g.items.length} group, page đang cào` : 'Chưa có group, page'}
                  {g.others > 0 ? ` · ${g.others} báo và kênh khác` : ''}
                </span>
                {g.problems > 0 && <em>{g.problems} cần xem</em>}
              </button>
              {g.items.length > 0 && (
                <Switch
                  checked={g.on === g.items.length}
                  disabled={busy}
                  onChange={(v) => patch(g.items.filter((s) => !!s.continuous !== v).map((s) => s.id), { continuous: v })}
                  aria-label={`Cào cả tuyến ${g.name}`}
                />
              )}
            </div>
            {isOpen(g) && (g.items.length > 0
              ? g.items.map(renderRow)
              : <div className="ls-empty">Dán link ở trên và chọn tuyến {g.name} để thêm.</div>)}
          </section>
        ))}
      </div>
    </Modal>
  );
}
