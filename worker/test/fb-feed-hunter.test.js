const test = require('node:test');
const assert = require('node:assert');
const {
  detectPageTarget,
  isOwnedByPage,
  isOwnerlessMediaLink,
  cleanPagePostUrl,
  postKindOf,
  classifyOwner,
  isLoggedOutHtml,
} = require('../fb-feed-hunter');

const identity = { slug: 'cuongphimreview', pageId: '', numericIds: ['100064123456789'], name: 'Cuồng Phim Review' };
const target = { ...detectPageTarget('https://www.facebook.com/cuongphimreview'), numericIds: identity.numericIds };

test('link reel/watch/share KHÔNG còn mặc định là của Page', () => {
  assert.strictEqual(isOwnedByPage('https://www.facebook.com/reel/123456789', target), false);
  assert.strictEqual(isOwnedByPage('https://www.facebook.com/watch/?v=123', target), false);
  assert.strictEqual(isOwnedByPage('https://www.facebook.com/share/r/AbCd12/', target), false);
  assert.strictEqual(isOwnerlessMediaLink('https://www.facebook.com/reel/123456789'), true);
});

test('link bài có slug / ID số của Page thì là của Page', () => {
  assert.strictEqual(isOwnedByPage('https://www.facebook.com/cuongphimreview/posts/pfbid0abc', target), true);
  assert.strictEqual(isOwnedByPage('https://www.facebook.com/story.php?story_fbid=55&id=100064123456789', target), true);
  assert.strictEqual(isOwnedByPage('https://www.facebook.com/story.php?story_fbid=55&id=999', target), false);
  assert.strictEqual(isOwnedByPage('https://www.facebook.com/trangkhac/posts/pfbid0abc', target), false);
});

test('story.php / permalink.php chuẩn hoá về /<id>/posts/<fbid>', () => {
  assert.strictEqual(
    cleanPagePostUrl('https://www.facebook.com/story.php?story_fbid=123&id=456&__cft__[0]=x'),
    'https://www.facebook.com/456/posts/123',
  );
  assert.strictEqual(
    cleanPagePostUrl('https://www.facebook.com/permalink.php?story_fbid=pfbid0zz&id=456'),
    'https://www.facebook.com/456/posts/pfbid0zz',
  );
  assert.strictEqual(
    cleanPagePostUrl('https://www.facebook.com/cuongphimreview/posts/pfbid0abc?__cft__[0]=x&__tn__=R'),
    'https://www.facebook.com/cuongphimreview/posts/pfbid0abc',
  );
});

test('postKind', () => {
  assert.strictEqual(postKindOf('https://www.facebook.com/reel/1'), 'REEL');
  assert.strictEqual(postKindOf('https://www.facebook.com/share/r/x/'), 'REEL');
  assert.strictEqual(postKindOf('https://www.facebook.com/x/videos/1'), 'VIDEO');
  assert.strictEqual(postKindOf('https://www.facebook.com/x/posts/1'), 'POST');
});

test('classifyOwner: chủ khối bài', () => {
  assert.strictEqual(classifyOwner({ href: 'https://www.facebook.com/cuongphimreview?__tn__=C', name: 'Cuồng Phim Review' }, identity), 'OWNED');
  assert.strictEqual(classifyOwner({ href: 'https://www.facebook.com/profile.php?id=100064123456789', name: '' }, identity), 'OWNED');
  // Page mới: link tác giả là ID khác nhưng tên đúng Page
  assert.strictEqual(classifyOwner({ href: 'https://www.facebook.com/profile.php?id=61550000000000', name: 'Cuồng Phim Review' }, identity), 'OWNED');
  // Reel đề xuất của trang khác
  assert.strictEqual(classifyOwner({ href: 'https://www.facebook.com/phimhaymoingay', name: 'Phim Hay Mỗi Ngày' }, identity), 'FOREIGN');
  // Không có link, chỉ có nhãn "Hành động đối với bài viết này của …"
  assert.strictEqual(classifyOwner({ href: '', name: '', actionName: 'Cuồng Phim Review' }, identity), 'OWNED');
  assert.strictEqual(classifyOwner({ href: '', name: '', actionName: 'Người Khác' }, identity), 'FOREIGN');
  // Băng chuyền Reels / Đề xuất cho bạn
  assert.strictEqual(classifyOwner({ href: 'https://www.facebook.com/cuongphimreview', name: 'Cuồng Phim Review', shelf: true }, identity), 'FOREIGN');
  // Không đọc được gì → không nhận
  assert.strictEqual(classifyOwner({ href: '', name: '', actionName: '' }, identity), 'UNKNOWN');
});

test('isLoggedOutHtml: nhận ra trang Facebook của khách', () => {
  assert.strictEqual(isLoggedOutHtml('{"USER_ID":"0","NAME":""}'), true);
  assert.strictEqual(isLoggedOutHtml('{"USER_ID":"100000000000001"}'), false);
  // Trang đã đăng nhập có lẫn một chỗ ghi 0 thì vẫn là đã đăng nhập
  assert.strictEqual(isLoggedOutHtml('{"USER_ID":"0"} {"USER_ID":"100000000000001"}'), false);
  // Không đọc được thông tin → không kết luận
  assert.strictEqual(isLoggedOutHtml('<html></html>'), false);
  assert.strictEqual(isLoggedOutHtml(''), false);
});
