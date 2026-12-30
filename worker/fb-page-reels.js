// Đọc 10 video mới nhất ở tab Reels của Fanpage bằng 1 lần tải HTML: không đăng nhập, không mở trình duyệt.
// Facebook nhúng sẵn dữ liệu (giờ đăng, nội dung, ảnh bìa, lượt xem, tương tác) trong các thẻ <script type="application/json">.
const HEADERS = {
  accept: 'text/html,application/xhtml+xml',
  'accept-language': 'vi',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
  'sec-fetch-site': 'none',
  'upgrade-insecure-requests': '1',
};
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

// Cào liên tục chạy 15 phút/lần; tab luôn giữ 10 video mới nhất nên đọc mỗi giờ là đủ
const REELS_EVERY_MS = 60 * 60 * 1000;
const lastReadAt = new Map();

/** "1,8K" · "2 triệu" · "50K" · 1234 → số. Dấu phẩy và dấu chấm đứng trước đơn vị đều là phần thập phân. */
function parseCount(v) {
  if (typeof v === 'number') return v;
  const m = String(v || '').trim().match(/^([\d.,]+)\s*(k|nghìn|m|tr|triệu|b|tỷ)?/i);
  if (!m) return 0;
  const unit = (m[2] || '').toLowerCase();
  if (!unit) return parseInt(m[1].replace(/[.,]/g, ''), 10) || 0;
  const mult = unit === 'k' || unit === 'nghìn' ? 1e3 : unit === 'b' || unit === 'tỷ' ? 1e9 : 1e6;
  return Math.round((parseFloat(m[1].replace(',', '.')) || 0) * mult);
}

function walk(node, visit) {
  if (!node || typeof node !== 'object') return;
  visit(node);
  for (const k of Object.keys(node)) walk(node[k], visit);
}

function readStats(node) {
  const out = {};
  walk(node, (n) => {
    if (out.comments === undefined && n.total_comment_count !== undefined) out.comments = parseCount(n.total_comment_count);
    if (out.shares === undefined && n.share_count_reduced !== undefined) out.shares = parseCount(n.share_count_reduced);
    if (out.reactions === undefined) {
      const c = n.reaction_count?.count ?? n.likers?.count ?? n.unified_reactors?.count;
      if (typeof c === 'number') out.reactions = c;
    }
  });
  return out;
}

function parsePageReels(html) {
  const stories = new Map();
  const stats = new Map();
  for (const m of String(html || '').matchAll(/<script type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)) {
    if (!/profile_reel_node|FBReelsFeedbackBar/.test(m[1])) continue;
    let json;
    try { json = JSON.parse(m[1]); } catch (_) { continue; }
    walk(json, (n) => {
      const story = n.profile_reel_node?.node;
      const id = story?.short_form_video_context?.video?.id;
      if (id && story.creation_time && !stories.has(id)) stories.set(id, story);
      // Số tương tác đến ở một mảnh riêng, ghép lại theo ID video
      const partId = n.data?.video?.id;
      if (partId) stats.set(partId, { ...stats.get(partId), ...readStats(n.data) });
    });
  }
  return Array.from(stories, ([id, story]) => {
    const ctx = story.short_form_video_context;
    const s = { reactions: 0, comments: 0, shares: 0, ...readStats(story), ...stats.get(id) };
    const cover = ctx.playback_video?.thumbnailImage?.uri || ctx.video?.first_frame_thumbnail || '';
    const viralScore = s.reactions + s.comments * 2 + s.shares * 3;
    const postedAt = story.creation_time * 1000;
    return {
      id: `reel_${id}`,
      url: `https://www.facebook.com/reel/${id}/`,
      author: 'Thành viên nhóm', // bộ quét thay bằng tên Page
      caption: (story.message?.text || '').trim() || 'Bài viết không có tiêu đề',
      previewCover: cover,
      images: cover ? [cover] : [],
      mediaType: 'VIDEO',
      mediaCount: 1,
      postKind: 'REEL',
      postedAt,
      publishedAt: new Date(postedAt).toISOString(),
      postedUtime: story.creation_time,
      postedTime: new Date(postedAt).toLocaleString('vi-VN'),
      ...s,
      views: parseCount(ctx.play_count ?? ctx.play_count_reduced),
      viralScore,
      isViral: viralScore >= 50,
    };
  });
}

/** Cào liên tục (incremental) thì mỗi Page đọc 1 lần/giờ; người dùng bấm cào thì luôn đọc. */
function reelsDue(pageTarget, incremental, now = Date.now()) {
  return !incremental || now - (lastReadAt.get(pageTarget.url) || 0) >= REELS_EVERY_MS;
}

/** Không bao giờ ném lỗi: thiếu Reels thì lượt quét dòng thời gian vẫn trả kết quả. */
async function fetchPageReels(pageTarget) {
  let api = null;
  try {
    api = await require('playwright').request.newContext({ userAgent: USER_AGENT, extraHTTPHeaders: HEADERS });
    const id = String(pageTarget.url).match(/profile\.php\?id=(\d+)/)?.[1];
    const url = id ? `https://www.facebook.com/profile.php?id=${id}&sk=reels_tab` : `${String(pageTarget.url).split('?')[0].replace(/\/+$/, '')}/reels/`;
    const res = await api.get(url, { timeout: 20000 });
    const items = res.ok() ? parsePageReels(await res.text()) : [];
    if (items.length) lastReadAt.set(pageTarget.url, Date.now());
    return items;
  } catch (e) {
    console.warn(`[FB_Hunter] ⚠️ Không đọc được tab Reels: ${e.message.split('\n')[0]}`);
    return [];
  } finally {
    await api?.dispose().catch(() => { });
  }
}

module.exports = { fetchPageReels, parsePageReels, parseCount, reelsDue };
