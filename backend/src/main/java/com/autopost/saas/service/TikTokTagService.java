package com.autopost.saas.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Clip theo hashtag và theo kênh TikTok, qua TikWM (dịch vụ app đang dùng để tải clip TikTok). Không cần nick, không mở trình duyệt,
 * có sẵn tim / lượt xem / giờ đăng. Dịch vụ chỉ nhận 1 lượt gọi mỗi giây nên mọi lượt gọi đi lần lượt.
 */
@Service
public class TikTokTagService {

    public static final String SOURCE_TYPE = "TIKTOK_TAG";
    private static final String TAG_URL = "https://www.tiktok.com/tag/";
    private static final String API = "https://www.tikwm.com/api/";
    private static final ZoneId VN = ZoneId.of("Asia/Ho_Chi_Minh");
    static final int MAX_AGE_DAYS = 45;
    static final String NO_TAG = "TikTok không có hashtag #";
    long gapMs = 1_200;

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    private final Map<String, String> tagIds = new ConcurrentHashMap<>();
    private long lastCallAt;
    /** Clip đã quá 7 ngày mà chưa đủ tim thì khó lên nữa → xem một lần là thôi. */
    private final Set<String> settled = ConcurrentHashMap.newKeySet();
    private static final int SETTLED_DAYS = 7;
    private static final java.util.regex.Pattern EMBED_STATE = java.util.regex.Pattern.compile("<script id=\"__FRONTITY_CONNECT_STATE__\"[^>]*>(.*?)</script>", java.util.regex.Pattern.DOTALL);

    /** "#Mèo con", link tiktok.com/tag/… → "mèocon"; null nếu không phải hashtag. */
    public static String tagOf(String input) {
        if (input == null) return null;
        String t = input.trim();
        int at = t.toLowerCase(Locale.ROOT).indexOf("tiktok.com/tag/");
        if (at >= 0) {
            t = t.substring(at + "tiktok.com/tag/".length()).replaceAll("[/?#].*$", "");
            try {
                t = URLDecoder.decode(t, StandardCharsets.UTF_8);
            } catch (IllegalArgumentException e) {
                return null;
            }
        } else if (t.startsWith("#")) {
            t = t.substring(1);
        } else return null;
        t = Normalizer.normalize(t, Normalizer.Form.NFC).toLowerCase(Locale.ROOT).replaceAll("\\s+", "");
        return t.matches("[\\p{L}\\p{N}_]{2,60}") ? t : null;
    }

    public static String urlOf(String tag) {
        return TAG_URL + URLEncoder.encode(tag, StandardCharsets.UTF_8);
    }

    /** Clip mới của hashtag (trong MAX_AGE_DAYS ngày), bỏ quảng cáo và bài ảnh. Mỗi trang khoảng 20 clip. */
    public List<Map<String, Object>> fetch(String url, int pages) throws Exception {
        String tag = tagOf(url);
        if (tag == null) throw new IllegalStateException("Hashtag TikTok không hợp lệ");
        String id = tagIds.get(tag);
        if (id == null) {
            for (JsonNode c : call("challenge/search", Map.of("keywords", tag, "count", "10", "cursor", "0")).path("challenge_list")) {
                if (tag.equals(Normalizer.normalize(c.path("cha_name").asText(), Normalizer.Form.NFC).toLowerCase(Locale.ROOT))) {
                    id = c.path("id").asText();
                    break;
                }
            }
            if (id == null || id.isBlank()) throw new IllegalStateException(NO_TAG + tag);
            tagIds.put(tag, id);
        }
        long oldest = Instant.now().minus(MAX_AGE_DAYS, ChronoUnit.DAYS).getEpochSecond();
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        String cursor = "0";
        for (int page = 0; page < pages; page++) {
            JsonNode data;
            try {
                data = call("challenge/posts", Map.of("challenge_id", id, "count", "30", "cursor", cursor));
            } catch (InterruptedException e) {
                throw e;
            } catch (Exception e) {
                if (page == 0) throw e;
                break; // trang sau lỗi: giữ clip đã đọc được
            }
            for (JsonNode v : data.path("videos")) {
                if (v.path("is_ad").asBoolean() || v.path("images").size() > 0 || v.path("create_time").asLong() < oldest) continue;
                Map<String, Object> it = item(v);
                if (it != null) out.putIfAbsent(it.get("url").toString(), it);
            }
            cursor = data.path("cursor").asText("");
            if (!data.path("hasMore").asBoolean() || cursor.isBlank()) break;
        }
        return new ArrayList<>(out.values());
    }

