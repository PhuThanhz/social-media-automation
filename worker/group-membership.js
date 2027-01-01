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
 * Kết luận từ vị trí (Y) các nút đang hiện; null = không thấy. Nút của chính nhóm này nằm TRÊN ô viết bài và trên cùng;
 * nút thấp hơn thuộc các nhóm gợi ý. Nhóm công khai hiện ô viết bài cho cả người CHƯA vào, nên riêng ô viết bài
 * không đủ để kết luận. Không có nút của nhóm này → null, KHÔNG suy ra là đã vào hay bị kick.
 */
function membershipFrom({ composerY = null, requestedY = null, joinY = null, joinedY = null }) {
  const own = [['JOINED', joinedY], ['PENDING_APPROVAL', requestedY], ['NOT_JOINED', joinY]]
    .filter(([, y]) => y !== null && (composerY === null || y < composerY))
    .sort((a, b) => a[1] - b[1]);
  return own.length ? own[0][0] : null;
}

/**
 * Đọc lại nhiều lần vì trang nhóm có khi tải chậm. read() trả về dữ liệu cho membershipFrom.
 * Chỉ thấy ô viết bài thì chờ nút của nhóm hiện ra; hết lượt vẫn không có nút nào mới coi là đã vào.
 */
async function waitForMembership(read, { attempts = 8, delayMs = 1000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let composer = false;
  for (let i = 0; i < attempts; i++) {
    const seen = await read();
    composer = (seen.composerY ?? null) !== null;
    const status = membershipFrom(seen);
    if (status) return { status, canPost: status === 'JOINED' && composer };
    if (i + 1 < attempts) await sleep(delayMs);
  }
  return composer ? { status: 'JOINED', canPost: true } : { status: 'UNKNOWN', canPost: false };
}

module.exports = { JOINED_BUTTON, JOIN_BUTTON, REQUESTED_BUTTON, membershipFrom, waitForMembership };
