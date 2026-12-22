package com.autopost.saas.service;

import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class TelegramInboxServiceTest {

    @Test
    void normalizeDropsTrackingAndDuplicates() {
        List<String> out = TelegramInboxService.normalizeAll(List.of(
                "https://www.facebook.com/reel/123456?mibextid=abc&rdid=x",
                "https://www.facebook.com/reel/123456",
                "https://www.facebook.com/watch/?v=999&fbclid=zz",
                "https://www.tiktok.com/@meo/video/77?is_from_webapp=1&sender_device=pc",
                "https://vnexpress.net/bai-viet-1.html?utm_source=fb#comments",
                "khong-phai-link",
                "https://www.threads.net/@meo/post/ABC)."));
        assertThat(out).containsExactly(
                "https://www.facebook.com/reel/123456",
                "https://www.facebook.com/watch/?v=999",
                "https://www.tiktok.com/@meo/video/77",
                "https://vnexpress.net/bai-viet-1.html",
                "https://www.threads.net/@meo/post/ABC");
    }

    @Test
    void normalizeKeepsMeaningfulQuery() {
        assertThat(TelegramInboxService.normalize("https://m.facebook.com/story.php?story_fbid=1&id=2&__cft__[0]=AZ"))
                .isEqualTo("https://m.facebook.com/story.php?story_fbid=1&id=2");
        assertThat(TelegramInboxService.normalize("https://example.com/")).isEqualTo("https://example.com/");
    }

    @Test
    void kindByHost() {
        assertThat(TelegramInboxService.kindOf("https://fb.watch/abc")).isEqualTo("FACEBOOK");
        assertThat(TelegramInboxService.kindOf("https://m.facebook.com/x")).isEqualTo("FACEBOOK");
        assertThat(TelegramInboxService.kindOf("https://vt.tiktok.com/x")).isEqualTo("TIKTOK");
        assertThat(TelegramInboxService.kindOf("https://www.threads.com/@a/post/b")).isEqualTo("THREADS");
        assertThat(TelegramInboxService.kindOf("https://youtu.be/x")).isEqualTo("YOUTUBE");
        assertThat(TelegramInboxService.kindOf("https://x.com/a/status/1")).isEqualTo("X");
        assertThat(TelegramInboxService.kindOf("https://kenh14.vn/a.chn")).isEqualTo("WEB");
    }

    @Test
    void mergeSplitsVideoAndImages() {
        Map<String, Object> p = new HashMap<>();
        Map<String, Object> it = new HashMap<>();
        it.put("title", "Mèo con...");
        it.put("content", "Mèo con đáng yêu quá");
        it.put("mediaUrls", List.of("https://video.xx.fbcdn.net/v/t42.1790-2/a.mp4?oe=1", "https://scontent.xx.fbcdn.net/v/t39.30808-6/b.jpg?oe=1"));
        it.put("mediaType", "video");
        it.put("author", "Đảo Mèo");
        TelegramInboxService.mergeScraped(p, it, "FACEBOOK");
        assertThat(p.get("caption")).isEqualTo("Mèo con đáng yêu quá");
        assertThat(p).doesNotContainKey("title");
        assertThat(p.get("mediaType")).isEqualTo("VIDEO");
        assertThat(p.get("videoUrl")).asString().contains(".mp4");
        assertThat((List<?>) p.get("images")).hasSize(1);
        assertThat(p.get("previewCover")).asString().contains("b.jpg");
        assertThat(p.get("author")).isEqualTo("Đảo Mèo");
    }

    @Test
    void mergeArticleKeepsTitle() {
        Map<String, Object> p = new HashMap<>();
        TelegramInboxService.mergeScraped(p, Map.of("title", "Tiêu đề", "content", "Nội dung", "mediaUrls", List.of("https://a.vn/1.jpg")), "WEB");
        assertThat(p.get("title")).isEqualTo("Tiêu đề");
        assertThat(p.get("mediaType")).isEqualTo("ARTICLE");
    }
}
