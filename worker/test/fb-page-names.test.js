const test = require('node:test');
const assert = require('node:assert');
const { chromium } = require('playwright');
const { cleanFacebookPageName, facebookIdForVanity, readManagedPageRows } = require('../fb-page-names');

test('bỏ tiền tố ảnh đại diện và nhãn giao diện', () => {
  assert.strictEqual(cleanFacebookPageName('Ảnh đại diện của Trang Thử'), 'Trang Thử');
  assert.strictEqual(cleanFacebookPageName('Dòng thời gian của Nick Bình'), 'Nick Bình');
  assert.strictEqual(cleanFacebookPageName("Tiệm Mèo's profile picture"), 'Tiệm Mèo');
  for (const label of ['Quản lý trang', 'Những người bạn có thể biết', 'Thông báo', 'Chỉnh sửa trang cá nhân', '', null]) {
    assert.strictEqual(cleanFacebookPageName(label), '');
  }
  for (const name of ['Trang Trí Nhà Đẹp', 'Mới Mẻ', 'Nhà Của Mèo']) assert.strictEqual(cleanFacebookPageName(name), name);
});

test('ID của Trang có tên rút gọn, không lấy nhầm nick đang xem', () => {
  const html = '"profile_id":"111111","props":{"viewerID":"111111","userVanity":"Trang.Thu","userID":"222222"}';
  assert.strictEqual(facebookIdForVanity(html, 'trang.thu'), '222222');
  assert.strictEqual(facebookIdForVanity(html, 'khac'), null);
});

test('chỉ lấy Trang có nút Tạo bài viết, bỏ Trang vô hiệu hoá và link gợi ý', async (t) => {
  const row = (id, name) => `<div><a href="https://www.facebook.com/${id}" aria-label="Ảnh đại diện của ${name}"><img src="x"></a>
    <a href="https://www.facebook.com/${id}">${name}</a><a href="https://www.facebook.com/notifications">8 thông báo</a>
    <div role="button">Tạo bài viết</div><a href="https://www.facebook.com/ad_center/x">Quảng cáo</a></div>`;
  const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' })).catch(() => null);
  if (!browser) { t.skip('Máy này không có trình duyệt'); return; }
  try {
    const page = await browser.newPage();
    const read = async (rows) => {
      await page.setContent(`<div role="navigation"><a href="https://www.facebook.com/profile.php?id=9">Gợi ý</a></div>
        <div role="main"><div><span>Trang bạn quản lý</span><div>${rows}</div></div>
        <div><h2>Trang đã bị vô hiệu hóa và xóa</h2><div>Trang Đã Khoá <div role="button">Kích hoạt</div></div></div></div>`);
      return (await page.evaluate(readManagedPageRows)).map((r) => [r.name, r.url]);
    };
    const one = ['Trang Thử', 'https://www.facebook.com/profile.php?id=1'];
    assert.deepStrictEqual(await read(row('profile.php?id=1', 'Trang Thử') + row('tiemmeo05', 'Tiệm Mèo')),
      [one, ['Tiệm Mèo', 'https://www.facebook.com/tiemmeo05']]);
    assert.deepStrictEqual(await read(row('profile.php?id=1', 'Trang Thử')), [one]);
  } finally { await browser.close(); }
});
