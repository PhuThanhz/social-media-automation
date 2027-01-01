// Đọc đúng 1 bài Facebook theo MÃ BÀI từ dữ liệu JSON có sẵn trong trang.
// Trang của 1 bài kèm theo 8–10 bài khác của Page và video gợi ý, nên đoán "bài chính" theo vị trí trên màn hình
// hay lấy nhầm chữ / video của bài khác. Không chắc chắn đúng bài thì trả null, không đoán.
const { HEADERS, walk, mediaOf } = require('./fb-peek');

const VIDEO_PATH = /\/(?:reel|videos|watch)\b/i;

function decodeEntities(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

/** Mã bài nằm trong link: số hoặc pfbid của bài, và mã video của link reel/videos/watch. */
function targetOf(url) {
  const s = decodeEntities(url);
  const post = s.match(/\/(?:posts|permalink)\/(?:[^/?#]*\/)?(pfbid\w+|\d{6,})(?=[/?#]|$)/i)
    || s.match(/[?&](?:story_fbid|multi_permalinks)=(pfbid\w+|\d{6,})/i);
  const video = s.match(/\/reel\/(\d{6,})/i) || s.match(/\/videos\/(?:[^?#]*\/)?(\d{6,})/i) || s.match(/\/watch\/?\?(?:[^#]*&)?v=(\d{6,})/i);
  return { post: post ? post[1] : '', video: video ? video[1] : '' };
}

function jsonBlocks(html) {
  const out = [];
  for (const m of String(html || '').matchAll(/<script type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)) {
    try { out.push(JSON.parse(m[1])); } catch (_) { /* khối không phải JSON */ }
  }
  return out;
}

function metaOf(html, prop) {
  const m = String(html || '').match(new RegExp(`<meta[^>]+property="${prop}"[^>]+content="([^"]*)"`, 'i'));
  return m ? decodeEntities(m[1]).trim() : '';
}

const clean = (t) => String(t || '').replace(/\uFFFC/g, '').trim();

/** Trang chỉ kèm 5 ảnh đầu của album: lấy tổng số ảnh và mã các ảnh đã kèm để đi tiếp từ ảnh cuối. */
function albumOf(attachments) {
  let ids = [];
  let total = 0;
  walk(attachments, (n) => {
    const all = n.all_subattachments;
    if (!all || !Array.isArray(all.nodes)) return;
    if (typeof all.count === 'number') total = Math.max(total, all.count);
    const found = all.nodes.map((x) => x?.media).filter((m) => m && m.id).map((m) => String(m.id));
    if (found.length > ids.length) ids = found;
  });
  return { ids, total };
}

/**
 * urls: link người dùng đưa, link sau khi chuyển hướng. Khớp theo mã bài / pfbid / mã video.
 * Trả { postId, text, author, images, video, photoIds, photoCount, isVideo } hoặc null khi không có đúng bài.
 */
function findStory(html, urls) {
  const ogUrl = metaOf(html, 'og:url');
  const targets = [].concat(urls).filter(Boolean).map(targetOf);
  const og = targetOf(ogUrl);
  const postIds = new Set([...targets.map((t) => t.post), og.post].filter(Boolean));
  const videoIds = new Set(targets.map((t) => t.video).filter(Boolean));
  if (!videoIds.size && og.video) videoIds.add(og.video); // link /posts/ mà Facebook chuyển sang trang video
  if (!postIds.size && !videoIds.size) return null;

  const blocks = jsonBlocks(html);
  let story = null;
  const rank = (n) => (n.comet_sections?.content?.story ? 2 : 0) + (n.attachments || n.comet_sections ? 1 : 0);
  for (const b of blocks) {
    walk(b, (n) => {
      if (n.__typename !== 'Story' || !n.post_id) return;
      const own = targetOf(n.url || n.wwwURL || n.permalink_url || '');
      if (!postIds.has(String(n.post_id)) && !(own.post && postIds.has(own.post)) && !(own.video && videoIds.has(own.video))) return;
      if (!story || rank(n) > rank(story)) story = n;
    });
  }

  if (story && rank(story) >= 2) {
    const inner = story.comet_sections?.content?.story || {};
    const text = inner.comet_sections?.message?.story?.message?.text || inner.message?.text || story.message?.text || '';
    const shared = inner.attached_story?.message?.text || inner.attached_story?.comet_sections?.message?.story?.message?.text || '';
    let attachments = inner.attachments || story.attachments;
    let media = mediaOf(attachments);
    if (!media.images.length && !media.video && !media.hasVideo) {
      attachments = inner.attached_story?.attachments;
      media = mediaOf(attachments);
    }
    const album = albumOf(attachments);
    return {
      postId: String(story.post_id),
      text: clean(text || shared),
      author: inner.actors?.[0]?.name || story.actors?.[0]?.name || '',
      images: media.images,
      video: media.video,
      isVideo: media.hasVideo,
      photoIds: album.ids,
      photoCount: Math.max(album.total, media.images.length),
    };
  }

  // Link reel / video: trang không có khối bài. Chữ lấy từ og:description của đúng trang này; bị cắt "…" thì
  // tìm bản đầy đủ bắt đầu y hệt trong JSON.
  const isVideoPage = videoIds.size > 0 && [...[].concat(urls), ogUrl].some((u) => VIDEO_PATH.test(u || ''));
  const desc = metaOf(html, 'og:description');
  if (!isVideoPage || !ogUrl || !videoIds.has(targetOf(ogUrl).video)) return null;
  let text = desc;
  const head = desc.replace(/(?:…|\.{3})\s*$/, '');
  if (head !== desc && head.length >= 20) {
    for (const b of blocks) walk(b, (n) => { if (typeof n.text === 'string' && n.text.startsWith(head) && n.text.length > text.length) text = n.text; });
  }
  let video = '';
  let author = '';
  for (const b of blocks) {
    walk(b, (n) => {
      if (!videoIds.has(String(n.id || n.videoId || ''))) return;
      if (!video) video = mediaOf(n).video;
      if (!author && n.owner?.name) author = n.owner.name;
    });
  }
  return { postId: '', text: clean(text), author, images: [], video, isVideo: true, photoIds: [], photoCount: 0 };
}

async function getHtml(url, fetchImpl) {
  const res = await fetchImpl(url, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
  if (!res.ok || /\/(login|checkpoint)/i.test(res.url || '')) return null;
  return { html: await res.text(), url: res.url || url };
}

/** Đọc bài công khai không cần nick (~1 giây). Bài riêng tư / group đòi đăng nhập → null. */
async function fetchPublicStory(url, fetchImpl = fetch) {
  try {
    const page = await getHtml(url, fetchImpl);
    return page ? findStory(page.html, [url, page.url]) : null;
  } catch (_) { return null; }
}

/** Trang xem 1 ảnh: link ảnh này + mã ảnh kế tiếp trong cùng album. */
function photoFromHtml(html, id) {
  let uri = '';
  let next = '';
  for (const b of jsonBlocks(html)) {
    walk(b, (n) => {
      if (String(n.id || '') === String(id)) uri = uri || n.viewer_image?.uri || n.image?.uri || '';
      if (n.nextMediaAfterNodeId?.id) next = next || String(n.nextMediaAfterNodeId.id);
    });
  }
  return { uri, next };
}

/** Album công khai nhiều hơn số ảnh trang kèm sẵn: đi tiếp từng ảnh trong đúng album (set=pcb.<mã bài>). Trả đủ ảnh theo thứ tự bài. */
async function fetchAlbumPhotos(story, fetchImpl = fetch) {
  const images = [...story.images];
  const seen = new Set(story.photoIds);
  let id = story.photoIds[story.photoIds.length - 1];
  const want = Math.min(story.photoCount, 40);
  const stopAt = Date.now() + 45000;
  if (!story.postId || !id || story.photoIds.length !== images.length) return images;
  const open = (x) => getHtml(`https://www.facebook.com/photo/?fbid=${x}&set=pcb.${story.postId}`, fetchImpl);
  try {
    let page = await open(id);
    while (page && images.length < want && Date.now() < stopAt) {
      const { next } = photoFromHtml(page.html, id);
      if (!next || seen.has(next)) break;
      seen.add(next);
      id = next;
      page = await open(id);
      const uri = page ? photoFromHtml(page.html, id).uri : '';
      if (!uri) break;
      images.push(uri);
    }
  } catch (_) { /* mất mạng giữa chừng: giữ số ảnh đã có */ }
  return images;
}

/** Chữ của trang đăng nhập / giao diện Facebook, không phải nội dung bài. */
const LOGIN_TEXT = /Quét mã QR bằng camera|Bạn đã đăng nhập trên điện thoại|Tạo tài khoản mới[\s\S]{0,400}Quên mật khẩu|Scan the QR code|Forgot (?:password|account)\?[\s\S]{0,200}Create new account/i;
const isLoginPageText = (t) => LOGIN_TEXT.test(String(t || ''));

module.exports = { findStory, fetchPublicStory, fetchAlbumPhotos, photoFromHtml, targetOf, isLoginPageText };
