const test = require('node:test');
const assert = require('node:assert');
const { parseLatest, peekFacebook } = require('../fb-peek');

const story = (id, at, media) => ({ __typename: 'Story', post_id: id, creation_time: at, comet_sections: { content: { story: {
  actors: [{ name: 'Page A' }], message: { text: 'Bài ' + id }, attachments: media } } }, feedback: { reaction_count: { count: 7 }, share_count: { count: 2 }, total_comment_count: 3 } });
const html = (...s) => s.map((x) => `<script type="application/json" data-x>${JSON.stringify({ a: [x] })}</script>`).join('');

test('đọc đủ bài, mới nhất lên trước, link theo mã số', () => {
  const items = parseLatest(html(
    story('1', 100, [{ media: { __typename: 'Photo', photo_image: { uri: 'anh' } } }]),
    story('2', 200, [{ media: { __typename: 'Video', browser_native_sd_url: 'sd', browser_native_hd_url: 'hd', preferred_thumbnail: { image: { uri: 'bia' } } } }]),
  ), 'https://www.facebook.com/pageA?ref=x');
  assert.deepStrictEqual(items.map((i) => i.postId), ['2', '1']);
  assert.strictEqual(items[0].videoUrl, 'hd');
  assert.deepStrictEqual(items[0].images, ['bia']);
  assert.strictEqual(items[1].mediaType, 'IMAGE');
  assert.strictEqual(items[1].url, 'https://www.facebook.com/pageA/posts/1');
  assert.strictEqual(items[1].viralScore, 7 + 3 * 2 + 2 * 3);
});

test('group kín khác với bị chặn', async () => {
  const reply = (over) => async () => ({ ok: true, url: 'https://www.facebook.com/groups/1', text: async () => '<html></html>', ...over });
  assert.strictEqual((await peekFacebook('https://www.facebook.com/groups/1', reply())).blocked, undefined);
  assert.strictEqual((await peekFacebook('https://www.facebook.com/groups/1', reply({ url: 'https://www.facebook.com/login/?next=1' }))).blocked, true);
  assert.strictEqual((await peekFacebook('https://www.facebook.com/groups/1', reply({ ok: false, status: 429 }))).blocked, true);
  assert.strictEqual((await peekFacebook('http://127.0.0.1:8081/')).success, false);
});