    /**
     * Khoảng 10 clip mới nhất của kênh, đọc từ trang nhúng công khai của TikTok: không cần RSSHub hay Python, máy nào cũng chạy.
     * Trang nhúng không có số tim nên hỏi thêm từng clip, chỉ hỏi clip chưa có trong Hộp bài và đủ lượt xem.
     */
    public List<Map<String, Object>> fetchChannel(String handle, int minLikes, java.util.function.Function<Collection<String>, Set<String>> known) throws Exception {
        String user = handle.replaceFirst("^@", "");
        long now = Instant.now().getEpochSecond();
        Map<String, Long> ages = new LinkedHashMap<>();
        for (JsonNode v : channelState(user).path("videoList")) {
            String id = v.path("id").asText();
            if (!id.matches("\\d{15,20}") || v.path("playCount").asLong(Long.MAX_VALUE) < minLikes) continue;
            long ageDays = (now - (Long.parseLong(id) >> 32)) / 86_400; // mã clip TikTok chứa sẵn giờ đăng
            if (ageDays < MAX_AGE_DAYS && !settled.contains(id)) ages.put("https://www.tiktok.com/@" + user + "/video/" + id, ageDays);
        }
        Set<String> have = ages.isEmpty() ? Set.of() : known.apply(ages.keySet());
        List<Map<String, Object>> out = new ArrayList<>();
        Exception failed = null;
        int read = 0;
        for (Map.Entry<String, Long> e : ages.entrySet()) {
            if (have.contains(e.getKey())) continue;
            JsonNode v;
            try {
                v = call("", Map.of("url", e.getKey()));
            } catch (InterruptedException ex) {
                throw ex;
            } catch (Exception ex) {
                failed = ex; // clip bị xoá hoặc riêng tư: bỏ qua clip đó
                continue;
            }
            read++;
            Map<String, Object> it = v.path("is_ad").asBoolean() || v.path("images").size() > 0 ? null : item(v);
            if (it != null && ((Number) it.get("reactions")).intValue() >= minLikes) {
                it.put("url", e.getKey());
                out.add(it);
            } else if (e.getValue() >= SETTLED_DAYS) settled.add(e.getKey().substring(e.getKey().lastIndexOf('/') + 1));
        }
        if (read == 0 && failed != null) throw failed;
        return out;
    }

    /** "Tên kênh (@ten)". */
    public String channelName(String handle) throws Exception {
        String user = handle.replaceFirst("^@", "");
        String nick = channelState(user).path("userInfo").path("nickname").asText("").trim();
        return nick.isBlank() ? "@" + user : nick + " (@" + user + ")";
    }

    private JsonNode channelState(String user) throws Exception {
        java.util.regex.Matcher m = EMBED_STATE.matcher(get("https://www.tiktok.com/embed/@" + URLEncoder.encode(user, StandardCharsets.UTF_8)));
        if (m.find()) {
            for (JsonNode page : objectMapper.readTree(m.group(1)).path("source").path("data")) {
                if (page.path("videoList").size() > 0) return page;
            }
        }
        throw new IllegalStateException("Không đọc được kênh TikTok @" + user + ": sai tên, kênh riêng tư hoặc chưa có clip");
    }

    private static Map<String, Object> item(JsonNode v) {
        String id = v.path("video_id").asText(v.path("id").asText());
        String user = v.path("author").path("unique_id").asText();
        if (id.isBlank() || user.isBlank()) return null;
        String caption = v.path("title").asText().trim();
        String nick = v.path("author").path("nickname").asText().trim();
        int likes = v.path("digg_count").asInt();
        int comments = v.path("comment_count").asInt();
        int shares = v.path("share_count").asInt();
        Map<String, Object> it = new LinkedHashMap<>();
        it.put("url", "https://www.tiktok.com/@" + user + "/video/" + id);
        it.put("title", caption);
        it.put("caption", caption);
        it.put("author", nick.isBlank() ? "@" + user : nick + " (@" + user + ")");
        it.put("mediaType", "VIDEO");
        it.put("kind", "TIKTOK");
        it.put("mediaCount", 1);
        if (!v.path("play").asText().isBlank()) it.put("videoUrl", v.path("play").asText());
        String cover = v.path("cover").asText();
        if (!cover.isBlank()) {
            it.put("images", List.of(cover));
            it.put("previewCover", cover);
        }
        it.put("postedAt", LocalDateTime.ofInstant(Instant.ofEpochSecond(v.path("create_time").asLong()), VN).toString());
        it.put("reactions", likes);
        it.put("comments", comments);
        it.put("shares", shares);
        it.put("views", v.path("play_count").asLong());
        it.put("viralScore", likes + comments * 2 + shares * 3);
        it.put("region", v.path("region").asText());
        return it;
    }

    synchronized JsonNode call(String path, Map<String, String> params) throws Exception {
        StringBuilder form = new StringBuilder();
        params.forEach((k, v) -> form.append(form.isEmpty() ? "" : "&").append(k).append('=').append(URLEncoder.encode(v, StandardCharsets.UTF_8)));
        JsonNode root = null;
        for (int attempt = 0; attempt < 2; attempt++) {
            long wait = lastCallAt + gapMs * (attempt + 1) - System.currentTimeMillis();
            if (wait > 0) Thread.sleep(wait);
            try {
                root = objectMapper.readTree(post(path, form.toString()));
            } finally {
                lastCallAt = System.currentTimeMillis();
            }
            if (root.path("code").asInt(-1) == 0) return root.path("data");
        }
        throw new IllegalStateException("Không đọc được TikTok: " + root.path("msg").asText("không rõ lỗi"));
    }

    String get(String url) throws Exception {
        HttpResponse<String> res = http.send(HttpRequest.newBuilder(URI.create(url))
                .timeout(Duration.ofSeconds(20)).header("User-Agent", "Mozilla/5.0").GET().build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        if (res.statusCode() >= 400) throw new IllegalStateException("TikTok trả lỗi HTTP " + res.statusCode());
        return res.body();
    }

    String post(String path, String form) throws Exception {
        HttpResponse<String> res = http.send(HttpRequest.newBuilder(URI.create(API + path))
                .timeout(Duration.ofSeconds(20))
                .header("User-Agent", "Mozilla/5.0")
                .header("Content-Type", "application/x-www-form-urlencoded")
                .POST(HttpRequest.BodyPublishers.ofString(form)).build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        if (res.statusCode() >= 400) throw new IllegalStateException("Dịch vụ đọc TikTok trả lỗi HTTP " + res.statusCode());
        return res.body();
    }
}
