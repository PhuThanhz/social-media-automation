'use strict';

/** Nút trên trang Nhóm cho biết tư cách thành viên. Xin vào nhóm và Quét sức khỏe phải dùng CHUNG để không mâu thuẫn. */
const JOINED_BUTTON =
  'div[role="button"][aria-label="Đã tham gia"], div[role="button"][aria-label="Joined"], ' +
  'div[role="button"]:has-text("Đã tham gia"), div[role="button"]:has-text("Joined")';
const JOIN_BUTTON =
  'div[role="button"][aria-label="Tham gia nhóm"], div[role="button"][aria-label="Join group"], ' +
  'div[role="button"]:has-text("Tham gia nhóm"), div[role="button"]:has-text("Join group"), ' +
  'div[role="button"][aria-label*="Tham gia nhóm"], div[role="button"][aria-label*="Join group"]';
const REQUESTED_BUTTON =
  'div[role="button"]:has-text("Đã gửi yêu cầu"), div[role="button"]:has-text("Requested"), ' +
  'div[role="button"]:has-text("Hủy yêu cầu"), div[role="button"]:has-text("Cancel request"), ' +
  'div[role="button"]:has-text("Đang chờ")';

/**
 * Kết luận từ những gì đang hiện trên trang. joinY/joinedY: vị trí nút (null = không thấy); nút của chính nhóm này
 * nằm trên cùng, nút thấp hơn thuộc các nhóm gợi ý. Không thấy dấu hiệu nào → null, KHÔNG suy ra là bị kick.
 */
function membershipFrom({ composer, requested, joinY = null, joinedY = null }) {
  if (composer) return 'JOINED';
  if (joinedY !== null && (joinY === null || joinedY <= joinY)) return 'JOINED';
  if (requested) return 'PENDING_APPROVAL';
  if (joinY !== null) return 'NOT_JOINED';
  return null;
}

/** Đọc lại nhiều lần vì trang nhóm có khi tải chậm. read() trả về dữ liệu cho membershipFrom. */
async function waitForMembership(read, { attempts = 8, delayMs = 1000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  for (let i = 0; i < attempts; i++) {
    const seen = await read();
    const status = membershipFrom(seen);
    if (status) return { status, canPost: Boolean(seen.composer) };
    if (i + 1 < attempts) await sleep(delayMs);
  }
  return { status: 'UNKNOWN', canPost: false };
}

module.exports = { JOINED_BUTTON, JOIN_BUTTON, REQUESTED_BUTTON, membershipFrom, waitForMembership };
