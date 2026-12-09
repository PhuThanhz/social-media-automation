package com.autopost.saas.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Săn theo từ khoá ở các nền tảng không cần trình duyệt/nick: Báo (Bing News), YouTube (tuần này), Reddit.
 * Facebook/Threads/TikTok vẫn do worker (Playwright) đảm nhận. Mỗi nền tảng lỗi riêng, không kéo sập cả lượt.
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class KeywordWebHuntService {

    private static final String UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    private static final Pattern YT_DATA = Pattern.compile("var ytInitialData = (\\{.*?\\});</script>", Pattern.DOTALL);
    private static final Pattern COUNT = Pattern.compile("([\\d.,]+)\\s*(N|K|Tr|M|T|B)?", Pattern.CASE_INSENSITIVE);

    private final RssFeedService rssFeedService;
    private final RedditService redditService;
    private final ObjectMapper objectMapper;
    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .followRedirects(HttpClient.Redirect.NORMAL)
            .build();

    public record Result(List<Map<String, Object>> items, Map<String, String> errors) {}

    public Result hunt(String keyword, Collection<String> platforms, int limit) {
        String kw = keyword == null ? "" : keyword.trim();
        int lim = Math.max(1, Math.min(limit, 50));
        Map<String, CompletableFuture<List<Map<String, Object>>>> tasks = new LinkedHashMap<>();
        if (platforms.contains("NEWS")) tasks.put("NEWS", CompletableFuture.supplyAsync(() -> wrap(() -> news(kw, lim))));
        if (platforms.contains("YOUTUBE")) tasks.put("YOUTUBE", CompletableFuture.supplyAsync(() -> wrap(() -> youtube(kw, lim))));
        if (platforms.contains("REDDIT")) tasks.put("REDDIT", CompletableFuture.supplyAsync(() -> wrap(() -> reddit(kw, lim))));

        List<Map<String, Object>> items = new ArrayList<>();
        Map<String, String> errors = new LinkedHashMap<>();
        tasks.forEach((platform, f) -> {
            try {
                items.addAll(f.get(40, TimeUnit.SECONDS));
            } catch (Exception e) {
                Throwable c = e.getCause() != null ? e.getCause() : e;
                String msg = c.getMessage() == null ? c.getClass().getSimpleName() : c.getMessage();
                errors.put(platform, msg);
                log.info("[KeywordHunt] {} \"{}\" lỗi: {}", platform, kw, msg);
            }
        });
        return new Result(items, errors);
    }

    private interface Task { List<Map<String, Object>> run() throws Exception; }

    private static List<Map<String, Object>> wrap(Task t) {
        try {
            return t.run();
        } catch (RuntimeException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalStateException(e.getMessage(), e);
        }
    }

    // ── Báo: tin mọi báo theo từ khoá (Bing News RSS, tiếng Việt) ──
    private List<Map<String, Object>> news(String kw, int lim) throws Exception {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> it : rssFeedService.fetch(RssFeedService.newsSearchUrl(kw), lim)) {
            Map<String, Object> m = base("NEWS", str(it.get("url")));
            m.put("caption", str(it.get("caption")));
            m.put("title", str(it.get("title")));
            m.put("author", str(it.get("author")));
            m.put("sourceGroup", str(it.get("author")));
            Object cover = it.get("previewCover");
            m.put("mediaUrls", it.get("images") instanceof List<?> l ? l : cover == null ? List.of() : List.of(cover));
            if (cover != null) m.put("previewCover", cover);
            m.put("mediaType", cover != null ? "IMAGE" : "TEXT");
            if (it.get("postedAt") != null) m.put("postedAt", it.get("postedAt").toString());
            out.add(m);
        }
        return out;
    }

    // ── YouTube: video tải lên trong tuần, đọc từ trang kết quả tìm kiếm (không cần API key) ──
    private List<Map<String, Object>> youtube(String kw, int lim) throws Exception {
        String url = "https://www.youtube.com/results?hl=vi&gl=VN&sp=EgQIAxAB&search_query=" + URLEncoder.encode(kw, StandardCharsets.UTF_8);
        HttpResponse<String> res = http.send(HttpRequest.newBuilder(URI.create(url))
                .timeout(Duration.ofSeconds(20))
                .header("User-Agent", UA)
                .header("Accept-Language", "vi-VN,vi;q=0.9")
                .header("Cookie", "CONSENT=YES+1; SOCS=CAI")
                .GET().build(), HttpResponse.BodyHandlers.ofString());
        if (res.statusCode() >= 400) throw new IllegalStateException("YouTube trả lỗi HTTP " + res.statusCode());
        Matcher m = YT_DATA.matcher(res.body());
        if (!m.find()) throw new IllegalStateException("Không đọc được kết quả YouTube");
        JsonNode root = objectMapper.readTree(m.group(1));
        List<Map<String, Object>> out = new ArrayList<>();
        collectYoutube(root, out, lim);
        return out;
    }

    private void collectYoutube(JsonNode node, List<Map<String, Object>> out, int lim) {
        if (out.size() >= lim || node == null) return;
        if (node.isObject()) {
            JsonNode vr = node.get("videoRenderer");
            JsonNode lv = node.get("lockupViewModel");
            if (vr != null) {
                addYoutube(out, vr.path("videoId").asText(""), vr.path("title").path("runs").path(0).path("text").asText(""),
                        vr.path("ownerText").path("runs").path(0).path("text").asText(""),
                        vr.path("viewCountText").path("simpleText").asText(""),
                        vr.path("publishedTimeText").path("simpleText").asText(""));
                return;
            }
            if (lv != null && "LOCKUP_CONTENT_TYPE_VIDEO".equals(lv.path("contentType").asText())) {
                JsonNode meta = lv.path("metadata").path("lockupMetadataViewModel");
                String views = "", when = "", channel = "";
                for (JsonNode row : meta.path("metadata").path("contentMetadataViewModel").path("metadataRows")) {
                    for (JsonNode part : row.path("metadataParts")) {
                        String t = part.path("text").path("content").asText("");
                        if (t.isBlank()) continue;
                        String lc = t.toLowerCase(Locale.ROOT).trim();
                        // "3 ngày trước" / "3d ago" / "22h ago"
                        if (when.isEmpty() && lc.matches(".*(trước|ago)$")) when = t;
                        // "16 N lượt xem" / "16K" / "9.3K views" / "2.1K watching"
                        else if (views.isEmpty() && lc.matches("^[\\d.,]+\\s*(n|k|tr|m|t|b)?\\b.*") && lc.length() < 40) views = t;
                        else if (channel.isEmpty() && t.length() < 60) channel = t;
                    }
                }
                addYoutube(out, lv.path("contentId").asText(""), meta.path("title").path("content").asText(""), channel, views, when);
                return;
            }
            node.fields().forEachRemaining(e -> collectYoutube(e.getValue(), out, lim));
        } else if (node.isArray()) {
            for (JsonNode n : node) collectYoutube(n, out, lim);
        }
    }

    private void addYoutube(List<Map<String, Object>> out, String id, String title, String channel, String views, String when) {
        if (id.isBlank() || title.isBlank()) return;
        long v = parseCount(views);
        Map<String, Object> m = base("YOUTUBE", "https://www.youtube.com/watch?v=" + id);
        String thumb = "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg";
        m.put("caption", title);
        m.put("title", title);
        m.put("author", channel.isBlank() ? "YouTube" : channel);
        m.put("sourceGroup", channel.isBlank() ? "YouTube" : channel);
        m.put("mediaUrls", List.of(thumb));
        m.put("previewCover", thumb);
        m.put("videoUrl", "https://www.youtube.com/watch?v=" + id);
        m.put("hasVideo", true);
        m.put("mediaType", "VIDEO");
        m.put("views", v);
        m.put("reactions", 0);
        m.put("viralScore", (int) Math.min(Integer.MAX_VALUE, v / 20));
        m.put("isViral", v >= 50_000);
        if (!when.isBlank()) m.put("postedTimeLabel", when);
        out.add(m);
    }

    // ── Reddit: bài nổi trong tuần theo từ khoá ──
    private List<Map<String, Object>> reddit(String kw, int lim) throws Exception {
        String url = "https://www.reddit.com/search/?q=" + URLEncoder.encode(kw, StandardCharsets.UTF_8) + "&sort=top&t=week";
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> it : redditService.fetchPosts(url, lim)) {
            Map<String, Object> m = new LinkedHashMap<>(it);
            m.put("platform", "REDDIT");
            m.put("sourcePlatform", "REDDIT");
            m.putIfAbsent("id", "REDDIT_" + Math.abs(String.valueOf(it.get("url")).hashCode()));
            out.add(m);
        }
        return out;
    }

    private static Map<String, Object> base(String platform, String url) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", platform + "_" + Integer.toHexString(Objects.hashCode(url)));
        m.put("url", url);
        m.put("platform", platform);
        m.put("reactions", 0);
        m.put("comments", 0);
        m.put("shares", 0);
        m.put("viralScore", 0);
        m.put("isViral", false);
        return m;
    }

    /** "16 N lượt xem", "1,2 Tr", "16K views", "1.234.567 lượt xem" → số. */
    static long parseCount(String text) {
        if (text == null || text.isBlank()) return 0;
        Matcher m = COUNT.matcher(text.replace(' ', ' '));
        if (!m.find()) return 0;
        String num = m.group(1);
        String unit = m.group(2) == null ? "" : m.group(2).toUpperCase(Locale.ROOT);
        double v;
        if (unit.isEmpty()) {
            v = Double.parseDouble(num.replaceAll("[.,]", "").isEmpty() ? "0" : num.replaceAll("[.,]", ""));
        } else {
            try { v = Double.parseDouble(num.replace(',', '.')); } catch (NumberFormatException e) { return 0; }
            v *= switch (unit) {
                case "N", "K" -> 1_000d;
                case "TR", "M" -> 1_000_000d;
                case "T", "B" -> 1_000_000_000d;
                default -> 1d;
            };
        }
        return (long) v;
    }

    private static String str(Object o) {
        return o == null ? "" : o.toString();
    }
}
