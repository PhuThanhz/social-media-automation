import { memo, useMemo } from 'react';
import dayjs from 'dayjs';
import EChart, { CHART, CHART_TIP, tipHtml } from '../../components/common/EChart';
import { compact, dm, full, signed, NO_DATA } from './model';

export interface Point { date: string; value: number | null }

const dayText = (d: string) => dayjs(d).format('DD/MM/YYYY');

/**
 * Biểu đồ theo ngày, một chuỗi. line = lượng (đường + nền nhạt + mức trung bình), bars = tăng/giảm (cột xanh lên, đỏ xuống).
 * Ngày thiếu số liệu để trống. Không bật phóng to bằng dataZoom vì nó chặn cuộn trang khi chuột nằm trên biểu đồ.
 */
export function TrendChart({ points, label, kind = 'line', height = 220, fit = false, group }: {
  points: Point[]; label: string; kind?: 'line' | 'bars'; height?: number;
  /** Trục bám theo dữ liệu thay vì bắt đầu từ 0, cho số tích luỹ lớn như tổng người theo dõi (không tô nền). */
  fit?: boolean;
  /** Các biểu đồ cùng nhóm hiện cùng một ngày khi rê chuột. */
  group?: string;
}) {
  const known = points.filter((p) => p.value != null).length;
  // Dữ liệu được tải lại mỗi phút: chỉ vẽ lại khi số thật sự đổi
  const signature = JSON.stringify(points);
  const option = useMemo(() => {
    const pts = JSON.parse(signature) as Point[];
    const vals = pts.flatMap((p) => (p.value == null ? [] : [p.value]));
    const lo = Math.min(...vals, ...(fit ? [] : [0])), hi = Math.max(...vals, ...(fit ? [] : [0]));
    // Trục hẹp thì số rút gọn bị trùng nhau (54,7K ba lần) → ghi đủ số
    const axisText = new Set([0, 1, 2, 3, 4].map((i) => compact(lo + ((hi - lo) * i) / 4))).size === 5 ? compact : full;
    const line = kind === 'line';
    const alone = (i: number) => pts[i - 1]?.value == null && pts[i + 1]?.value == null;
    return {
      grid: { left: 4, right: line && !fit ? 26 : 12, top: line && !fit ? 26 : 12, bottom: 2, outerBoundsMode: 'same', outerBoundsContain: 'axisLabel' },
      tooltip: {
        ...CHART_TIP, trigger: 'axis',
        axisPointer: line ? { type: 'line', lineStyle: { color: CHART.cross, type: 'solid', width: 1 } } : { type: 'shadow', shadowStyle: { color: 'rgba(255,255,255,.06)' } },
        formatter: (ps: { dataIndex: number }[]) => {
          const p = pts[ps[0].dataIndex];
          return tipHtml(p.value == null ? NO_DATA : line ? full(p.value) : signed(p.value), `${label} · ${dayText(p.date)}`);
        },
      },
      xAxis: {
        type: 'category', data: pts.map((p) => p.date), boundaryGap: !line, axisTick: { show: false },
        axisLine: { lineStyle: { color: CHART.axis }, onZero: line }, axisLabel: { color: CHART.text, fontSize: 12, margin: 10, hideOverlap: true, formatter: dm },
      },
      yAxis: { type: 'value', scale: fit, splitNumber: 4, axisLabel: { color: CHART.text, fontSize: 12, formatter: axisText }, splitLine: { lineStyle: { color: CHART.grid } } },
      series: [line ? {
        type: 'line', smooth: 0.35, smoothMonotone: 'x', symbol: 'circle', symbolSize: 9, showSymbol: true,
        data: pts.map((p, i) => ({ value: p.value ?? '-', itemStyle: { opacity: p.value != null && alone(i) ? 1 : 0 } })),
        lineStyle: { width: 2.5, color: CHART.blue }, itemStyle: { color: CHART.blue },
        emphasis: { itemStyle: { opacity: 1, borderColor: '#fff', borderWidth: 2 }, lineStyle: { width: 2.5 } },
        areaStyle: fit ? undefined : { color: CHART.blue, opacity: 0.16 },
        markLine: fit ? undefined : {
          silent: true, symbol: 'none', precision: 0, lineStyle: { color: 'rgba(240,240,245,.45)', type: [4, 5], width: 1 },
          label: { position: 'insideStartTop', color: '#ececf0', fontSize: 11.5, backgroundColor: 'rgba(38, 42, 60, .82)', borderRadius: 5, padding: [3, 6], formatter: (m: { value: number }) => `Trung bình ${compact(Math.round(m.value))}` },
          data: [{ type: 'average' }],
        },
        markPoint: fit ? undefined : {
          silent: true, symbol: 'circle', symbolSize: 8, itemStyle: { color: '#fff', borderColor: CHART.blue, borderWidth: 2 },
          label: { position: 'top', color: '#fff', fontWeight: 600, fontSize: 12, formatter: (m: { value: number }) => compact(m.value) },
          data: [{ type: 'max' }],
        },
      } : {
        type: 'bar', barMaxWidth: 24, barCategoryGap: '22%',
        data: pts.map((p) => ({ value: p.value ?? '-', itemStyle: { color: (p.value ?? 0) >= 0 ? CHART.up : CHART.down, borderRadius: (p.value ?? 0) >= 0 ? [4, 4, 0, 0] : [0, 0, 4, 4] } })),
      }],
    };
  }, [signature, label, kind, fit]);

  if (known < 2) return <div className="pgd-empty" style={{ height }}>{NO_DATA}</div>;
  return <EChart option={option} height={height} group={group} steps={points.length}
    label={`${label}, ${dm(points[0].date)} đến ${dm(points[points.length - 1].date)}`} />;
}

