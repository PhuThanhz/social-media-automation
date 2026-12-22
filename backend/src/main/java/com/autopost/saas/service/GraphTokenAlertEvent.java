package com.autopost.saas.service;

/**
 * Token Graph API của 1 page có vấn đề (hỏng / sắp hết hạn / thiếu quyền) — bot Telegram nghe để báo người dùng.
 * kind: EXPIRED | EXPIRING_SOON | PERMISSION
 */
public record GraphTokenAlertEvent(Long accountId, String pageName, String graphPageId, String kind, String detail) {
}
