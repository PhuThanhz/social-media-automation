package com.autopost.saas.service.telegram;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Lấy ảnh/video của 1 bài Threads bằng 1 lần tải trang (~1–2 giây) thay vì mở trình duyệt (~18 giây).
 * Đọc JSON nhúng trong trang và chỉ lấy đúng bài có mã trùng link, nên không lẫn ảnh của bình luận / bài gợi ý.
 */
@Component
@Slf4j
public class ThreadsMediaFetcher {

    public record Media(boolean video, String url, int width, int height) {
    }

    /** gone = bài đã xoá / riêng tư / link sai. media rỗng mà không gone = bài chỉ có chữ. */
    public record Result(List<Media> media, String caption, boolean gone) {
    }

    private static final Pattern CODE = Pattern.compile("/(?:post|t)/([A-Za-z0-9_-]+)");
    private static final Pattern JSON_SCRIPT = Pattern.compile("<script type=\"application/json\"[^>]*>(.*?)</script>", Pattern.DOTALL);
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private final HttpClient http = HttpClient.newBuilder()
            .followRedirects(HttpClient.Redirect.NORMAL)
            .connectTimeout(Duration.ofSeconds(10)).build();

    /** Empty = không đọc được (mạng lỗi, Threads đổi cấu trúc…) → nơi gọi dùng bộ cào dự phòng. */
    public Optional<Result> fetch(String url) {
        if (!TelegramText.isThreadsUrl(url)) return Optional.empty();
        try {
            HttpResponse<byte[]> res = http.send(HttpRequest.newBuilder(URI.create(url))
                    .timeout(Duration.ofSeconds(25))
                    .header("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36")
                    .header("Accept", "text/html")
                    .header("Accept-Language", "vi,en;q=0.8")
                    .header("Sec-Fetch-Mode", "navigate")
                    .header("Sec-Fetch-Dest", "document")
                    .GET().build(), HttpResponse.BodyHandlers.ofByteArray());
            if (res.statusCode() != 200) return Optional.empty();
            String finalUrl = res.uri().toString();
            if (finalUrl.contains("error=invalid_post")) return Optional.of(new Result(List.of(), "", true));
            Matcher m = CODE.matcher(res.uri().getPath());
            if (!m.find()) return Optional.empty();
            return parse(new String(res.body(), StandardCharsets.UTF_8), m.group(1));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return Optional.empty();
        } catch (Exception e) {
            log.info("[ThreadsMedia] {} → {}", TelegramText.shorten(url, 80), e.getMessage());
            return Optional.empty();
        }
    }

    /** Empty = không thấy bài trong trang; media rỗng = có bài nhưng không có ảnh/video. */
    static Optional<Result> parse(String html, String code) {
        // Trang có thể chứa cùng bài nhiều lần, bản thiếu caption hoặc thiếu ảnh → ghép phần đầy đủ nhất
        boolean found = false;
        List<Media> media = List.of();
        String caption = "";
        Matcher m = JSON_SCRIPT.matcher(html);
        while (m.find()) {
            String json = m.group(1);
            if (!json.contains("\"" + code + "\"")) continue;
            JsonNode root;
            try {
                root = MAPPER.readTree(json);
            } catch (Exception e) {
                continue;
            }
            List<JsonNode> posts = new ArrayList<>();
            collect(root, code, posts);
            for (JsonNode post : posts) {
                found = true;
                if (caption.isEmpty()) caption = post.path("caption").path("text").asText("").strip();
                if (media.isEmpty()) media = mediaOf(post);
                if (media.isEmpty()) media = attachedMedia(post);
            }
        }
        return found ? Optional.of(new Result(media, caption, false)) : Optional.empty();
    }

    private static void collect(JsonNode n, String code, List<JsonNode> out) {
        if (n.isObject() && code.equals(n.path("code").asText(null))
                && (n.has("image_versions2") || n.has("carousel_media") || n.has("text_post_app_info"))) {
            out.add(n);
        }
        for (JsonNode child : n) collect(child, code, out);
    }

    private static List<Media> mediaOf(JsonNode post) {
        List<Media> out = new ArrayList<>();
        JsonNode carousel = post.path("carousel_media");
        if (carousel.isArray() && !carousel.isEmpty()) {
            for (JsonNode item : carousel) add(item, out);
        } else {
            add(post, out);
        }
        return out;
    }

    /** Bài chỉ có chữ nhưng đính kèm / trích dẫn / đăng lại một bài có ảnh, video. */
    private static List<Media> attachedMedia(JsonNode post) {
        JsonNode info = post.path("text_post_app_info");
        for (JsonNode n : List.of(info.path("linked_inline_media"), info.path("share_info").path("quoted_post"),
                info.path("share_info").path("reposted_post"))) {
            if (!n.isObject()) continue;
            List<Media> media = mediaOf(n);
            if (!media.isEmpty()) return media;
        }
        return List.of();
    }

    private static void add(JsonNode item, List<Media> out) {
        int w = item.path("original_width").asInt(0);
        int h = item.path("original_height").asInt(0);
        // Threads xếp bản nét nhất lên đầu (type 101 → 102 → 103)
        JsonNode video = null;
        for (JsonNode v : item.path("video_versions")) {
            if (v.path("url").asText("").isBlank()) continue;
            if (video == null || v.path("type").asInt(999) < video.path("type").asInt(999)) video = v;
        }
        if (video != null) {
            out.add(new Media(true, video.path("url").asText(), w, h));
            return;
        }
        JsonNode image = null;
        for (JsonNode c : item.path("image_versions2").path("candidates")) {
            if (c.path("url").asText("").isBlank()) continue;
            if (image == null || c.path("width").asInt(0) > image.path("width").asInt(0)) image = c;
        }
        if (image != null) out.add(new Media(false, image.path("url").asText(), w, h));
    }
}
