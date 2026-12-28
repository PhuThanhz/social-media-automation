// Đọc tên và danh sách Trang mà 1 nick Facebook quản lý.
// Tách khỏi server.js để test được mà không phải khởi động worker.

const AVATAR_PREFIX = /^(?:ảnh đại diện của|dòng thời gian của|profile (?:picture|photo) of|timeline of)\s+/i;
const AVATAR_SUFFIX = /['’]s (?:profile (?:picture|photo)|timeline)$/i;
const SYSTEM_LABEL = new RegExp(`^(?:${[
  'thông báo', 'mới', 'tin nhắn', 'bảng feed', 'bảng tin', 'trang chủ', 'reels', 'stories', 'trang', 'quản lý trang', 'trang bạn quản lý',
  'trang của bạn', 'trang này không hiển thị', 'trang đã bị vô hiệu hóa và xóa', 'xem tất cả(?: (?:các )?trang)?', 'cài đặt', 'chọn trang',
  'menu', 'quảng cáo', 'tạo quảng cáo', 'quảng bá', 'chuyển ngay', 'xem trang', 'tạo bài viết', 'chỉnh sửa trang cá nhân', 'thông tin cá nhân',
  'những người bạn có thể biết', 'tin nổi bật', 'facebook', 'tài khoản facebook',
  'home', 'notifications', 'new', 'inbox', 'messages', 'pages', 'your pages', 'pages you manage', 'manage page', 'see all(?: pages)?',
  'settings', 'promote', 'create ad', 'create post', 'boost(?: post)?', 'meta business suite', 'business suite', 'switch(?: now)?', 'view page',
  'edit profile', 'people you may know', 'ads',
].join('|')})$`, 'i');

/** Tên thật của Trang/nick, hoặc '' khi chuỗi chỉ là nhãn giao diện của Facebook. */
function cleanFacebookPageName(raw) {
  const name = String(raw || '').normalize('NFC').replace(/\s+/g, ' ').trim()
    .replace(AVATAR_PREFIX, '').replace(AVATAR_SUFFIX, '').trim();
  return !name || name.length > 180 || SYSTEM_LABEL.test(name) ? '' : name;
}

/** ID của Trang có tên rút gọn (vd. facebook.com/tentrang), đọc từ mã nguồn trang đó. Không lấy ID của nick đang xem. */
function facebookIdForVanity(html, vanity) {
  if (!html || !vanity) return null;
  const v = String(vanity).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = html.match(new RegExp(`"userVanity":"${v}","userID":"(\\d{5,})"`, 'i'));
  return match ? match[1] : null;
}

/**
 * Chạy TRONG trình duyệt (page.evaluate). Ở facebook.com/pages/?category=your_pages, mỗi Trang nick đang
 * quản lý là 1 hàng có nút "Tạo bài viết". Trang đã vô hiệu hoá chỉ có nút "Kích hoạt", Trang gợi ý/đang
 * theo dõi không có nút nào, nên bám theo nút này là chỉ lấy đúng Trang đang quản lý.
 */
function readManagedPageRows() {
  const isCreatePost = (el) => /^(?:tạo bài viết|create post)$/i.test((el.innerText || '').normalize('NFC').trim());
  const root = document.querySelector('[role="main"]') || document.body;
  // Nút lồng nhau (link chứa nút) chỉ tính 1 lần: giữ phần tử ngoài cùng
  const matches = Array.from(root.querySelectorAll('a, [role="button"], [role="link"]')).filter(isCreatePost);
  const buttons = matches.filter((el) => !matches.some((other) => other !== el && other.contains(el)));
  return buttons.map((button) => {
    let row = button;
    while (row !== root && row.parentElement && row.parentElement !== root
      && !buttons.some((other) => other !== button && row.parentElement.contains(other))
      && !/^(?:trang bạn quản lý|pages you manage)/i.test((row.parentElement.innerText || '').normalize('NFC').trim())) {
      row = row.parentElement;
    }
    const link = Array.from(row.querySelectorAll('a[href]')).find((a) => (a.innerText || '').trim()
      && !isCreatePost(a) && !/\/(?:ad_center|ads|latest|messages|notifications)\b|business\.facebook\.com/i.test(a.href));
    const image = row.querySelector('image, img');
    return link ? {
      name: link.innerText,
      url: link.href,
      avatarUrl: image ? (image.getAttribute('xlink:href') || image.currentSrc || image.src || null) : null,
    } : null;
  }).filter(Boolean);
}

module.exports = { cleanFacebookPageName, facebookIdForVanity, readManagedPageRows };
