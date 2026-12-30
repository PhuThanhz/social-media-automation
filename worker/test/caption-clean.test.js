const test = require('node:test');
const assert = require('node:assert');
const { stripSourceHashtags: s, cleanScrapeResult } = require('../caption-clean');

test('bỏ hashtag kênh nguồn ở cuối bài', () => {
  assert.equal(s('Tin nóng hôm nay.\nNguồn: Báo Tiền Phong\n#beatvn'), 'Tin nóng hôm nay.\nNguồn: Báo Tiền Phong');
  assert.equal(s('Đã có chủ #beatvn'), 'Đã có chủ');
  assert.equal(s('Cùng nhìn lại nhé! \n#WeYoung2026 #THtrueTEA #DamDaViTraTuNhien'), 'Cùng nhìn lại nhé!');
  assert.equal(s('Đẹp quá! #WeYoung #ẨmThực'), 'Đẹp quá!');
  assert.equal(s('Mở đầu\n\n#LCH\n\nNội dung'), 'Mở đầu\n\nNội dung');
});
test('giữ hashtag trong câu và số thứ tự', () => {
  assert.equal(s('Phim #Mai đang chiếu ở rạp.'), 'Phim #Mai đang chiếu ở rạp.');
  assert.equal(s('Tôi yêu #HaNoi'), 'Tôi yêu #HaNoi');
  assert.equal(s('Xếp hạng\n#1\n#2'), 'Xếp hạng\n#1\n#2');
  assert.equal(s('Không có thẻ'), 'Không có thẻ');
});
test('dọn cả kết quả cào, bài chỉ có hashtag để nguyên', () => {
  const r = cleanScrapeResult({ success: true, items: [{ content: 'A b.\n#beatvn', mediaUrls: ['x'] }, { content: '#beatvn' }] });
  assert.deepEqual(r.items, [{ content: 'A b.', mediaUrls: ['x'] }, { content: '#beatvn' }]);
  assert.deepEqual(cleanScrapeResult({ success: false }), { success: false });
});
