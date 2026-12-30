const test = require('node:test');
const assert = require('node:assert');
const { collectSearchPosts, shorterKeywords, rankSearchPosts, keywordFromSearchUrl, huntThreads } = require('../threads-hunter');

const post = (code, extra = {}) => ({ code, user: { username: 'thu' }, like_count: 5, taken_at: 1797900000, caption: { text: 'bài ' + code }, text_post_app_info: { direct_reply_count: 2, repost_count: 1 }, ...extra });

test('chỉ lấy bài gốc của chuỗi, đọc đủ ảnh/video/số liệu', () => {
  const map = new Map();
  collectSearchPosts({ a: [{ thread_items: [{ post: post('A', { carousel_media: [
    { image_versions2: { candidates: [{ url: 'x1' }, { url: 'nho' }] } },
    { image_versions2: { candidates: [{ url: 'x2' }] }, video_versions: [{ url: 'v' }] }] }) }, { post: post('TU_TRA_LOI') }] }] }, map);
  assert.deepStrictEqual([...map.keys()], ['A']);
  const it = map.get('A');
  assert.deepStrictEqual(it.mediaUrls, ['x1', 'x2']);
  assert.strictEqual(it.mediaType, 'VIDEO');
  assert.strictEqual(it.videoUrl, 'v');
  assert.strictEqual(it.viralScore, 5 + 2 * 2 + 3);
  assert.strictEqual(it.url, 'https://www.threads.net/@thu/post/A');
});

test('cụm dài thì bớt chữ cuối, không ngắn hơn 2 chữ', () => {
  assert.deepStrictEqual(shorterKeywords('cảnh báo lừa đảo mới'), ['cảnh báo lừa đảo', 'cảnh báo lừa', 'cảnh báo']);
  assert.deepStrictEqual(shorterKeywords('giá vàng nay'), ['giá vàng']);
  assert.deepStrictEqual(shorterKeywords('ngân hàng'), []);
});

test('bỏ bài quá cũ, bài đúng cụm từ khoá lên trước bài nhiều tương tác', () => {
  const now = Date.parse('2026-12-23T00:00:00Z');
  const mk = (id, caption, viralScore, d) => ({ id, caption, viralScore, publishedAt: d });
  const out = rankSearchPosts([
    mk('cu', 'giá vàng', 999, '2026-06-01T00:00:00Z'),
    mk('gan', 'Hỏi giá  vàng.', 500, '2026-12-20T00:00:00Z'),
    mk('lac', 'chuyện hôm nay', 9000, '2026-12-20T00:00:00Z'),
    mk('dung', 'Giá vàng hôm nay tăng', 10, '2026-12-20T00:00:00Z'),
  ], 'giá vàng hôm nay', now);
  assert.deepStrictEqual(out.map((x) => x.id), ['dung', 'gan']);
});

test('link tìm kiếm Threads ra từ khoá', () => {
  assert.strictEqual(keywordFromSearchUrl('https://www.threads.net/search?q=m%C3%A8o+con&serp_type=default'), 'mèo con');
  assert.strictEqual(keywordFromSearchUrl('https://www.threads.net/@meo'), '');
});

test('nguồn từ khoá đi đường đọc nhanh; fastOnly lỗi thì không mở trình duyệt', async (t) => {
  t.mock.method(global, 'fetch', async () => ({ ok: false, status: 429 }));
  const r = await huntThreads({ targetUrl: 'https://www.threads.net/search?q=meo', fastOnly: true });
  assert.strictEqual(r.success, false);
  assert.match(r.error, /429/);
});
