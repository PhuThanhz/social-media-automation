package com.autopost.saas.service;

import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;

class PostQueueServiceGroupIdentitySafetyTest {

    @Test
    void groupWorkerRequestDisablesPersonalFallback() {
        Map<String, Object> request = new HashMap<>();

        PostQueueService.applyGroupIdentitySafety(request);

        assertEquals(Boolean.FALSE, request.get("allowPersonalFallback"));
    }

    @Test
    void friendlyErrorKeepsPageNameForGroupIdentityFailure() {
        String raw = "Lỗi Playwright Worker: 500 Internal Server Error: "
                + "{\\\"error\\\":\\\"Trang \\\"Đại Sảnh Pickleball\\\" chưa gia nhập Nhóm "
                + "hoặc không có quyền đăng bài trong Nhóm này.\\\"}";

        assertEquals(
                "Lỗi danh tính Page \"Đại Sảnh Pickleball\": chưa tham gia hoặc chưa được duyệt trong Nhóm này.",
                PostQueueService.formatFriendlyErrorMessage(raw));
    }

    @Test
    void friendlyErrorLabelsGenericMembershipAndIdentityVerificationFailures() {
        assertEquals(
                "Lỗi danh tính: Page hoặc nick cá nhân chưa tham gia hoặc chưa được duyệt trong Nhóm này.",
                PostQueueService.formatFriendlyErrorMessage(
                        "Không tìm thấy ô đăng bài trong Nhóm — danh tính chưa được duyệt thành viên."));
        assertEquals(
                "Lỗi danh tính Facebook: cần xác nhận danh tính trước khi có thể đăng dưới tên Page này.",
                PostQueueService.formatFriendlyErrorMessage(
                        "Bạn cần xác nhận danh tính của mình rồi mới có thể đăng dưới tên Trang này."));
    }
}
