package com.autopost.saas.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.extern.slf4j.Slf4j;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Cào 1 bài X (Twitter) từ link status — dùng cổng nhúng công khai cdn.syndication.twimg.com (cái X dùng cho
 * widget nhúng bài vào web): không cần đăng nhập/cookie, trả chữ, tác giả, ảnh và video mp4.
 * Chỉ dùng cho link 1 bài; quét cả tài khoản/từ khoá thì X bắt đăng nhập.
 */
@Slf4j
public final class XPostScraper {

    private static final Pattern STATUS = Pattern.compile(
            "^https?://(?:www\\.|mobile\\.)?(?:x|twitter|fixupx|fxtwitter|vxtwitter)\\.com/(?:([A-Za-z0-9_]{1,15})|i(?:/web)?)/status(?:es)?/(\\d{5,25})",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern TCO_TAIL = Pattern.compile("\\s*https://t\\.co/\\w+\\s*$");
    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final HttpClient HTTP = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10)).followRedirects(HttpClient.Redirect.NORMAL).build();

    private XPostScraper() {}

    /** ID bài nếu là link bài X/Twitter, ngược lại null. */
    public static String statusId(String url) {
        if (url == null) return null;
        Matcher m = STATUS.matcher(url.trim());
        return m.find() ? m.group(2) : null;
    }

    /** Token X tự sinh cho widget: ((id / 1e15) * π) đổi sang cơ số 36, bỏ số 0 và dấu chấm. */
    static String token(String id) {
        double v = (Double.parseDouble(id) / 1e15) * Math.PI;
        long whole = (long) v;
        StringBuilder sb = new StringBuilder(Long.toString(whole, 36));
        double frac = v - whole;
        if (frac > 0) {
            sb.append('.');
            for (int i = 0; i < 11 && frac > 0; i++) {
                frac *= 36;
                int d = (int) frac;
                sb.append(Character.forDigit(d, 36));
                frac -= d;
            }
        }
        return sb.toString().replaceAll("(0+|\\.)", "");
    }

    /** Trả về đúng dạng response của worker: {success, items:[item]} hoặc {success:false, error}. */
    public static Map<String, Object> fetch(String url) {
        String id = statusId(url);
        if (id == null) return Map.of("success", false, "error", "Không phải link bài X");
        try {
            HttpRequest req = HttpRequest.newBuilder(URI.create(
                            "https://cdn.syndication.twimg.com/tweet-result?id=" + id + "&lang=vi&token=" + token(id)))
                    .timeout(Duration.ofSeconds(20))
                    .header("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36")
                    .GET().build();
            HttpResponse<String> res = HTTP.send(req, HttpResponse.BodyHandlers.ofString());
            if (res.statusCode() == 404 || res.body() == null || res.body().isBlank()) {
                return Map.of("success", false, "error", "Bài X không tồn tại, đã xoá, hoặc tài khoản để riêng tư");
            }
            if (res.statusCode() != 200) {
                return Map.of("success", false, "error", "X trả lỗi " + res.statusCode());
            }
            Map<String, Object> item = parse(MAPPER.readTree(res.body()), url);
            if (item == null) {
                return Map.of("success", false, "error", "Bài X bị giới hạn (18+ hoặc riêng tư) — X không cho xem khi chưa đăng nhập");
            }
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("success", true);
            out.put("items", new ArrayList<>(List.of(item)));
            return out;
        } catch (Exception e) {
            log.warn("[X] Cào bài {} lỗi: {}", id, e.getMessage());
            return Map.of("success", false, "error", "Không cào được bài X: " + e.getMessage());
        }
    }

    static Map<String, Object> parse(JsonNode d, String originalUrl) {
        if (d == null || !d.hasNonNull("id_str") && !d.has("text")) return null;
        if ("TweetTombstone".equals(d.path("__typename").asText())) return null;

        String text = d.path("text").asText("");
        // đổi link rút gọn t.co thành link thật, bỏ link t.co của ảnh/video ở cuối
        for (JsonNode u : d.path("entities").path("urls")) {
            String s = u.path("url").asText(null), e = u.path("expanded_url").asText(null);
            if (s != null && e != null) text = text.replace(s, e);
        }
        text = TCO_TAIL.matcher(text).replaceAll("").trim();
        text = text.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">");

        List<String> urls = new ArrayList<>();
        List<String> kinds = new ArrayList<>();
        for (JsonNode m : d.path("mediaDetails")) {
            String type = m.path("type").asText();
            if ("video".equals(type) || "animated_gif".equals(type)) {
                String best = null;
                long bestRate = -1;
                for (JsonNode v : m.path("video_info").path("variants")) {
                    if (!v.path("content_type").asText().contains("mp4")) continue;
                    long rate = v.path("bitrate").asLong(0);
                    if (rate > bestRate) { bestRate = rate; best = v.path("url").asText(); }
                }
                if (best != null) { urls.add(best); kinds.add("video"); }
            } else if ("photo".equals(type)) {
                String p = m.path("media_url_https").asText(null);
                if (p != null) { urls.add(p + (p.contains("?") ? "" : "?name=large")); kinds.add("image"); }
            }
        }

        String screen = d.path("user").path("screen_name").asText("");
        String canonical = screen.isEmpty() ? originalUrl : "https://x.com/" + screen + "/status/" + d.path("id_str").asText(statusId(originalUrl));
        long videos = kinds.stream().filter("video"::equals).count();

        Map<String, Object> item = new LinkedHashMap<>();
        item.put("title", text.length() > 80 ? text.substring(0, 80) + "..." : text);
        item.put("originalUrl", canonical);
        item.put("content", text);
        item.put("author", screen.isEmpty() ? "" : "@" + screen);
        item.put("mediaUrls", urls);
        item.put("mediaType", videos > 0 ? "video" : (urls.isEmpty() ? "text" : "image"));
        item.put("mediaCount", urls.size());
        item.put("videoCount", videos);
        item.put("imageCount", urls.size() - videos);
        item.put("mediaKinds", kinds);
        item.put("likes", d.path("favorite_count").asLong(0));
        item.put("replies", d.path("conversation_count").asLong(0));
        return item;
    }
}
