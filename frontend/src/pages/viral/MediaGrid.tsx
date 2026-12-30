import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import { LeftOutlined, RightOutlined, ShrinkOutlined } from '@ant-design/icons';

export interface MediaTile {
  key: string;
  /** Ảnh; bỏ trống khi là video */
  src?: string;
  /** Video: phần phát dựng sẵn */
  video?: ReactNode;
  /** Ảnh bìa để biết tỉ lệ khung của video */
  poster?: string;
  /** Tỉ lệ rộng/cao tạm dùng khi chưa đo được */
  ratio?: number;
}

const GAP = 6;

/** Xếp khít thành hàng như album: ảnh cùng hàng cao bằng nhau, chọn cách chia hàng cho ảnh to nhất mà vẫn thấy trọn. */
export function layoutTiles(ratios: number[], width: number, height: number): { left: number; top: number; width: number; height: number }[] {
  const n = ratios.length;
  let best: { rows: number[][]; heights: number[]; area: number } | null = null;
  const consider = (rows: number[][]) => {
    const natural = rows.map((r) => (width - GAP * (r.length - 1)) / r.reduce((s, i) => s + ratios[i], 0));
    const scale = Math.min(1, (height - GAP * (rows.length - 1)) / natural.reduce((s, h) => s + h, 0));
    if (!(scale > 0)) return;
    const heights = natural.map((h) => h * scale);
    const area = rows.reduce((s, r, k) => s + r.reduce((t, i) => t + ratios[i] * heights[k] * heights[k], 0), 0);
    if (!best || area > best.area) best = { rows, heights, area };
  };
  if (n <= 11) {
    // Mỗi bit = có xuống hàng sau ảnh đó không
    for (let cut = 0; cut < 1 << (n - 1); cut++) {
      const rows: number[][] = [[]];
      for (let i = 0; i < n; i++) { rows[rows.length - 1].push(i); if (i < n - 1 && cut & (1 << i)) rows.push([]); }
      consider(rows);
    }
  } else {
    for (let per = 1; per <= n; per++) {
      consider(Array.from({ length: Math.ceil(n / per) }, (_, k) => ratios.map((_r, i) => i).slice(k * per, (k + 1) * per)));
    }
  }
  const out: { left: number; top: number; width: number; height: number }[] = [];
  if (!best) return out;
  const { rows, heights } = best as { rows: number[][]; heights: number[] };
  let top = (height - heights.reduce((s, h) => s + h, 0) - GAP * (rows.length - 1)) / 2;
  rows.forEach((r, k) => {
    const h = heights[k];
    let left = (width - r.reduce((s, i) => s + ratios[i] * h, 0) - GAP * (r.length - 1)) / 2;
    r.forEach((i) => { out[i] = { left, top, width: ratios[i] * h, height: h }; left += ratios[i] * h + GAP; });
    top += h + GAP;
  });
  return out;
}

/** Mọi ảnh, video của bài cùng hiện một lúc. Bấm một ảnh để phóng to, bấm lần nữa để về lưới. */
export default function MediaGrid({ tiles, zoom, onZoom, onBroken }: {
  tiles: MediaTile[];
  zoom: number | null;
  onZoom: (i: number | null) => void;
  onBroken: (src: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 900, h: 600 });
  const [ratios, setRatios] = useState<Record<string, number>>({});

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const single = zoom != null && tiles[zoom] ? zoom : null;
  const ratioOf = (t: MediaTile) => ratios[t.key] || t.ratio || 0.8;
  const boxes = single != null ? layoutTiles([ratioOf(tiles[single])], size.w, size.h) : layoutTiles(tiles.map(ratioOf), size.w, size.h);
  const measure = (key: string) => (e: SyntheticEvent<HTMLImageElement>) => {
    const m = e.currentTarget;
    if (m.naturalHeight) setRatios((r) => ({ ...r, [key]: m.naturalWidth / m.naturalHeight }));
  };

  return (
    <div className="sw-media" ref={box}>
        {tiles.map((t, i) => (single != null && i !== single ? null : (
          <div key={t.key} className="sw-tile" style={boxes[single != null ? 0 : i]}>
            {t.video && t.poster && <img src={t.poster} alt="" referrerPolicy="no-referrer" className="sw-measure" onLoad={measure(t.key)} />}
            {t.video ?? (
              <img
                src={t.src}
                alt=""
                draggable={false}
                referrerPolicy="no-referrer"
                className={tiles.length > 1 ? 'is-zoomable' : ''}
                onLoad={measure(t.key)}
                onError={() => t.src && onBroken(t.src)}
                onClick={() => tiles.length > 1 && onZoom(single != null ? null : i)}
              />
            )}
          </div>
        )))}
      {single != null && (
        <>
          <button type="button" className="sw-img-nav is-prev" onClick={() => onZoom(single - 1)} disabled={single === 0} aria-label="Ảnh trước"><LeftOutlined /></button>
          <button type="button" className="sw-img-nav is-next" onClick={() => onZoom(single + 1)} disabled={single >= tiles.length - 1} aria-label="Ảnh sau"><RightOutlined /></button>
          <button type="button" className="sw-img-all" onClick={() => onZoom(null)}><ShrinkOutlined /> Xem tất cả {tiles.length}</button>
        </>
      )}
    </div>
  );
}
