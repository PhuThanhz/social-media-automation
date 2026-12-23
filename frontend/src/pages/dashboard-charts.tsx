import { useMemo } from 'react';
import EChart, { CHART, CHART_TIP, tipHtml } from '../components/common/EChart';

interface Bucket { label: string; total: number; published: number }

/** Bảng điều khiển: số bài theo thời gian, phần đã đăng và chưa đăng chồng lên nhau. */
export function PostsOverTime({ data }: { data: Bucket[] }) {
  const signature = JSON.stringify(data.map(({ label, total, published }) => ({ label, total, published })));
  const option = useMemo(() => {
    const rows = JSON.parse(signature) as Bucket[];
    const bar = (value: number, color: string, top: boolean) => ({ value, itemStyle: { color, borderRadius: top ? [5, 5, 0, 0] : 0 } });
    return {
      grid: { left: 4, right: 4, top: 10, bottom: 2, outerBoundsMode: 'same', outerBoundsContain: 'axisLabel' },
      tooltip: { ...CHART_TIP, trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(255,255,255,.06)' } },
        formatter: (p: { dataIndex: number }[]) => { const r = rows[p[0].dataIndex]; return tipHtml(`${r.published}/${r.total} bài đã đăng`, r.label); } },
      xAxis: { type: 'category', data: rows.map((r) => r.label), axisTick: { show: false }, axisLine: { lineStyle: { color: CHART.axis } }, axisLabel: { color: CHART.text, fontSize: 12, margin: 10, hideOverlap: true } },
      yAxis: { type: 'value', minInterval: 1, splitNumber: 4, axisLabel: { color: CHART.text, fontSize: 12 }, splitLine: { lineStyle: { color: CHART.grid } } },
      series: [
        { type: 'bar', stack: 'posts', barMaxWidth: 46, barCategoryGap: '28%', data: rows.map((r) => bar(r.published, '#2e7cd6', r.total === r.published)) },
        { type: 'bar', stack: 'posts', barMaxWidth: 46, data: rows.map((r) => bar(r.total - r.published, 'rgba(46, 124, 214, .32)', true)) },
      ],
    };
  }, [signature]);
  return <EChart option={option} height={240} steps={data.length} label="Bài xuất bản theo thời gian" />;
}

/** Bảng điều khiển: cơ cấu trạng thái; con số tổng và chú thích nằm ở HTML bên ngoài. */
export function StatusDonut({ slices }: { slices: { label: string; value: number; color: string }[] }) {
  const signature = JSON.stringify(slices.map(({ label, value, color }) => ({ label, value, color })));
  const option = useMemo(() => {
    const rows = (JSON.parse(signature) as { label: string; value: number; color: string }[]).filter((s) => s.value > 0);
    return {
      tooltip: { ...CHART_TIP, trigger: 'item', formatter: (p: { name: string; value: number; percent: number }) => tipHtml(`${p.value.toLocaleString('vi-VN')} bài`, `${p.name} · ${Math.round(p.percent)}%`) },
      series: [{
        type: 'pie', radius: ['74%', '94%'], padAngle: rows.length > 1 ? 2 : 0, minAngle: 3, label: { show: false }, labelLine: { show: false },
        itemStyle: { borderRadius: 4 }, emphasis: { scaleSize: 4 },
        data: rows.map((s) => ({ name: s.label, value: s.value, itemStyle: { color: s.color } })),
      }],
    };
  }, [signature]);
  return <EChart option={option} height="100%" label="Cơ cấu trạng thái bài đăng" />;
}
