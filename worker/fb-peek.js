// Ngó bài mới nhất của Page / group công khai bằng 1 lần tải HTML: không nick, không mở trình duyệt (~1 giây).
// Người chưa đăng nhập chỉ thấy 1–3 bài đầu, nên gọi thường xuyên thì ra bài nào lấy được bài đó.
const HEADERS = {
  accept: 'text/html,application/xhtml+xml',
  'accept-language': 'vi',
  'accept-encoding': 'gzip, br',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
  'sec-fetch-site': 'none',
  'upgrade-insecure-requests': '1',
  'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
};

function walk(node, visit) {
  if (!node || typeof node !== 'object') return;
  visit(node);
  for (const k of Object.keys(node)) walk(node[k], visit);
}

function mediaOf(attachments) {
  const images = new Set();
  let video = '';
  let cover = '';
  let hasVideo = false;
  walk(attachments, (n) => {
    if (n.__typename === 'Photo') {
      const uri = n.viewer_image?.uri || n.photo_image?.uri || n.image?.uri || n.large_share_image?.uri;
      if (uri) images.add(uri);
    }
    const file = n.browser_native_hd_url || n.browser_native_sd_url;
    if (file && !video) video = file;
    if (n.__typename === 'Video') hasVideo = true;
    const thumb = n.preferred_thumbnail?.image?.uri || n.first_frame_thumbnail || n.thumbnailImage?.uri;
    if (thumb && !cover) cover = thumb;
    // Bài chia sẻ link báo: ảnh nằm ở large_share_image
    if (n.large_share_image?.uri) images.add(n.large_share_image.uri);
  });
  return { images: [...images], video, cover, hasVideo: hasVideo || Boolean(video) };
}

/** Link ổn định theo mã số: link pfbid của Facebook đổi sau mỗi lần tải nên không so trùng được. */
function stableUrl(sourceUrl, postId) {
  const base = String(sourceUrl).split(/[?#]/)[0].replace(/\/+$/, '');
  const id = String(sourceUrl).match(/profile\.php\?(?:.*&)?id=(\d+)/)?.[1];
  return id ? `https://www.facebook.com/${id}/posts/${postId}` : `${base}/posts/${postId}`;
}

function parseLatest(html, sourceUrl) {
  const stories = new Map();
  for (const m of String(html || '').matchAll(/<script type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)) {
    if (!m[1].includes('"Story"')) continue;
    let json;
    try { json = JSON.parse(m[1]); } catch (_) { continue; }
    walk(json, (n) => {
      if (n.__typename === 'Story' && n.post_id && n.comet_sections && !stories.has(n.post_id)) stories.set(n.post_id, n);
    });
  }
  const items = [];
  for (const [postId, s] of stories) {
    const inner = s.comet_sections.content?.story || {};
    let created = 0;
    const stat = {};
    walk(s, (n) => {
      if (!created && typeof n.creation_time === 'number') created = n.creation_time;
      if (stat.reactions === undefined && typeof n.reaction_count?.count === 'number') stat.reactions = n.reaction_count.count;
      if (stat.shares === undefined && typeof n.share_count?.count === 'number') stat.shares = n.share_count.count;
      if (stat.comments === undefined) {
        const c = n.total_comment_count ?? n.comments?.total_count;
        if (typeof c === 'number') stat.comments = c;
      }
    });
    if (!created) continue;
    const text = inner.comet_sections?.message?.story?.message?.text || inner.message?.text || s.message?.text || '';
    const shared = inner.attached_story?.message?.text || inner.attached_story?.comet_sections?.message?.story?.message?.text || '';
    let media = mediaOf(inner.attachments || s.attachments);
    if (!media.images.length && !media.video) media = mediaOf(inner.attached_story?.attachments);
    const images = media.video ? [media.cover || media.images[0]].filter(Boolean) : media.images;
    const reactions = stat.reactions || 0;
    const comments = stat.comments || 0;
    const shares = stat.shares || 0;
    const at = new Date(created * 1000);
    items.push({
      postId,
      url: stableUrl(sourceUrl, postId),
      author: inner.actors?.[0]?.name || s.actors?.[0]?.name || '',
      caption: (text || shared).trim() || 'Bài viết không có tiêu đề',
      images,
      previewCover: images[0] || '',
      ...(media.video ? { videoUrl: media.video } : {}),
      mediaType: media.video ? 'VIDEO' : images.length ? 'IMAGE' : 'TEXT',
      mediaCount: media.video ? 1 : images.length,
      postedAt: at.getTime(),
      publishedAt: at.toISOString(),
      postedUtime: created,
      statsAt: new Date().toISOString(),
      reactions,
      comments,
      shares,
      viralScore: reactions + comments * 2 + shares * 3,
    });
  }
  return items.sort((a, b) => b.postedUtime - a.postedUtime);
}

/** Không thấy bài nào = group kín, page chặn khách hoặc Facebook đòi đăng nhập → success false để nơi gọi dùng nick. */
async function peekFacebook(sourceUrl, fetchImpl = fetch) {
  if (!/^https:\/\/www\.facebook\.com\//i.test(String(sourceUrl || ''))) return { success: false, error: 'Không phải link Facebook', items: [] };
  const url = /\/groups\//i.test(sourceUrl) ? `${sourceUrl.split(/[?#]/)[0].replace(/\/+$/, '')}/?sorting_setting=CHRONOLOGICAL` : sourceUrl;
  try {
    const res = await fetchImpl(url, { headers: HEADERS, signal: AbortSignal.timeout(20000) });
    if (!res.ok) return { success: false, blocked: true, error: `Facebook trả lỗi HTTP ${res.status}`, items: [] };
    if (/\/(login|checkpoint)/i.test(res.url || '')) return { success: false, blocked: true, error: 'Facebook đòi đăng nhập', items: [] };
    const items = parseLatest(await res.text(), sourceUrl);
    return items.length ? { success: true, items } : { success: false, error: 'Không đọc được bài khi chưa đăng nhập', items: [] };
  } catch (e) {
    return { success: false, blocked: true, error: e.message, items: [] };
  }
}

module.exports = { peekFacebook, parseLatest, stableUrl, HEADERS, walk, mediaOf };
