import { useState } from 'react';
import { Button, Empty, Popconfirm, Spin, Tooltip } from 'antd';
import { DownOutlined, ExportOutlined, RightOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import SourceLogo from './SourceLogo';

export interface HotItem {
  inboxId: number;
  url: string;
  title?: string;
  caption?: string;
  author?: string;
  kind?: string;
  status?: string;
  previewCover?: string;
  postedAt?: string | null;
  foundAt?: string;
  sourceId?: number | null;
  laneId?: number | null;
}

export interface HotParticipant {
  name: string;
  url: string;
  kind?: string;
  sourceId?: number | null;
}

export interface HotEvent {
  key: number;
  title: string;
  cover?: string;
  heat: number;
  heatPrev: number;
  participantCount: number;
  itemCount: number;
  firstAt: string;
  latestAt: string;
  badges: ('NEW' | 'RISING')[];
  participants: HotParticipant[];
  laneIds: number[];
  items: HotItem[];
}

interface Props<T extends HotItem> {
  events: HotEvent[];
  loading: boolean;
  windowHours: number;
  mediaUrl: (u?: string) => string;
  /** Bài đại diện sang Studio (Studio tự cào toàn văn); các bài cùng sự kiện đánh dấu đã xử lý. */
  onStudio: (rep: T, rest: T[]) => void;
  onDismiss: (items: T[]) => void;
  onOpen: (item: T) => void;
}

const titleOf = (it: HotItem) => it.title || (it.caption || '').split('\n').find((l) => l.trim()) || it.url;

/** Bài đại diện: bài chưa xử lý trùng tiêu đề sự kiện, không thì bài chưa xử lý mới nhất. */
export const repOf = (ev: HotEvent) =>
  ev.items.find((i) => i.status === 'NEW' && titleOf(i) === ev.title) || ev.items.find((i) => i.status === 'NEW') || ev.items[0];

/**
 * Tin hot: mỗi dòng là 1 sự kiện (nhiều báo/tài khoản cùng đưa), xếp theo độ hot.
 * Độ hot = số nguồn độc lập trong cửa sổ, nguồn càng cũ càng nhẹ (giảm nửa sau 24 giờ).
 */
function HotNewsView<T extends HotItem>({ events, loading, windowHours, mediaUrl, onStudio, onDismiss, onOpen }: Props<T>) {
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [broken, setBroken] = useState<Set<string>>(new Set());

  if (loading && events.length === 0) return <div className="ch-center"><Spin /></div>;
  if (events.length === 0)
    return (
      <div className="ch-center">
        <Empty description={`Chưa có sự kiện nào được từ 2 nguồn trở lên cùng đưa trong ${windowHours} giờ qua. Thêm nguồn hoặc quét lại để có thêm tin.`} />
      </div>
    );

  const max = Math.max(...events.map((e) => e.heat), 1);
  const toggle = (k: number) =>
    setOpen((prev) => {
      const n = new Set(prev);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  return (
    <div className="hot-table">
      {events.map((ev, idx) => {
        const rep = repOf(ev) as T;
        const pending = ev.items.filter((i) => i.status === 'NEW') as T[];
        const cover = mediaUrl(ev.cover || rep?.previewCover);
        const isOpen = open.has(ev.key);
        return (
          <div key={ev.key} className={`hot-row-wrap ${isOpen ? 'is-open' : ''}`}>
            <div className="hot-row">
              <span className="hot-rank">{idx + 1}</span>
              <span className="hot-thumb">
                {cover && !broken.has(cover) ? (
                  <img src={cover} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken((b) => new Set(b).add(cover))} />
                ) : null}
              </span>
              <div className="hot-main">
                <button type="button" className="hot-title" onClick={() => rep && onOpen(rep)}>{ev.title}</button>
                <div className="hot-meta">
                  {ev.badges.includes('NEW') && <span className="hot-badge is-new">Mới</span>}
                  {ev.badges.includes('RISING') && <span className="hot-badge is-rising">Đang lên</span>}
                  <span>{ev.participantCount} nguồn · {ev.itemCount} bài</span>
                  <span>Mới nhất {dayjs(ev.latestAt).locale('vi').fromNow()}</span>
                  <button type="button" className="hot-expand" onClick={() => toggle(ev.key)}>
                    {isOpen ? <DownOutlined /> : <RightOutlined />} Xem các bài
                  </button>
                </div>
                <div className="hot-sub">
              <Tooltip title={`Độ hot ${ev.heat}${ev.heatPrev ? ` (6 giờ trước: ${ev.heatPrev})` : ''}`}>
                <span className="hot-heat">
                  <span className="hot-heat-bar"><i style={{ width: `${Math.max(6, (ev.heat / max) * 100)}%` }} /></span>
                  <b>{ev.heat.toFixed(1)}</b>
                </span>
              </Tooltip>
              <span className="hot-parts">
                {ev.participants.slice(0, 6).map((p) => (
                  <Tooltip key={p.name + p.url} title={p.name}>
                    <span><SourceLogo url={p.url} type={p.kind === 'FACEBOOK' ? 'PAGE' : undefined} name={p.name} size={22} /></span>
                  </Tooltip>
                ))}
                {ev.participants.length > 6 && <span className="hot-more">+{ev.participants.length - 6}</span>}
              </span>
                </div>
              </div>
              <span className="hot-actions">
                <Button size="small" type="primary" disabled={!rep || rep.status !== 'NEW'} onClick={() => rep && onStudio(rep, pending.filter((i) => i.inboxId !== rep.inboxId))}>
                  Sang Studio
                </Button>
                <Popconfirm title={`Bỏ qua ${pending.length} bài của sự kiện này?`} okText="Bỏ qua" cancelText="Thôi" onConfirm={() => onDismiss(pending)}>
                  <Button size="small" disabled={pending.length === 0}>Bỏ qua</Button>
                </Popconfirm>
              </span>
            </div>
            {isOpen && (
              <div className="hot-items">
                {ev.items.map((it) => (
                  <div key={it.inboxId} className={`hot-item ${it.status !== 'NEW' ? 'is-done' : ''}`}>
                    <SourceLogo url={it.url} type={it.kind && it.kind !== 'NEWS' && it.kind !== 'YOUTUBE' && it.kind !== 'INSTAGRAM' && it.kind !== 'TIKTOK' && it.kind !== 'TELEGRAM' ? 'PAGE' : undefined} name={it.author} size={18} />
                    <span className="hot-item-src">{it.author || ''}</span>
                    <button type="button" className="hot-item-title" onClick={() => onOpen(it as T)}>{titleOf(it)}</button>
                    <span className="hot-item-time">
                      {it.status === 'QUEUED' ? 'Đã đưa đi · ' : it.status === 'DISMISSED' ? 'Đã bỏ qua · ' : ''}
                      {dayjs(it.postedAt || it.foundAt).locale('vi').fromNow()}
                    </span>
                    <a href={it.url} target="_blank" rel="noreferrer" className="hot-item-link"><ExportOutlined /></a>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default HotNewsView;
