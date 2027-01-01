import { useState, type DragEvent } from 'react';
import { Alert, App, Button, DatePicker, Drawer, Empty, Select, Spin } from 'antd';
import { ApiOutlined, ChromeOutlined, LeftOutlined, LinkOutlined, RightOutlined } from '@ant-design/icons';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import api from '../../config/axios';
import AppTabs from '../../components/common/AppTabs';
import { QUEUE_STATUS_LABEL } from './shared';

/**
 * Lịch tháng: bài của 1 Via (hoặc mọi Via) theo từng ngày.
 * Bài đã đăng nằm ở ngày đăng thật, chỉ xem. Bài chờ kéo sang ngày khác được (giữ nguyên giờ).
 */
type Bucket = 'published' | 'waiting' | 'review' | 'failed';
/** Đường đăng: GRAPH = token Graph API, COOKIE = trình duyệt Playwright, MIXED = page qua Graph, nhóm qua cookie. */
type Channel = 'GRAPH' | 'COOKIE' | 'MIXED';
type ChannelFilter = 'ALL' | 'COOKIE' | 'GRAPH';
type Counts = Record<Bucket, number>;
interface CalendarItem {
  id: number; status: string; bucket: Bucket; at: string; overdue: boolean;
  pageName: string; groups?: string | null; title: string; url?: string | null; error?: string | null; postType?: string | null; channel: Channel;
}
interface Option { id: string; name: string; count: number }
interface MonthData { month: string; total: Counts; vias: Option[]; pages: Option[]; channels: Record<ChannelFilter, number>; days: Record<string, Counts & { graph: number; items: CalendarItem[] }> }

const BUCKETS: { key: Bucket; label: string }[] = [
  { key: 'published', label: 'Đã đăng' },
  { key: 'waiting', label: 'Chờ đăng' },
  { key: 'review', label: 'Cần xem lại' },
  { key: 'failed', label: 'Lỗi' },
];
const CHANNEL_LABEL: Record<Channel, string> = { GRAPH: 'Graph API', COOKIE: 'Cookie (Playwright)', MIXED: 'Page qua Graph API, nhóm qua cookie' };
const ChannelIcon = ({ channel }: { channel: Channel }) => (channel === 'COOKIE' ? <ChromeOutlined /> : <ApiOutlined />);
const WEEKDAYS = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'CN'];
const num = (n: number) => n.toLocaleString('vi-VN');
const sum = (c?: Counts) => (c ? c.published + c.waiting + c.review + c.failed : 0);
const statusText = (i: CalendarItem) => (i.overdue ? 'Quá giờ, chờ tới lượt'
  : i.status === 'META_UNCONFIRMED' ? 'Meta chưa xác nhận đã đăng'
  : i.status === 'PENDING_APPROVAL' ? 'Chờ duyệt' : QUEUE_STATUS_LABEL[i.status] || i.status);
const byCount = (o: Option) => ({ value: o.id, label: `${o.name} (${num(o.count)})` });
const DAY_STEP = 60;

interface Props {
  via: string;
  onViaChange: (via: string) => void;
  /** Kênh chọn sẵn khi mở (trang Graph API chỉ xem bài Graph) */
  defaultChannel?: ChannelFilter;
}

