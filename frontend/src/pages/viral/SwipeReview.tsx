import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Button, Modal, message } from 'antd';
import { CheckOutlined, CloseOutlined, ExportOutlined, UndoOutlined } from '@ant-design/icons';
import api from '../../config/axios';
import MediaGrid, { type MediaTile } from './MediaGrid';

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
  videoUrl?: string;
  /** Bài Threads: link video hết hạn thì xin được link mới */
  canRefreshVideo?: boolean;
  stats?: string;
  /** Tổng số ảnh của bài gốc; Facebook chỉ cho xem vài ảnh đầu của bài nhiều ảnh */
  mediaCount?: number;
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
  /** Mang bài đã lấy sang Đăng tự động để chọn nhiều page, nhóm */
  onCompose: (picked: number[], dismissed: number[]) => void;
  /** Mang bài đã lấy sang Đăng bằng Graph API */
  onSchedule?: (picked: number[], dismissed: number[]) => void;
  title?: string;
  /** Mỗi danh sách nhớ bài đã lấy riêng, không ghi đè lên nhau */
  storageKey?: string;
}

const PICKED_KEY = 'viralHub.swipePicked';
const SWIPE_PX = 110;

/**
 * Máy chủ video của Threads/Facebook từ chối (302) khi request kèm địa chỉ trang đang mở, mà thẻ <video> không có
 * thuộc tính referrerPolicy như <img>. Nên đổi chính sách của cả trang trong lúc phát, đóng thẻ thì trả lại như cũ.
 */
function useNoReferrer(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'referrer';
    meta.content = 'no-referrer';
    document.head.appendChild(meta);
    setReady(true);
    return () => { meta.content = 'strict-origin-when-cross-origin'; meta.remove(); };
  }, []);
  return ready;
}

/** Phát video ngay trong thẻ. Link hỏng thì xin link mới một lần, vẫn hỏng thì trả về ảnh bìa. */
function SwipeVideo({ card, poster, onFail }: { card: SwipePost; poster?: string; onFail: () => void }) {
  const [src, setSrc] = useState(card.videoUrl || '');
  const asked = useRef(false);
  const ready = useNoReferrer();
  const refresh = useCallback(() => {
    if (asked.current || !card.canRefreshVideo) { onFail(); return; }
    asked.current = true;
    api.get(`/viral-sources/inbox/${card.inboxId}/video`)
      .then((r) => { if (r.data?.url) setSrc(r.data.url); else onFail(); })
      .catch(onFail);
  }, [card.canRefreshVideo, card.inboxId, onFail]);
  useEffect(() => { if (!src) refresh(); }, [src, refresh]);
  return <video src={(ready && src) || undefined} poster={poster} autoPlay muted loop playsInline controls onError={() => { if (src) refresh(); }} />;
}

/** Video Facebook không có link phát trực tiếp thì dùng trình phát nhúng của Facebook (không cần nick). */
export const facebookEmbed = (url: string): string | null =>
  /^https?:\/\/([a-z]+\.)?facebook\.com\/(reel\/\d+|[^/?#]+\/videos\/(?:[^/?#]+\/)?\d+)/i.test(url)
    ? `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(url)}&show_text=false&autoplay=true&mute=1`
    : null;
/** Link phát được bằng thẻ video, không phải link trang */
const isMediaLink = (u?: string) => !!u && !/^https?:\/\/([a-z]+\.)?(facebook|threads|instagram|tiktok|youtube)\.(com|net)\//i.test(u);

const loadPicked = (key: string): number[] => {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'number') : [];
  } catch {
    return [];
  }
};
const savePicked = (key: string, ids: number[]) => {
  try { localStorage.setItem(key, JSON.stringify(ids)); } catch { /* bộ nhớ trình duyệt đầy → chỉ mất phần nhớ */ }
};

