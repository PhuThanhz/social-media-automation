const test = require('node:test');
const assert = require('node:assert');
const { parsePageReels, parseCount, reelsDue } = require('../fb-page-reels');

const script = (o) => `<script type="application/json" data-sjs>${JSON.stringify(o)}</script>`;
const story = {
  require: [{ edges: [{ profile_reel_node: { node: {
    creation_time: 1790000000,
    message: { text: 'Video thử nghiệm' },
    short_form_video_context: { play_count_reduced: '1,8K', video: { id: '111' }, playback_video: { thumbnailImage: { uri: 'https://example.com/a.jpg' } } },
  } } }] }],
};
const stats = { require: [{ label: 'x$defer$FBReelsFeedbackBar_feedback', data: {
  video: { id: '111' }, feedback: { total_comment_count: 7, share_count_reduced: '2', likers: { count: 40 } },
} }] };

test('ghép nội dung và số tương tác theo ID video', () => {
  const [it, ...rest] = parsePageReels(script(story) + script(stats));
  assert.strictEqual(rest.length, 0);
  assert.strictEqual(it.url, 'https://www.facebook.com/reel/111/');
  assert.strictEqual(it.mediaType, 'VIDEO');
  assert.strictEqual(it.caption, 'Video thử nghiệm');
  assert.strictEqual(it.postedAt, 1790000000000);
  assert.deepStrictEqual([it.reactions, it.comments, it.shares, it.views, it.viralScore], [40, 7, 2, 1800, 60]);
});

test('trang lạ hoặc JSON hỏng thì trả rỗng, không lỗi', () => {
  assert.deepStrictEqual(parsePageReels(''), []);
  assert.deepStrictEqual(parsePageReels('<script type="application/json">{"profile_reel_node":</script>'), []);
});

test('đọc số rút gọn tiếng Việt và tiếng Anh', () => {
  assert.deepStrictEqual(['50K', '1,8K', '1.8K', '1 triệu', '2,5 triệu', '3M', '1.234', 12, ''].map(parseCount),
    [50000, 1800, 1800, 1000000, 2500000, 3000000, 1234, 12, 0]);
});

test('bấm cào thì luôn đọc Reels', () => {
  assert.strictEqual(reelsDue({ url: 'https://www.facebook.com/x' }, false), true);
  assert.strictEqual(reelsDue({ url: 'https://www.facebook.com/x' }, true), true);
});