export default function CalendarPanel({ via, onViaChange, defaultChannel = 'ALL' }: Props) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [month, setMonth] = useState(() => dayjs().startOf('month'));
  const [pageId, setPageId] = useState('');
  const [channel, setChannel] = useState<ChannelFilter>(defaultChannel);
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [dropDay, setDropDay] = useState<string | null>(null);
  const [dragging, setDragging] = useState<CalendarItem | null>(null);

  const monthKey = month.format('YYYY-MM');
  const { data, isLoading, isError, isPlaceholderData, refetch } = useQuery({
    queryKey: ['postCalendar', 'month', monthKey, via, pageId, channel],
    queryFn: async () => (await api.get('/queue/calendar/month', { params: { month: monthKey, via: via || undefined, pageId: pageId || undefined, channel: channel === 'ALL' ? undefined : channel } })).data as MonthData,
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });

  const move = useMutation({
    mutationFn: async ({ id, at }: { id: number; at: Dayjs }) =>
      (await api.patch(`/queue/${id}/schedule`, { scheduledAt: at.format('YYYY-MM-DDTHH:mm:ss') })).data,
    onSuccess: (_d, v) => {
      message.success(`Đã dời bài sang ${v.at.format('HH:mm DD/MM')}`);
      queryClient.invalidateQueries({ queryKey: ['postCalendar'] });
    },
    onError: (e: { response?: { data?: { message?: string } } }) => message.error(e.response?.data?.message || 'Chưa dời được bài này'),
  });

  /** Giữ nguyên giờ, chỉ đổi ngày; giờ đó hôm nay đã qua thì xếp đăng sau 1 phút. */
  const moveToDay = (item: CalendarItem, day: Dayjs) => {
    const old = dayjs(item.at);
    const at = day.hour(old.hour()).minute(old.minute()).second(old.second());
    move.mutate({ id: item.id, at: at.isBefore(dayjs()) ? dayjs().add(1, 'minute') : at });
  };

  const today = dayjs().format('YYYY-MM-DD');
  const lead = (month.day() + 6) % 7;
  const cells = Array.from({ length: Math.ceil((lead + month.daysInMonth()) / 7) * 7 }, (_, i) => month.add(i - lead, 'day'));
  const viaMissing = !!via && !!data && !data.vias.some((v) => v.id === via);
  const viaOptions = [{ value: '', label: 'Mọi Via' }, ...(data?.vias.map(byCount) || []), ...(viaMissing ? [{ value: via, label: 'Via không có bài' }] : [])];
  const pageMissing = !!pageId && !!data && !data.pages.some((p) => p.id === pageId);
  const pageOptions = [{ value: '', label: 'Mọi page' }, ...(data?.pages.map(byCount) || []), ...(pageMissing ? [{ value: pageId, label: 'Page không có bài' }] : [])];
  const canDrop = (d: string) => !!dragging && d >= today;

  return (
    <section className="pcal" aria-label="Lịch tháng">
      <div className="pcal-bar">
        <div className="pcal-month">
          <Button icon={<LeftOutlined />} aria-label="Tháng trước" onClick={() => setMonth(month.subtract(1, 'month'))} />
          <h2>Tháng {month.format('M/YYYY')}</h2>
          <Button icon={<RightOutlined />} aria-label="Tháng sau" onClick={() => setMonth(month.add(1, 'month'))} />
          {!month.isSame(dayjs(), 'month') && <Button onClick={() => setMonth(dayjs().startOf('month'))}>Tháng này</Button>}
        </div>
        <Select aria-label="Chọn Via" className="pcal-select" showSearch optionFilterProp="label" popupMatchSelectWidth={false}
          value={via} options={viaOptions} onChange={(v) => { onViaChange(v); setPageId(''); }} />
        <Select aria-label="Chọn page" className="pcal-select" showSearch optionFilterProp="label" popupMatchSelectWidth={false}
          value={pageId} options={pageOptions} onChange={setPageId} />
        <AppTabs<ChannelFilter>
          ariaLabel="Lọc theo đường đăng"
          value={channel}
          onChange={setChannel}
          items={[
            { value: 'ALL', label: 'Tất cả', count: data?.channels && num(data.channels.ALL) },
            { value: 'COOKIE', icon: <ChromeOutlined />, label: 'Cookie', count: data?.channels && num(data.channels.COOKIE) },
            { value: 'GRAPH', icon: <ApiOutlined />, label: 'Graph API', count: data?.channels && num(data.channels.GRAPH) },
          ]}
        />
        <ul className="pcal-total">
          {BUCKETS.map((b) => <li key={b.key} className={`is-${b.key}`}><i />{b.label} <b>{num(data?.total[b.key] || 0)}</b></li>)}
        </ul>
      </div>

      {isError && !data && <Alert type="error" showIcon title="Chưa tải được lịch" action={<Button size="small" onClick={() => refetch()}>Thử lại</Button>} />}
      {isLoading ? <div className="pcal-loading"><Spin /></div> : data && (
        <div className={`pcal-grid${isPlaceholderData ? ' is-stale' : ''}`}>
          {WEEKDAYS.map((w) => <div key={w} className="pcal-weekday">{w}</div>)}
          {cells.map((d) => {
            const key = d.format('YYYY-MM-DD');
            if (!d.isSame(month, 'month')) return <div key={key} className="pcal-day is-out" aria-hidden />;
            const day = data.days[key];
            const total = sum(day);
            return (
              <div
                key={key}
                className={`pcal-day${key === today ? ' is-today' : ''}${total ? ' has-posts' : ''}${dropDay === key && canDrop(key) ? ' is-drop' : ''}${dragging && !canDrop(key) ? ' is-blocked' : ''}`}
                onDragOver={(e: DragEvent) => { if (canDrop(key)) { e.preventDefault(); setDropDay(key); } }}
                onDragLeave={() => setDropDay((v) => (v === key ? null : v))}
                onDrop={(e: DragEvent) => {
                  e.preventDefault();
                  if (dragging && canDrop(key) && (dragging.overdue ? today : dragging.at.slice(0, 10)) !== key) moveToDay(dragging, d);
                  setDragging(null);
                  setDropDay(null);
                }}
              >
                <button type="button" className="pcal-day-open" disabled={!total} onClick={() => setOpenDay(key)}
                  aria-label={`Ngày ${d.format('DD/MM')}, ${total} bài`}>
                  <span className="pcal-date">{d.date()}</span>
                  {day && (
                    <span className="pcal-counts">
                      {BUCKETS.filter((b) => day[b.key] > 0).map((b) => <span key={b.key} className={`is-${b.key}`} title={b.label}><i />{num(day[b.key])}</span>)}
                    </span>
                  )}
                </button>
                {day && (
                  <ul className="pcal-items">
                    {day.items.map((it) => (
                      <li
                        key={it.id}
                        className={`is-${it.bucket}${it.status === 'PENDING' ? ' is-movable' : ''}`}
                        title={`${CHANNEL_LABEL[it.channel]} · ${it.pageName} · ${statusText(it)}${it.status === 'PENDING' ? ' · kéo sang ngày khác để dời' : ''}`}
                        draggable={it.status === 'PENDING'}
                        onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(it.id)); setDragging(it); }}
                        onDragEnd={() => { setDragging(null); setDropDay(null); }}
                        onClick={() => setOpenDay(key)}
                      >
                        <time>{dayjs(it.at).format('HH:mm')}</time>{it.channel !== 'COOKIE' && <em className="pcal-api">API</em>}<span>{it.title || it.pageName}</span>
                      </li>
                    ))}
                    {total > day.items.length && <li className="pcal-more" onClick={() => setOpenDay(key)}>+{num(total - day.items.length)} bài nữa</li>}
                    {day.graph > 0 && <li className="pcal-split" onClick={() => setOpenDay(key)}><em className="pcal-api">API</em>{num(day.graph)}{total > day.graph && ` · Cookie ${num(total - day.graph)}`}</li>}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}
      {data && sum(data.total) === 0 && !isPlaceholderData && <p className="pcal-empty">Tháng này chưa có bài nào khớp bộ lọc.</p>}

      <Drawer open={!!openDay} onClose={() => setOpenDay(null)} size={620} destroyOnHidden
        title={openDay ? `Ngày ${dayjs(openDay).format('DD/MM/YYYY')}` : ''}>
        {openDay && <DayList key={openDay} date={openDay} via={via} pageId={pageId} channel={channel} moving={move.isPending} onMove={(id, at) => move.mutate({ id, at })} />}
      </Drawer>
    </section>
  );
}

function DayList({ date, via, pageId, channel, moving, onMove }: { date: string; via: string; pageId: string; channel: ChannelFilter; moving: boolean; onMove: (id: number, at: Dayjs) => void }) {
  const [bucket, setBucket] = useState<Bucket | 'all'>('all');
  const [limit, setLimit] = useState(DAY_STEP);
  const [editing, setEditing] = useState<number | null>(null);
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['postCalendar', 'day', date, via, pageId, channel],
    queryFn: async () => (await api.get('/queue/calendar/day', { params: { date, via: via || undefined, pageId: pageId || undefined, channel: channel === 'ALL' ? undefined : channel } })).data.items as CalendarItem[],
  });
  if (isLoading) return <div className="pcal-loading"><Spin /></div>;
  if (isError || !data) return <Alert type="error" showIcon title="Chưa tải được bài của ngày này" action={<Button size="small" onClick={() => refetch()}>Thử lại</Button>} />;
  const count = (b: Bucket) => data.filter((i) => i.bucket === b).length;
  const shown = bucket === 'all' ? data : data.filter((i) => i.bucket === bucket);
  return (
    <div className="pcal-daylist">
      <AppTabs<Bucket | 'all'>
        ariaLabel="Lọc theo trạng thái"
        value={bucket}
        onChange={(v) => { setBucket(v); setLimit(DAY_STEP); }}
        items={[
          { value: 'all', label: 'Tất cả', count: num(data.length) },
          ...BUCKETS.filter((b) => count(b.key) > 0).map((b) => ({ value: b.key, label: b.label, count: num(count(b.key)), tone: b.key === 'failed' ? 'error' as const : 'default' as const })),
        ]}
      />
      {shown.length === 0 && <Empty description="Không có bài" />}
      <ul className="pcal-list">
        {shown.slice(0, limit).map((i) => (
          <li key={i.id}>
            <time>{dayjs(i.at).format('HH:mm')}{i.overdue && <small>{dayjs(i.at).format('DD/MM')}</small>}</time>
            <div>
              <p>{i.title || 'Bài không có nội dung chữ'}</p>
              <span className="pcal-where">{i.pageName}{i.groups ? ` → ${i.groups}` : ''}{i.postType === 'STORY' ? ' · Story' : ''}</span>
              <span className={`pcal-status is-${i.bucket}`}><i />{statusText(i)}<em className={`pcal-channel is-${i.channel.toLowerCase()}`}><ChannelIcon channel={i.channel} />{CHANNEL_LABEL[i.channel]}</em></span>
              {i.error && <span className="pcal-error">{i.error}</span>}
              {editing === i.id && (
                <DatePicker autoFocus defaultOpen showTime={{ format: 'HH:mm' }} format="HH:mm DD/MM/YYYY" placeholder="Chọn giờ mới"
                  defaultValue={dayjs(i.at).isAfter(dayjs()) ? dayjs(i.at) : dayjs().add(1, 'hour')}
                  disabledDate={(d) => d.isBefore(dayjs().startOf('day'))}
                  onOk={(at) => { onMove(i.id, at.isBefore(dayjs()) ? dayjs().add(1, 'minute') : at); setEditing(null); }} />
              )}
            </div>
            {i.status === 'PENDING' && <Button size="small" disabled={moving} onClick={() => setEditing(editing === i.id ? null : i.id)}>{editing === i.id ? 'Thôi' : 'Đổi giờ'}</Button>}
            {i.url && /^https?:/.test(i.url) && <Button size="small" icon={<LinkOutlined />} href={i.url} target="_blank" rel="noreferrer">Mở bài</Button>}
          </li>
        ))}
      </ul>
      {shown.length > limit && <Button block onClick={() => setLimit(limit + DAY_STEP)}>Xem thêm {num(Math.min(DAY_STEP, shown.length - limit))} bài</Button>}
    </div>
  );
}
