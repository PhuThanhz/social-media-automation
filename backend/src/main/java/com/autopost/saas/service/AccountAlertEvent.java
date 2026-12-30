package com.autopost.saas.service;

/**
 * Lỗi đăng bài cần NGƯỜI DÙNG xử lý (Facebook bắt xác nhận danh tính, cookie hết hạn, nick bị checkpoint,
 * Trang chưa vào nhóm, nick bị giới hạn tần suất) — bot Telegram nghe để báo.
 * kind: IDENTITY_VERIFY | COOKIE_EXPIRED | CHECKPOINT | NOT_IN_GROUP | FB_RATE_LIMIT | SCAN_NICK_LOW (sắp / đã hết nick cào bài)
 * dedupeKey: cùng key + kind chỉ báo 1 lần trong một khoảng (theo Trang hoặc theo nick tuỳ loại lỗi).
 */
public record AccountAlertEvent(Long accountId, String pageName, String kind, String detail, Long postId, String dedupeKey) {
}