/** Duyệt Hộp bài kiểu quẹt thẻ: trái = bỏ qua, phải = lấy. Không tự đăng: bài lấy chỉ được giữ lại để người dùng đưa vào hàng đợi. */
export default function SwipeReview<T>(p: Props<T>) {
  const storageKey = p.storageKey || PICKED_KEY;
  const [noVideo, setNoVideo] = useState<Set<number>>(new Set());
  const [deck, setDeck] = useState<T[]>([]);
  const [idx, setIdx] = useState(0);
  const [picked, setPicked] = useState<number[]>([]);
  const [history, setHistory] = useState<('L' | 'R')[]>([]);
  const [drag, setDrag] = useState({ x: 0, active: false });
  const [leaving, setLeaving] = useState<'L' | 'R' | null>(null);
  /** Ảnh đang phóng to; null = lưới mọi ảnh */
  const [zoom, setZoom] = useState<number | null>(null);
  const [broken, setBroken] = useState<Set<string>>(new Set());
  const [contents, setContents] = useState<Record<number, string>>({});
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (p.open && !wasOpen.current) {
      const alive = new Set(p.posts.map(p.idOf));
      const kept = loadPicked(storageKey).filter((id) => alive.has(id));
      const keptSet = new Set(kept);
      setPicked(kept);
      setDeck(p.posts.filter((x) => !keptSet.has(p.idOf(x))));
      setIdx(0);
      setHistory([]);
      setZoom(null);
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
        savePicked(storageKey, n);
        return n;
      });
    }
    window.setTimeout(() => {
      setHistory((h) => [...h, dir]);
      setIdx((i) => i + 1);
      setZoom(null);
      setDrag({ x: 0, active: false });
      setLeaving(null);
    }, 180);
  }, [currentId, leaving, storageKey]);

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
        savePicked(storageKey, n);
        return n;
      });
    }
    setHistory((h) => h.slice(0, -1));
    setIdx((i) => i - 1);
    setZoom(null);
  }, [deck, history, idx, leaving, p, storageKey]);

  const images = (card?.images || []).filter((u) => !broken.has(u));
  const playable = !!card?.isVideo && !noVideo.has(card.inboxId) && (isMediaLink(card.videoUrl) || !!card.canRefreshVideo);
  const embed = card?.isVideo && !playable ? facebookEmbed(card.url) : null;
  const failVideo = useCallback(() => { if (currentId != null) setNoVideo((s) => new Set(s).add(currentId)); }, [currentId]);
  const tiles: MediaTile[] = [];
  if (card && playable) tiles.push({ key: 'video', poster: images[0], ratio: 9 / 16, video: <SwipeVideo key={card.inboxId} card={card} poster={images[0]} onFail={failVideo} /> });
  else if (card && embed) tiles.push({ key: 'video', poster: images[0], ratio: card.url.includes('/reel/') ? 9 / 16 : 16 / 9, video: <iframe src={embed} title="Video Facebook" allow="autoplay; encrypted-media; fullscreen" allowFullScreen /> });
  // Bài chỉ có một video thì ảnh còn lại chính là ảnh bìa của nó
  if (tiles.length === 0 || images.length > 1) tiles.push(...[...new Set(images)].map((src) => ({ key: src, src })));
  const tileCount = tiles.length;
  const missing = (card?.mediaCount || 0) - images.length;
  const stepImg = useCallback((d: number) => {
    if (tileCount < 2) return;
    setZoom((z) => (z == null ? (d > 0 ? 0 : null) : z + d < 0 ? null : Math.min(z + d, tileCount - 1)));
  }, [tileCount]);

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
    if (leaving || (e.target as HTMLElement).closest('button, a, video')) return;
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

  return (
    <Modal
      title={<>{p.title || 'Duyệt nhanh'}{card && <span className="sw-count">Bài {idx + 1} / {deck.length}</span>}</>}
      open={p.open}
      onCancel={() => p.onClose(picked, dismissedIds())}
      width="min(1320px, calc(100vw - 32px))"
      centered
      className="sw-modal"
      footer={
        <div className="sw-foot">
          <span>Đã lấy {picked.length} · Đã bỏ {history.filter((h) => h === 'L').length}</span>
          <span className="sw-keys">← bỏ qua · → lấy · Z hoàn tác · ↑ ↓ phóng to từng ảnh</span>
          <span className="sw-foot-actions">
            <Button disabled={picked.length === 0} onClick={() => p.onQueue(picked, dismissedIds())}>Đăng lên một page</Button>
            {p.onSchedule && <Button disabled={picked.length === 0} onClick={() => p.onSchedule!(picked, dismissedIds())}>Đăng bằng Graph API</Button>}
            <Button type="primary" disabled={picked.length === 0} onClick={() => p.onCompose(picked, dismissedIds())}>
              Chọn page và nhóm{picked.length ? ` (${picked.length})` : ''}
            </Button>
          </span>
        </div>
      }
    >
      {!card ? (
        <div className="sw-empty">{deck.length === 0 ? 'Không có bài nào theo bộ lọc đang chọn.' : 'Đã duyệt hết. Bài mới sẽ vào Hộp bài ở lượt cào tới.'}</div>
      ) : (
        <>
          <div className="sw-stage">
            {next?.images[0] && <img src={next.images[0]} alt="" className="sw-preload" referrerPolicy="no-referrer" />}
            <div
              key={card.inboxId}
              className={`sw-card ${tileCount > 0 ? 'has-media' : ''} ${drag.active && !leaving ? 'is-drag' : ''}`}
              style={{ transform: `translateX(${x}px) rotate(${x / 28}deg)`, opacity: leaving ? 0 : 1 }}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
            >
              {hint && <div className={`sw-stamp is-${hint}`}>{hint === 'R' ? 'Lấy' : 'Bỏ qua'}</div>}
              {tiles.length > 0 && (
                <MediaGrid key={`m${card.inboxId}`} tiles={tiles} zoom={zoom} onZoom={setZoom} onBroken={(u) => setBroken((b) => new Set(b).add(u))} />
              )}
              <div className="sw-text">
                <div className="sw-meta">
                  <b>{card.source}</b>
                  {card.author && card.author.toLowerCase() !== card.source.toLowerCase() && <span>{card.author}</span>}
                  <span>{card.when}</span>
                  {card.stats && <span>{card.stats}</span>}
                </div>
                {card.isVideo && !playable && !embed && <div className="sw-novideo">Video này không phát được ở đây, mở bài gốc để xem.</div>}
                {!card.isVideo && images.length > 0 && missing > 0 && <div className="sw-novideo">Bài gốc còn {missing} ảnh nữa, Facebook chỉ cho xem trước {images.length} ảnh.</div>}
                {card.title && !body.startsWith(card.title) && <h3>{card.title}</h3>}
                <p>{body || (needsContent ? 'Đang tải nội dung…' : 'Bài không có chữ.')}</p>
              </div>
            </div>
          </div>
          <div className="sw-actions">
            <Button size="large" danger icon={<CloseOutlined />} onClick={() => decide('L')}>Bỏ qua</Button>
            <Button size="large" icon={<UndoOutlined />} disabled={history.length === 0} onClick={() => void undo()} aria-label="Hoàn tác" />
            <Button size="large" icon={<ExportOutlined />} href={card.url} target="_blank" rel="noreferrer" aria-label="Mở bài gốc" />
            <Button size="large" type="primary" icon={<CheckOutlined />} onClick={() => decide('R')}>Lấy</Button>
          </div>
        </>
      )}
    </Modal>
  );
}
