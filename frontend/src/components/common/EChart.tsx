import { useEffect, useRef, type KeyboardEvent } from 'react';
import * as echarts from 'echarts/core';
import { BarChart, CustomChart, LineChart, PieChart } from 'echarts/charts';
import { GridComponent, MarkLineComponent, MarkPointComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsCoreOption } from 'echarts/core';

echarts.use([BarChart, CustomChart, LineChart, PieChart, GridComponent, MarkLineComponent, MarkPointComponent, TooltipComponent, CanvasRenderer]);

/** Màu dùng chung cho mọi biểu đồ (canvas không đọc được biến CSS). */
export const CHART = {
  blue: '#3b8fe8', up: '#3ed67e', down: '#ff5148', warn: '#ffc93c',
  text: 'rgba(240, 240, 245, 0.7)', grid: 'rgba(255, 255, 255, 0.08)', axis: 'rgba(255, 255, 255, 0.24)', cross: 'rgba(255, 255, 255, 0.45)',
};
export const CHART_TIP = {
  confine: true, backgroundColor: 'rgba(66, 69, 86, 0.96)', borderWidth: 0, padding: [8, 12],
  textStyle: { color: 'rgba(240, 240, 245, 0.86)', fontSize: 12.5 }, extraCssText: 'border-radius:9px;box-shadow:0 8px 24px rgba(0,0,0,.35)',
};
/** Khung tooltip: số đậm ở trên, chú thích ở dưới. Chỉ truyền chữ do app tạo ra, không truyền nội dung người dùng. */
export const tipHtml = (value: string, note: string) => `<b style="display:block;color:#fff;font-size:15px">${value}</b>${note}`;

const FONT = () => getComputedStyle(document.body).fontFamily;
const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Khung ECharts dùng chung: tự co theo khung chứa, dọn khi gỡ, phím mũi tên để đi qua từng điểm.
 * `option` phải được memo; mỗi lần đổi là vẽ lại. Cùng `group` thì rê chuột đồng bộ với nhau.
 */
export default function EChart({ option, height, label, group, steps = 0 }: {
  option: EChartsCoreOption; height: number | string; label: string; group?: string;
  /** Số điểm có thể đi qua bằng phím mũi tên; 0 = không nhận phím. */
  steps?: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  const at = useRef<number | null>(null);

  useEffect(() => {
    const el = box.current!;
    const c = echarts.init(el);
    chart.current = c;
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(el);
    return () => { ro.disconnect(); c.dispose(); chart.current = null; };
  }, []);
  useEffect(() => {
    if (!group || !chart.current) return;
    chart.current.group = group;
    echarts.connect(group);
  }, [group]);
  useEffect(() => {
    at.current = null;
    chart.current?.setOption({ animation: !calm(), animationDuration: 500, textStyle: { fontFamily: FONT() }, ...option }, { notMerge: true });
  }, [option]);

  const key = (e: KeyboardEvent) => {
    if (!steps || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    at.current = Math.min(steps - 1, Math.max(0, (at.current ?? steps) + (e.key === 'ArrowLeft' ? -1 : 1)));
    chart.current?.dispatchAction({ type: 'showTip', seriesIndex: 0, dataIndex: at.current });
  };
  return <div ref={box} className="echart" style={{ height }} role="img" aria-label={label} tabIndex={steps ? 0 : undefined}
    onKeyDown={key} onBlur={() => chart.current?.dispatchAction({ type: 'hideTip' })} />;
}
