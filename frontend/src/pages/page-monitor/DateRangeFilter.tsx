import { useState } from 'react';
import { Button, Popover } from 'antd';
import { CalendarOutlined, DownOutlined, LeftOutlined, RightOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { MAX_RANGE_DAYS, rangeOf, rangeText, yesterday, type DateRange } from './model';

const PRESETS = [7, 14, 28, 30, 60, 90];
const WEEK = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const long = (d: string) => dayjs(d).format('DD/MM/YYYY');

/** Chọn kỳ xem số liệu: bấm kỳ có sẵn là áp dụng ngay, hoặc chọn ngày đầu và ngày cuối trên lịch. */
export default function DateRangeFilter({ value, onChange, loading }: { value: DateRange; onChange: (r: DateRange) => void; loading?: boolean }) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => dayjs().startOf('month'));
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);

  const last = yesterday();
  const first = dayjs(last).subtract(MAX_RANGE_DAYS - 1, 'day').format('YYYY-MM-DD');
  const isYesterday = value.from === last && value.to === last;

  const toggle = (v: boolean) => {
    if (v) {
      const end = value.to ?? last;
      setFrom(value.from ?? dayjs(end).subtract(value.days - 1, 'day').format('YYYY-MM-DD'));
      setTo(end);
      setMonth(dayjs(end).startOf('month'));
    }
    setOpen(v);
  };
  const apply = (r: DateRange) => { onChange(r); setOpen(false); };
  const pick = (d: string) => {
    if (!from || to) { setFrom(d); setTo(null); }
    else if (d < from) { setTo(from); setFrom(d); }
    else setTo(d);
  };

  const start = month.subtract(month.day(), 'day');
  const cells = Array.from({ length: 42 }, (_, i) => start.add(i, 'day')).filter((d, i) => i < 35 || d.isSame(month, 'month') || start.add(35, 'day').isSame(month, 'month'));

  const preset = (label: string, on: boolean, r: DateRange) => (
    <button key={label} type="button" role="radio" aria-checked={on} className={on ? 'is-on' : ''} onClick={() => apply(r)}>{label}<i /></button>
  );

  return (
    <Popover open={open} onOpenChange={toggle} trigger="click" placement="bottomLeft" arrow={false} classNames={{ root: 'pgd-range-pop' }}
      content={(
        <div className="pgd-range">
          <div className="pgd-range-list" role="radiogroup" aria-label="Kỳ có sẵn">
            {preset('Hôm qua', isYesterday, rangeOf(last, last))}
            {PRESETS.map((n) => preset(`${n} ngày qua`, !value.from && value.days === n, { days: n }))}
          </div>
          <div className="pgd-range-cal">
            <header>
              <Button type="text" size="small" icon={<LeftOutlined />} aria-label="Tháng trước" disabled={month.format('YYYY-MM') <= first.slice(0, 7)} onClick={() => setMonth(month.subtract(1, 'month'))} />
              <b>Tháng {month.format('M')} năm {month.format('YYYY')}</b>
              <Button type="text" size="small" icon={<RightOutlined />} aria-label="Tháng sau" disabled={month.format('YYYY-MM') >= last.slice(0, 7)} onClick={() => setMonth(month.add(1, 'month'))} />
            </header>
            <div className="pgd-range-grid">
              {WEEK.map((w) => <span key={w}>{w}</span>)}
              {cells.map((c) => {
                const d = c.format('YYYY-MM-DD');
                const edge = d === from || d === to;
                const cls = [edge && 'is-edge', from && to && d > from && d < to && 'is-in', !c.isSame(month, 'month') && 'is-out'].filter(Boolean).join(' ');
                return <button key={d} type="button" className={cls} aria-label={long(d)} aria-pressed={edge} disabled={d > last || d < first} onClick={() => pick(d)}>{c.date()}</button>;
              })}
            </div>
            <p>{from && to ? `${long(from)} - ${long(to)}` : 'Chọn ngày cuối'}</p>
            <footer>
              <small>Facebook chưa trả số của hôm nay</small>
              <Button onClick={() => setOpen(false)}>Hủy</Button>
              <Button type="primary" disabled={!from || !to} onClick={() => apply(rangeOf(from!, to!))}>Áp dụng</Button>
            </footer>
          </div>
        </div>
      )}>
      <Button icon={<CalendarOutlined />} loading={loading}>{rangeText(value)}<DownOutlined /></Button>
    </Popover>
  );
}
