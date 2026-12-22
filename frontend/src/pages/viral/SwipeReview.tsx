import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Button, Modal, message } from 'antd';
import { CheckOutlined, CloseOutlined, ExportOutlined, LeftOutlined, PlayCircleFilled, RightOutlined, UndoOutlined } from '@ant-design/icons';
import api from '../../config/axios';

export interface SwipePost {
  inboxId: number;
  url: string;
  title: string;
  text: string;
  source: string;
  author?: string;
  when: string;
  images: string[];
  isVideo: boolean;
  stats?: string;
  /** Bài báo: hộp tải bản gọn, toàn văn lấy khi mở tới bài */
  needsContent: boolean;
}

interface Props<T> {
  open: boolean;
  /** Danh sách theo đúng bộ lọc đang xem — chốt lại lúc mở để lượt cào mới không làm nhảy bài đang duyệt */
  posts: T[];
  toCard: (p: T) => SwipePost;
  idOf: (p: T) => number;
  onClose: (picked: number[], dismissed: number[]) => void;
  onQueue: (picked: number[], dismissed: number[]) => void;
}

const PICKED_KEY = 'viralHub.swipePicked';
const SWIPE_PX = 110;

const loadPicked = (): number[] => {
  try {
    const v = JSON.parse(localStorage.getItem(PICKED_KEY) || '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'number') : [];
  } catch {
    return [];
  }
};
const savePicked = (ids: number[]) => {
  try { localStorage.setItem(PICKED_KEY, JSON.stringify(ids)); } catch { /* bộ nhớ trình duyệt đầy → chỉ mất phần nhớ */ }
};

/** Duyệt Hộp bài kiểu quẹt thẻ: trái = bỏ qua, phải = lấy. Không tự đăng: bài lấy chỉ được giữ lại để người dùng đưa vào hàng đợi. */
export default function SwipeReview<T>(p: Props<T>) {
  const [deck, setDeck] = useState<T[]>([]);
  const [idx, setIdx] = useState(0);
  const [picked, setPicked] = useState<number[]>([]);
  const [history, setHistory] = useState<('L' | 'R')[]>([]);
  const [drag, setDrag] = useState({ x: 0, active: false });
  const [leaving, setLeaving] = useState<'L' | 'R' | null>(null);
  const [imgIdx, setImgIdx] = useState(0);
  const [broken, setBroken] = useState<Set<string>>(new Set());
  const [contents, setContents] = useState<Record<number, string>>({});
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (p.open && !wasOpen.current) {
      const alive = new Set(p.posts.map(p.idOf));
      const kept = loadPicked().filter((id) => alive.has(id));
      const keptSet = new Set(kept);
      setPicked(kept);
      setDeck(p.posts.filter((x) => !keptSet.has(p.idOf(x))));
      setIdx(0);
      setHistory([]);
      setImgIdx(0);
      setLeaving(null);
      setDrag({ x: 0, active: false });
    }
    wasOpen.current = p.open;
  }, [p.open, p.posts, p.idOf]); // eslint-disable-line react-hooks/exhaustive-deps

  const cardAt = (i: number) => (deck[i] ? p.toCard(deck[i]) : null);
  const card = cardAt(idx);
  const next = cardAt(idx + 1);
  const currentId = card?.inboxId;
  const needsContent = !!card?.needsContent && currentId != null && contents[currentId] === undefined;

  useEffect(() => {
    if (!p.open || !needsContent || currentId == null) return;
    let alive = true;
    api.get(`/viral-sources/inbox/${currentId}/content`)
      .then((r) => { if (alive) setContents((c) => ({ ...c, [currentId]: r.data?.content || '' })); })
      .catch(() => { if (alive) setContents((c) => ({ ...c, [currentId]: '' })); });
    return () => { alive = false; };
  }, [p.open, needsContent, currentId]);

  const dismissedIds = () => history.flatMap((h, i) => (h === 'L' && deck[i] ? [p.idOf(deck[i])] : []));

  const decide = useCallback((dir: 'L' | 'R') => {
    if (leaving || currentId == null) return;
    const id = currentId;
    setLeaving(dir);
    if (dir === 'L') {
      api.post('/viral-sources/inbox/mark', { ids: [id], status: 'DISMISSED' })
        .catch(() => message.error('Chưa lưu được một bài vừa bỏ qua, bài đó sẽ hiện lại lần sau.'));
    } else {
      setPicked((list) => {
        const n = [...list, id];
        savePicked(n);
        return n;
      });
    }
    window.setTimeout(() => {
      setHistory((h) => [...h, dir]);
      setIdx((i) => i + 1);
      setImgIdx(0);
      setDrag({ x: 0, active: false });
      setLeaving(null);
    }, 180);
  }, [currentId, leaving]);

  const undo = useCallback(async () => {
    if (leaving || history.length === 0) return;
    const last = history[history.length - 1];
    const id = p.idOf(deck[idx - 1]);
    if (last === 'L') {
      try {
        await api.post('/viral-sources/inbox/mark', { ids: [id], status: 'NEW' });
      } catch {
        message.error('Chưa hoàn tác được, thử lại nhé.');
        return;
      }
    } else {
      setPicked((list) => {
        const n = list.filter((x) => x !== id);
        savePicked(n);
        return n;
      });
    }
    setHistory((h) => h.slice(0, -1));
    setIdx((i) => i - 1);
    setImgIdx(0);
  }, [deck, history, idx, leaving, p]);

  const images = (card?.images || []).filter((u) => !broken.has(u));
  const stepImg = useCallback((d: number) => setImgIdx((i) => Math.min(Math.max(0, i + d), Math.max(0, images.length - 1))), [images.length]);

  useEffect(() => {
    if (!p.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (e.key === 'ArrowLeft') decide('L');
      else if (e.key === 'ArrowRight') decide('R');
      else if (e.key === 'Backspace' || e.key.toLowerCase() === 'z') void undo();
      else if (e.key === 'ArrowUp') stepImg(-1);
      else if (e.key === 'ArrowDown') stepImg(1);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [p.open, decide, undo, stepImg]);

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (leaving || (e.target as HTMLElement).closest('button, a')) return;
    start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x;
    if (!drag.active) {
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(e.clientY - s.y)) return;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    setDrag({ x: dx, active: true });
  };
  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (start.current?.id !== e.pointerId) return;
    start.current = null;
    if (!drag.active) return;
    if (e.type === 'pointerup' && Math.abs(drag.x) >= SWIPE_PX) decide(drag.x > 0 ? 'R' : 'L');
    else setDrag({ x: 0, active: false });
  };

  const x = leaving ? (leaving === 'R' ? 700 : -700) : drag.x;
  const hint = leaving || (drag.x > 30 ? 'R' : drag.x < -30 ? 'L' : null);
  const body = card ? contents[card.inboxId] || card.text : '';
  const img = images[Math.min(imgIdx, images.length - 1)];

  return (
    <Modal
      title="Duyệt nhanh"
      open={p.open}
      onCancel={() => p.onClose(picked, dismissedIds())}
      width={520}
      centered
      className="sw-modal"
      footer={
        <div className="sw-foot">
          <span>Đã lấy {picked.length} · Đã bỏ {history.filter((h) => h === 'L').length}</span>
          <Button type="primary" disabled={picked.length === 0} onClick={() => p.onQueue(picked, dismissedIds())}>
            Đưa {picked.length || ''} bài vào hàng đợi
          </Button>
        </div>
      }
    >
      {!card ? (
        <div className="sw-empty">{deck.length === 0 ? 'Không có bài nào theo bộ lọc đang chọn.' : 'Đã duyệt hết. Bài mới sẽ vào Hộp bài ở lượt cào tới.'}</div>
      ) : (
        <>
          <div className="sw-count">Bài {idx + 1} / {deck.length}</div>
          <div className="sw-stage">
            {next?.images[0] && <img src={next.images[0]} alt="" className="sw-preload" referrerPolicy="no-referrer" />}
            <div
              key={card.inboxId}
              className={`sw-card ${drag.active && !leaving ? 'is-drag' : ''}`}
              style={{ transform: `translateX(${x}px) rotate(${x / 28}deg)`, opacity: leaving ? 0 : 1 }}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
            >
              {hint && <div className={`sw-stamp is-${hint}`}>{hint === 'R' ? 'Lấy' : 'Bỏ qua'}</div>}
              <div className="sw-meta">
                <b>{card.source}</b>
                {card.author && card.author !== card.source && <span>{card.author}</span>}
                <span>{card.when}</span>
                {card.stats && <span>{card.stats}</span>}
              </div>
              {img && (
                <div className="sw-media">
                  <img src={img} alt="" draggable={false} referrerPolicy="no-referrer" onError={() => setBroken((b) => new Set(b).add(img))} />
                  {card.isVideo && <PlayCircleFilled className="sw-play" />}
                  {images.length > 1 && (
                    <>
                      <button type="button" className="sw-img-nav is-prev" onClick={() => stepImg(-1)} disabled={imgIdx === 0} aria-label="Ảnh trước"><LeftOutlined /></button>
                      <button type="button" className="sw-img-nav is-next" onClick={() => stepImg(1)} disabled={imgIdx >= images.length - 1} aria-label="Ảnh sau"><RightOutlined /></button>
                      <span className="sw-img-count">{Math.min(imgIdx, images.length - 1) + 1}/{images.length}</span>
                    </>
                  )}
                </div>
              )}
              {!img && card.isVideo && <div className="sw-novideo">Bài video, mở bài gốc để xem.</div>}
              {card.title && !body.startsWith(card.title) && <h3>{card.title}</h3>}
              <p>{body || (needsContent ? 'Đang tải nội dung…' : 'Bài không có chữ.')}</p>
            </div>
          </div>
          <div className="sw-actions">
            <Button size="large" danger icon={<CloseOutlined />} onClick={() => decide('L')}>Bỏ qua</Button>
            <Button size="large" icon={<UndoOutlined />} disabled={history.length === 0} onClick={() => void undo()} aria-label="Hoàn tác" />
            <Button size="large" icon={<ExportOutlined />} href={card.url} target="_blank" rel="noreferrer" aria-label="Mở bài gốc" />
            <Button size="large" type="primary" icon={<CheckOutlined />} onClick={() => decide('R')}>Lấy</Button>
          </div>
          <div className="sw-keys">← bỏ qua · → lấy · Z hoàn tác · ↑ ↓ đổi ảnh</div>
        </>
      )}
    </Modal>
  );
}
