'use strict';

/**
 * Danh tính Facebook đang dùng trên trang đã mở, đọc từ dữ liệu Facebook nhúng sẵn (CurrentUserInitialData).
 * USER_ID là ID của Trang/nick đang thao tác, NAME là tên hiện tại của nó. Không đọc được → null.
 */
function actorFromHtml(html) {
  const text = String(html || '');
  for (let at = text.indexOf('CurrentUserInitialData'); at >= 0; at = text.indexOf('CurrentUserInitialData', at + 1)) {
    const chunk = text.slice(at, at + 3000);
    const id = chunk.match(/"USER_ID":"(\d+)"/);
    const name = chunk.match(/"NAME":("(?:[^"\\]|\\.)*")/);
    if (!id || !name || id[1] === '0') continue;
    try { return { id: id[1], name: JSON.parse(name[1]).trim() }; } catch (_) { /* đoạn khác */ }
  }
  return null;
}

const norm = (value) => String(value || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

/** Trang đã đổi tên trên Facebook: cùng ID nhưng tên khác tên lưu trong app → tên mới. Không chắc chắn → null. */
function renamedPageName({ actor, targetPageId, configuredName }) {
  if (!actor || !actor.name || !targetPageId || String(actor.id) !== String(targetPageId)) return null;
  return norm(actor.name) === norm(configuredName) ? null : actor.name;
}

/** Hộp "Tạo bài viết" có hiện đúng một trong các tên này không — so NGUYÊN DÒNG để "Trang A" không khớp "Trang A Hai". */
function modalShowsName(modalText, names) {
  const lines = String(modalText || '').split('\n').slice(0, 8).map(norm);
  return (names || []).find((name) => norm(name) && lines.includes(norm(name))) || null;
}

module.exports = { actorFromHtml, renamedPageName, modalShowsName };
