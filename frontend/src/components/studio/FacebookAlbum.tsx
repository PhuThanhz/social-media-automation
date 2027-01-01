export interface AlbumMedia { url: string; kind: 'image' | 'video' }

/** Xếp ảnh, video gần giống album trên bảng tin Facebook: tối đa 5 ô, còn lại gộp thành "+N" */
export default function FacebookAlbum({ media }: { media: AlbumMedia[] }) {
  const shown = media.slice(0, 5);
  const more = media.length - shown.length;
  if (!shown.length) return null;
  return (
    <div className={`fb-album is-${shown.length}`}>
      {shown.map((m, i) => (
        <div key={m.url}>
          {m.kind === 'video'
            ? <video src={m.url} controls={shown.length === 1} muted preload="metadata" />
            : <img src={m.url} alt="" referrerPolicy="no-referrer" />}
          {more > 0 && i === shown.length - 1 && <span>+{more}</span>}
        </div>
      ))}
    </div>
  );
}
