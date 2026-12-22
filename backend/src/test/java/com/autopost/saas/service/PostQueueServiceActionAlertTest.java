package com.autopost.saas.service;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class PostQueueServiceActionAlertTest {

    @Test
    void classifiesErrorsThatNeedTheUser() {
        assertThat(PostQueueService.classifyActionNeeded(
                "[368] Bạn cần xác nhận danh tính của mình rồi mới có thể đăng dưới tên Trang này.")).isEqualTo("IDENTITY_VERIFY");
        assertThat(PostQueueService.classifyActionNeeded(
                "Cookie Facebook của kết nối Cookie #98 đã hết hạn hoặc không hợp lệ.")).isEqualTo("COOKIE_EXPIRED");
        assertThat(PostQueueService.classifyActionNeeded(
                "Không tìm thấy ô đăng bài trong Nhóm — Danh tính cá nhân hoặc Fanpage chưa gia nhập hoặc chưa được duyệt thành viên trong Nhóm này."))
                .isEqualTo("NOT_IN_GROUP");
        assertThat(PostQueueService.classifyActionNeeded("Trang \"A\" chưa gia nhập Nhóm hoặc không có quyền đăng")).isEqualTo("NOT_IN_GROUP");
        assertThat(PostQueueService.classifyActionNeeded("FB_RATE_LIMITED: composer skeleton")).isEqualTo("FB_RATE_LIMIT");
        assertThat(PostQueueService.classifyActionNeeded("redirect to /checkpoint/ page")).isEqualTo("CHECKPOINT");
    }

    @Test
    void ignoresTechnicalErrors() {
        assertThat(PostQueueService.classifyActionNeeded("Không thể mở Modal tạo bài viết trên giao diện Facebook sau 4 lần thử!")).isNull();
        assertThat(PostQueueService.classifyActionNeeded("Missing or invalid image file")).isNull();
        assertThat(PostQueueService.classifyActionNeeded(null)).isNull();
    }
}
