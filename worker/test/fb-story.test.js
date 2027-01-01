const test = require('node:test');
const assert = require('node:assert');
const { findStory, fetchPublicStory, fetchAlbumPhotos, targetOf, isLoginPageText } = require('../fb-story');

const photo = (id) => ({ media: { __typename: 'Photo', id, photo_image: { uri: `anh-${id}` } } });
const story = (id, url, text, attachments = []) => ({ __typename: 'Story', post_id: id, url, comet_sections: { content: { story: {
  actors: [{ name: 'Page A' }], message: { text }, attachments } } } });
const page = (nodes, metas = '') => metas + nodes.map((x) => `<script type="application/json">${JSON.stringify({ a: [x] })}</script>`).join('');
const P = 'https://www.facebook.com/pageA/posts/';

test('đọc mã bài từ các dạng link', () => {
  assert.strictEqual(targetOf(`${P}123456789`).post, '123456789');
  assert.strictEqual(targetOf(`${P}pfbid02Ab?x=1`).post, 'pfbid02Ab');
  assert.strictEqual(targetOf(`${P}%C4%91%E1%BB%99i-tuyen/123456789/`).post, '123456789');
  assert.strictEqual(targetOf('https://www.facebook.com/groups/1/permalink/123456789/').post, '123456789');
  assert.strictEqual(targetOf('https://www.facebook.com/permalink.php?story_fbid=pfbid0X&id=1').post, 'pfbid0X');
  assert.strictEqual(targetOf('https://www.facebook.com/pageA/videos/ten/123456789/').video, '123456789');
  assert.strictEqual(targetOf('https://www.facebook.com/watch/?v=123456789').video, '123456789');
});

test('chỉ nhận bài đúng mã, không lấy bài kèm theo hay video gợi ý', () => {
  const html = page([
    story('222222', `${P}pfbidKHAC`, 'Bài khác', [{ media: { __typename: 'Video', browser_native_hd_url: 'video-la' } }]),
    story('111111', `${P}pfbidDUNG`, '‼️ Bài đúng 🥰'),
  ]);
  for (const u of [`${P}111111`, `${P}pfbidDUNG`]) {
    const s = findStory(html, [u]);
    assert.strictEqual(s.text, '‼️ Bài đúng 🥰');
    assert.strictEqual(s.isVideo, false);
    assert.strictEqual(s.video, '');
  }
  assert.strictEqual(findStory(html, [`${P}333333`]), null);
});

test('link video: đúng video, chữ bị cắt thì lấy bản đầy đủ', () => {
  const full = 'Một đoạn mô tả đủ dài để bị cắt ở giữa chừng';
  const html = page([
    { __typename: 'Video', id: '999999999', browser_native_hd_url: 'goi-y' },
    { __typename: 'Video', id: '123456789', browser_native_hd_url: 'dung', owner: { name: 'Page A' } },
    { text: full },
  ], '<meta property="og:url" content="https://web.facebook.com/reel/123456789/"><meta property="og:description" content="Một đoạn mô tả đủ dài để...">');
  const s = findStory(html, ['https://www.facebook.com/reel/123456789']);
  assert.deepStrictEqual([s.text, s.video, s.isVideo, s.author], [full, 'dung', true, 'Page A']);
  assert.strictEqual(findStory(html, ['https://www.facebook.com/reel/555555555']), null);
});

test('album: đi tiếp từng ảnh tới khi đủ', async () => {
  const at = [{ all_subattachments: { count: 4, nodes: [photo('1'), photo('2')] } }];
  const s = findStory(page([story('111111', `${P}111111`, 'Album', at)]), [`${P}111111`]);
  assert.deepStrictEqual([s.images.length, s.photoCount], [2, 4]);
  const next = { 2: '3', 3: '4', 4: '1' };
  const fake = async (u) => {
    const id = u.match(/fbid=(\d+)/)[1];
    assert.ok(u.includes('set=pcb.111111'));
    return { ok: true, url: u, text: async () => page([{ currMedia: { id, image: { uri: `anh-${id}` } }, nextMediaAfterNodeId: { id: next[id] } }]) };
  };
  assert.deepStrictEqual(await fetchAlbumPhotos(s, fake), ['anh-1', 'anh-2', 'anh-3', 'anh-4']);
});

test('trang đăng nhập không phải nội dung bài', async () => {
  assert.strictEqual(await fetchPublicStory(`${P}111111`, async () => ({ ok: true, url: 'https://www.facebook.com/login/?next=1', text: async () => '' })), null);
  assert.ok(isLoginPageText('Bạn đã đăng nhập trên điện thoại? Quét mã QR bằng camera trên điện thoại'));
  assert.ok(!isLoginPageText('Quán mới mở, quét mã QR để nhận quà'));
});
