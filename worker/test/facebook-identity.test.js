'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { actorFromHtml, renamedPageName, modalShowsName } = require('../facebook-identity');

const html = (id, name) => `x["CurrentUserInitialData",[],{"ACCOUNT_ID":"1","USER_ID":"${id}","NAME":${JSON.stringify(name).replace(/[^\x00-\x7f]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))},"SHORT_NAME":"a"},270]`;

test('Trang đổi tên: cùng ID, tên mới → dùng tên mới', () => {
  const actor = actorFromHtml(html('615', 'Trang Mới'));
  assert.deepEqual(actor, { id: '615', name: 'Trang Mới' });
  assert.equal(renamedPageName({ actor, targetPageId: '615', configuredName: 'Trang Cũ' }), 'Trang Mới');
});

test('ID khác (Facebook vẫn đang để nick cá nhân) → không coi là đổi tên', () => {
  const actor = actorFromHtml(html('1000', 'Nick Cá Nhân'));
  assert.equal(renamedPageName({ actor, targetPageId: '615', configuredName: 'Trang Cũ' }), null);
});

test('trùng tên, khách chưa đăng nhập, không có dữ liệu → null', () => {
  assert.equal(renamedPageName({ actor: { id: '615', name: 'Trang  A' }, targetPageId: '615', configuredName: 'trang a' }), null);
  assert.equal(actorFromHtml(html('0', '')), null);
  assert.equal(actorFromHtml('<html></html>'), null);
  assert.equal(renamedPageName({ actor: null, targetPageId: '615', configuredName: 'A' }), null);
});

test('so nguyên dòng tên trong hộp Tạo bài viết', () => {
  const modal = 'Tạo bài viết\nTrang Mới\nNhóm công khai';
  assert.equal(modalShowsName(modal, ['Trang Mới']), 'Trang Mới');
  assert.equal(modalShowsName('Tạo bài viết\nTên Ngắn Hai\nNhóm công khai', ['Tên Ngắn']), null);
  assert.equal(modalShowsName(modal, []), null);
  assert.equal(modalShowsName(modal, undefined), null);
});