/** Đường nhỏ trong bảng: chỉ cho thấy hình dáng, số đã có ở cột bên cạnh. Giữ SVG vì bảng có tới 100 dòng. */
export const Spark = memo(function Spark({ values }: { values: (number | null)[] }) {
  const known = values.filter((v): v is number => v != null);
  if (known.length < 2) return <span className="pm-muted">{NO_DATA}</span>;
  const W = 112, H = 30, max = Math.max(1, ...known);
  let pen = false;
  const d = values.map((v, i) => {
    if (v == null) { pen = false; return ''; }
    const cmd = pen ? 'L' : 'M';
    pen = true;
    return `${cmd}${((W * i) / (values.length - 1)).toFixed(1)},${(H - 2 - (v / max) * (H - 4)).toFixed(1)}`;
  }).join('');
  return <svg className="pgd-spark" width={W} height={H} aria-hidden="true"><path d={d} /></svg>;
});

const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
/** Lịch nhịp đăng: mỗi ô một ngày, cột là tuần, càng sáng càng nhiều bài. */
export function PostingCalendar({ byDay, weeks = 13 }: { byDay: Record<string, number>; weeks?: number }) {
  const today = dayjs().format('YYYY-MM-DD');
  const signature = JSON.stringify(byDay);
  const option = useMemo(() => {
    const counts = JSON.parse(signature) as Record<string, number>;
    const end = dayjs(today);
    const start = end.subtract(((end.day() + 6) % 7) + (weeks - 1) * 7, 'day');
    const max = Math.max(1, ...Object.values(counts));
    const cells = Array.from({ length: weeks * 7 }, (_, i) => start.add(i, 'day')).filter((d) => !d.isAfter(end, 'day'))
      .map((d, i) => { const k = d.format('YYYY-MM-DD'); return { value: [Math.floor(i / 7), i % 7, counts[k] ?? 0], date: k }; });
    return {
      grid: { left: 28, right: 2, top: 2, bottom: 22 },
      tooltip: { ...CHART_TIP, trigger: 'item', formatter: (p: { data: { value: number[]; date: string } }) => tipHtml(`${full(p.data.value[2])} bài`, dayText(p.data.date)) },
      xAxis: { type: 'category', data: Array.from({ length: weeks }, (_, w) => start.add(w * 7, 'day').format('DD/MM')), axisLine: { show: false }, axisTick: { show: false }, axisLabel: { color: CHART.text, fontSize: 11.5, hideOverlap: true } },
      yAxis: { type: 'category', data: WEEKDAYS, inverse: true, axisLine: { show: false }, axisTick: { show: false }, axisLabel: { color: CHART.text, fontSize: 11.5 } },
      series: [{
        type: 'custom', data: cells, encode: { x: 0, y: 1 },
        renderItem: (_: unknown, a: { value: (i: number) => number; coord: (v: number[]) => number[]; size: (v: number[]) => number[] }) => {
          const [cx, cy] = a.coord([a.value(0), a.value(1)]);
          const [w, h] = a.size([1, 1]);
          const n = a.value(2);
          return {
            type: 'rect', shape: { x: cx - w / 2 + 1.5, y: cy - h / 2 + 1.5, width: Math.max(1, w - 3), height: Math.max(1, h - 3), r: 4 },
            style: { fill: n ? `rgba(59, 143, 232, ${(0.25 + 0.75 * (n / max)).toFixed(2)})` : 'rgba(255, 255, 255, 0.07)' },
            emphasis: { style: { stroke: 'rgba(255,255,255,.8)', lineWidth: 2 } },
          };
        },
      }],
    };
  }, [signature, weeks, today]);
  return (
    <div>
      <EChart option={option} height={190} label={`Số bài đăng mỗi ngày trong ${weeks} tuần`} />
      <div className="pgd-cal-note"><b>{byDay[today] ?? 0} bài</b> hôm nay</div>
    </div>
  );
}

/** Giờ đăng nào được xem nhiều: cột ngang theo lượt xem trung bình, kèm số bài làm căn cứ. */
export function GoldenHours({ hours }: { hours: { hour: number; posts: number; avgViews: number }[] }) {
  const signature = JSON.stringify(hours);
  const option = useMemo(() => {
    const rows = JSON.parse(signature) as { hour: number; posts: number; avgViews: number }[];
    const at = (h: number) => `${String(h).padStart(2, '0')}:00`;
    return {
      grid: { left: 48, right: 116, top: 0, bottom: 0 },
      tooltip: { ...CHART_TIP, trigger: 'item', formatter: (p: { dataIndex: number }) => { const r = rows[p.dataIndex]; return tipHtml(`${full(Math.round(r.avgViews))} lượt xem`, `trung bình của ${r.posts} bài đăng lúc ${at(r.hour)}`); } },
      xAxis: { type: 'value', show: false },
      yAxis: { type: 'category', inverse: true, data: rows.map((r) => at(r.hour)), axisLine: { show: false }, axisTick: { show: false }, axisLabel: { color: CHART.text, fontSize: 13 } },
      series: [{
        type: 'bar', barWidth: 14, itemStyle: { color: CHART.blue, borderRadius: [0, 4, 4, 0] }, data: rows.map((r) => r.avgViews),
        label: { show: true, position: 'right', distance: 10, color: CHART.text, fontSize: 12.5, formatter: (p: { dataIndex: number }) => `{b|${compact(rows[p.dataIndex].avgViews)}}  ${rows[p.dataIndex].posts} bài`, rich: { b: { color: '#fff', fontWeight: 600, fontSize: 13.5 } } },
      }],
    };
  }, [signature]);
  return <EChart option={option} height={hours.length * 34} steps={hours.length} label="Lượt xem trung bình theo giờ đăng" />;
}
