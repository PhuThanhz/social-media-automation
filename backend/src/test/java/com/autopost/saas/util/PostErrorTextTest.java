package com.autopost.saas.util;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class PostErrorTextTest {

    private static String worker(String error) {
        return "Lỗi Playwright Worker: 500 Internal Server Error on POST request for \"http://localhost:3003/api/post-facebook-group\": \"{\"success\":false,\"error\":\""
                + error + "\"}\"";
    }

    @Test
    void deadMediaSaysWhyAndIsNotMistakenForCookie() {
        String text = PostErrorText.explain(worker("Chỉ tải được 0/4 media. Đã dừng đăng Group để tránh bài bị thiếu ảnh/video."));
        assertThat(text).contains("0/4", "bài gốc có thể đã bị xoá", "Cách xử lý");
        assertThat(text.toLowerCase()).doesNotContain("cookie", "hết hạn", "localhost", "trong nhóm");
    }

    @Test
    void composerProblemsAreReadable() {
        assertThat(PostErrorText.explain(worker("Không mở được Modal đăng bài trong Group sau 3 lần thử (xem debug_group_no_dialog_attempt_*.png/.html/.txt).")))
                .startsWith("Không mở được khung soạn bài").doesNotContain("debug_", "localhost");
        assertThat(PostErrorText.explain(worker("FB_MODAL_STUCK: Modal Tạo bài viết không đóng sau khi bấm Đăng.")))
                .contains("CHƯA lên").doesNotContain("FB_MODAL_STUCK", "localhost");
    }

    @Test
    void workerOffAndNetworkDown() {
        assertThat(PostErrorText.explain("Lỗi Playwright Worker: I/O error on POST request for \"http://localhost:3003/x\": Connection refused")).contains("đang tắt");
        assertThat(PostErrorText.explain("I/O error on POST request for \"https://graph.facebook.com/v24.0/1/photos\": graph.facebook.com")).contains("mất mạng");
    }

    @Test
    void unknownWorkerErrorKeepsOnlyItsMessage() {
        assertThat(PostErrorText.explain(worker("Trang \\\"A\\\" gặp chuyện lạ"))).isEqualTo("Trang \"A\" gặp chuyện lạ");
    }
}
