package com.autopost.saas.service;

import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.repository.SocialAccountRepository;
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
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import java.util.stream.Collectors;

/**
 * Tương tác qua Graph API trên mọi page có token: hộp bình luận chung (đọc / trả lời dưới tên page / ẩn),
 * bài nổi bật toàn hệ thống, ẩn-xoá bài trên page.
 *
 * Token hiện có không có quyền pages_read_user_content → Facebook giấu tên người bình luận (from = null),
 * nhưng vẫn đọc được nội dung và ẩn/trả lời được. Bình luận của chính page thì có from.
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class GraphEngagementService {

    static final String GRAPH = "https://graph.facebook.com/v24.0";

    private final SocialAccountRepository socialAccountRepository;

    private final ObjectMapper mapper = new ObjectMapper();
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    private final ExecutorService pool = Executors.newFixedThreadPool(6, r -> {
        Thread t = new Thread(r, "graph-engagement");
        t.setDaemon(true);
        return t;
    });
    /** cache ngắn để chuyển tab / lọc không gọi lại Facebook cho mọi page */
    private final Map<String, CacheEntry> cache = new ConcurrentHashMap<>();

    private record CacheEntry(long at, List<Map<String, Object>> rows) {}

    /** Token Graph còn dùng được của user, mỗi page 1 token (ID Graph → kết nối PAGE_TOKEN). */
    Map<String, SocialAccount> tokensOf(Long userId) {
        Map<String, SocialAccount> out = new LinkedHashMap<>();
        for (SocialAccount a : socialAccountRepository.findByUserId(userId)) {
            if (!"PAGE_TOKEN".equals(a.getAccountType())) continue;
            if (a.getAccessToken() == null || a.getAccessToken().isBlank() || "EXPIRED".equalsIgnoreCase(a.getTokenStatus())) continue;
            if (a.getPlatformAccountId() == null || a.getPlatformAccountId().isBlank()) continue;
            out.putIfAbsent(a.getPlatformAccountId().trim(), a);
        }
        return out;
    }

    private SocialAccount tokenFor(Long userId, String graphPageId) {
        SocialAccount t = tokensOf(userId).get(graphPageId == null ? "" : graphPageId.trim());
        if (t == null) throw new IllegalArgumentException("Page này chưa có token Graph API còn dùng được");
        return t;
    }

    static String cleanName(String n) {
        return n == null ? "" : n.replaceAll("\\s*\\(Graph API\\)\\s*$", "").trim();
    }

    // ====================================================================== bình luận

    public List<Map<String, Object>> comments(Long userId, boolean refresh) {
        String key = "c:" + userId;
        CacheEntry ce = cache.get(key);
        if (!refresh && ce != null && System.currentTimeMillis() - ce.at() < 90_000) return ce.rows();
        Map<String, SocialAccount> tokens = tokensOf(userId);
        List<Future<List<Map<String, Object>>>> futures = new ArrayList<>();
        for (Map.Entry<String, SocialAccount> t : tokens.entrySet()) {
            futures.add(pool.submit(() -> commentsOfPage(t.getKey(), t.getValue())));
        }
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Future<List<Map<String, Object>>> f : futures) {
            try {
                rows.addAll(f.get(40, TimeUnit.SECONDS));
            } catch (Exception e) {
                log.warn("[GraphEngagement] Lỗi đọc bình luận 1 page: {}", e.getMessage());
            }
        }
        rows.sort(Comparator.comparing((Map<String, Object> m) -> String.valueOf(m.get("createdTime"))).reversed());
        cache.put(key, new CacheEntry(System.currentTimeMillis(), rows));
        return rows;
    }

    private List<Map<String, Object>> commentsOfPage(String pageId, SocialAccount token) throws Exception {
        JsonNode res = get(pageId + "/posts", Map.of("limit", "30", "fields",
                "id,message,permalink_url,created_time,full_picture,"
                        + "comments.limit(30).order(reverse_chronological)"
                        + "{id,message,created_time,from,is_hidden,can_hide,comment_count,attachment{type,url,media},"
                        + "comments.limit(10){from,message,created_time}}"), token.getAccessToken());
        return parseComments(res, pageId, cleanName(token.getPageName()));
    }

    /** Tách JSON /posts → mỗi bình luận 1 dòng; replied = page đã trả lời trong luồng. Bỏ bình luận của chính page. */
    static List<Map<String, Object>> parseComments(JsonNode postsRes, String pageId, String pageName) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (JsonNode p : postsRes.path("data")) {
            String postMsg = p.path("message").asText("");
            for (JsonNode c : p.path("comments").path("data")) {
                String fromId = c.path("from").path("id").asText(null);
                if (pageId.equals(fromId)) continue; // bình luận của page (vd. link affiliate) không cần xử lý
                boolean replied = false;
                for (JsonNode r : c.path("comments").path("data")) {
                    if (pageId.equals(r.path("from").path("id").asText(null))) {
                        replied = true;
                        break;
                    }
                }
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("id", c.path("id").asText());
                m.put("pageId", pageId);
                m.put("pageName", pageName);
                m.put("message", c.path("message").asText(""));
                m.put("createdTime", c.path("created_time").asText(""));
                m.put("fromName", c.path("from").path("name").asText(null));
                m.put("hidden", c.path("is_hidden").asBoolean(false));
                m.put("canHide", c.path("can_hide").asBoolean(false));
                m.put("replies", c.path("comment_count").asInt(0));
                m.put("replied", replied);
                JsonNode att = c.path("attachment");
                m.put("attachmentType", att.isMissingNode() ? null : att.path("type").asText(null));
                m.put("attachmentImage", att.path("media").path("image").path("src").asText(null));
                m.put("postId", p.path("id").asText());
                m.put("postUrl", p.path("permalink_url").asText(null));
                m.put("postMessage", postMsg.length() > 120 ? postMsg.substring(0, 120) + "…" : postMsg);
                m.put("postPicture", p.path("full_picture").asText(null));
                out.add(m);
            }
        }
        return out;
    }

    public Map<String, Object> reply(Long userId, String pageId, String commentId, String message) throws Exception {
        if (message == null || message.isBlank()) throw new IllegalArgumentException("Nội dung trả lời trống");
        SocialAccount token = tokenFor(userId, pageId);
        JsonNode res = post(commentId + "/comments", Map.of("message", message.trim()), token.getAccessToken());
        markInCache(userId, commentId, m -> {
            m.put("replied", true);
            m.put("replies", ((Number) m.getOrDefault("replies", 0)).intValue() + 1);
        });
        return Map.of("success", true, "id", res.path("id").asText(""));
    }

    public Map<String, Object> hide(Long userId, String pageId, String commentId, boolean hidden) throws Exception {
        SocialAccount token = tokenFor(userId, pageId);
        post(commentId, Map.of("is_hidden", String.valueOf(hidden)), token.getAccessToken());
        markInCache(userId, commentId, m -> m.put("hidden", hidden));
        return Map.of("success", true, "hidden", hidden);
    }

    private void markInCache(Long userId, String commentId, java.util.function.Consumer<Map<String, Object>> f) {
        CacheEntry ce = cache.get("c:" + userId);
        if (ce == null) return;
        ce.rows().stream().filter(m -> commentId.equals(m.get("id"))).forEach(f);
    }

    // ====================================================================== bài nổi bật + ẩn/xoá bài

    public List<Map<String, Object>> topPosts(Long userId, int days, boolean refresh) {
        String key = "t:" + userId + ":" + days;
        CacheEntry ce = cache.get(key);
        if (!refresh && ce != null && System.currentTimeMillis() - ce.at() < 600_000) return ce.rows();
        long since = Instant.now().minus(Duration.ofDays(Math.max(1, Math.min(days, 30)))).getEpochSecond();
        List<Future<List<Map<String, Object>>>> futures = new ArrayList<>();
        for (Map.Entry<String, SocialAccount> t : tokensOf(userId).entrySet()) {
            futures.add(pool.submit(() -> {
                JsonNode res = get(t.getKey() + "/posts", Map.of("limit", "50", "since", String.valueOf(since), "fields",
                        "id,created_time,message,permalink_url,full_picture,shares,"
                                + "reactions.summary(true).limit(0),comments.summary(true).limit(0),"
                                + "insights.metric(post_media_view,post_total_media_view_unique)"), t.getValue().getAccessToken());
                List<Map<String, Object>> posts = parsePosts(res, t.getKey(), cleanName(t.getValue().getPageName()));
                List<Map<String, Object>> videos = new ArrayList<>();
                try {
                    videos = fetchVideos(t.getKey(), t.getValue().getAccessToken(), since, cleanName(t.getValue().getPageName()));
                } catch (Exception e) {
                    log.warn("[GraphEngagement] Không đọc được video page {}: {}", t.getKey(), e.getMessage());
                }
                return mergeVideos(posts, videos);
            }));
        }
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Future<List<Map<String, Object>>> f : futures) {
            try {
                rows.addAll(f.get(40, TimeUnit.SECONDS));
            } catch (Exception e) {
                log.warn("[GraphEngagement] Lỗi đọc bài 1 page: {}", e.getMessage());
            }
        }
        rows.sort(Comparator.comparingLong((Map<String, Object> m) -> ((Number) m.get("views")).longValue()).reversed());
        List<Map<String, Object>> top = rows.stream().limit(100).collect(Collectors.toList());
        cache.put(key, new CacheEntry(System.currentTimeMillis(), top));
        return top;
    }

    static List<Map<String, Object>> parsePosts(JsonNode res, String pageId, String pageName) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (JsonNode p : res.path("data")) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", p.path("id").asText());
            m.put("pageId", pageId);
            m.put("pageName", pageName);
            m.put("createdTime", p.path("created_time").asText(null));
            String msg = p.path("message").asText("");
            m.put("message", msg.length() > 200 ? msg.substring(0, 200) + "…" : msg);
            m.put("url", p.path("permalink_url").asText(null));
            m.put("picture", p.path("full_picture").asText(null));
            m.put("reactions", p.path("reactions").path("summary").path("total_count").asLong(0));
            m.put("comments", p.path("comments").path("summary").path("total_count").asLong(0));
            m.put("shares", p.path("shares").path("count").asLong(0));
            long views = 0, viewers = 0;
            for (JsonNode ins : p.path("insights").path("data")) {
                long v = ins.path("values").path(0).path("value").asLong(0);
                if ("post_media_view".equals(ins.path("name").asText())) views = v;
                if ("post_total_media_view_unique".equals(ins.path("name").asText())) viewers = v;
            }
            m.put("views", views);
            m.put("viewers", viewers);
            out.add(m);
        }
        return out;
    }

    /**
     * Video của page (Reels, video trên tường, video page đăng vào NHÓM) — lượt xem lớn nhất thường nằm ở video trong nhóm,
     * /posts không có loại này. Lấy tối đa 4 trang × 25; Graph hay trả 500 khi phân trang sâu → dừng, giữ phần đã có.
     */
    private List<Map<String, Object>> fetchVideos(String pageId, String token, long since, String pageName) throws Exception {
        List<Map<String, Object>> out = new ArrayList<>();
        String after = null;
        for (int page = 0; page < 4; page++) {
            Map<String, String> q = new LinkedHashMap<>();
            q.put("fields", "id,created_time,description,permalink_url,picture,views");
            q.put("limit", "25");
            q.put("since", String.valueOf(since));
            if (after != null) q.put("after", after);
            JsonNode res;
            try {
                res = get(pageId + "/videos", q, token);
            } catch (Exception e) {
                if (page == 0) throw e;
                break;
            }
            out.addAll(parseVideos(res, pageId, pageName));
            after = res.path("paging").path("cursors").path("after").asText(null);
            if (after == null || res.path("paging").path("next").isMissingNode()) break;
        }
        return out;
    }

    static String placeOf(String url) {
        if (url == null) return "PAGE";
        if (url.contains("/groups/")) return "GROUP";
        if (url.contains("/reel/")) return "REEL";
        return "PAGE";
    }

    static List<Map<String, Object>> parseVideos(JsonNode res, String pageId, String pageName) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (JsonNode v : res.path("data")) {
            String url = v.path("permalink_url").asText(null);
            if (url != null && url.startsWith("/")) url = "https://www.facebook.com" + url;
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", v.path("id").asText());
            m.put("videoId", v.path("id").asText());
            m.put("pageId", pageId);
            m.put("pageName", pageName);
            m.put("createdTime", v.path("created_time").asText(null));
            String msg = v.path("description").asText("");
            m.put("message", msg.length() > 200 ? msg.substring(0, 200) + "…" : msg);
            m.put("url", url);
            m.put("picture", v.path("picture").asText(null));
            m.put("views", v.path("views").asLong(0));
            m.put("viewers", 0L);
            m.put("reactions", -1L); // /videos không kèm được cảm xúc mà không bị Facebook từ chối vì nặng
            m.put("comments", -1L);
            m.put("shares", -1L);
            m.put("place", placeOf(url));
            m.put("isVideo", true);
            out.add(m);
        }
        return out;
    }

    /** Reel/video trên tường cũng có trong /posts → gộp vào bài đó (lấy lượt xem lớn hơn); video trong nhóm thêm thành dòng riêng. */
    static List<Map<String, Object>> mergeVideos(List<Map<String, Object>> posts, List<Map<String, Object>> videos) {
        List<Map<String, Object>> out = new ArrayList<>(posts);
        for (Map<String, Object> p : posts) {
            p.putIfAbsent("place", placeOf((String) p.get("url")));
        }
        for (Map<String, Object> v : videos) {
            String vid = (String) v.get("videoId");
            Map<String, Object> match = posts.stream().filter(p -> {
                String u = (String) p.get("url");
                return u != null && vid != null && (u.contains("/reel/" + vid) || u.contains("/videos/" + vid));
            }).findFirst().orElse(null);
            if (match != null) {
                long pv = ((Number) match.get("views")).longValue();
                long vv = ((Number) v.get("views")).longValue();
                match.put("views", Math.max(pv, vv));
                match.put("isVideo", true);
                if (match.get("picture") == null) match.put("picture", v.get("picture"));
            } else {
                out.add(v);
            }
        }
        return out;
    }

    /** Xoá hẳn bài trên page (không khôi phục được). */
    public Map<String, Object> deletePost(Long userId, String pageId, String postId) throws Exception {
        if (postId == null || !postId.startsWith(pageId.trim() + "_")) {
            throw new IllegalArgumentException("Bài không thuộc page này");
        }
        SocialAccount token = tokenFor(userId, pageId);
        send("DELETE", postId, Map.of(), token.getAccessToken());
        cache.keySet().removeIf(k -> k.startsWith("t:" + userId + ":"));
        return Map.of("success", true);
    }

    // ====================================================================== HTTP

    private JsonNode get(String path, Map<String, String> query, String token) throws Exception {
        return send("GET", path, query, token);
    }

    private JsonNode post(String path, Map<String, String> form, String token) throws Exception {
        return send("POST", path, form, token);
    }

    private JsonNode send(String method, String path, Map<String, String> params, String token) throws Exception {
        StringBuilder q = new StringBuilder();
        for (Map.Entry<String, String> e : params.entrySet()) {
            q.append(e.getKey()).append('=').append(URLEncoder.encode(e.getValue(), StandardCharsets.UTF_8)).append('&');
        }
        q.append("access_token=").append(URLEncoder.encode(token, StandardCharsets.UTF_8));
        HttpRequest.Builder b;
        if ("GET".equals(method) || "DELETE".equals(method)) {
            b = HttpRequest.newBuilder(URI.create(GRAPH + "/" + path + "?" + q)).method(method, HttpRequest.BodyPublishers.noBody());
        } else {
            b = HttpRequest.newBuilder(URI.create(GRAPH + "/" + path))
                    .header("Content-Type", "application/x-www-form-urlencoded")
                    .POST(HttpRequest.BodyPublishers.ofString(q.toString()));
        }
        HttpResponse<String> resp = http.send(b.timeout(Duration.ofSeconds(30)).build(), HttpResponse.BodyHandlers.ofString());
        JsonNode body = mapper.readTree(resp.body().isBlank() ? "{}" : resp.body());
        if (body.has("error")) {
            String msg = body.path("error").path("message").asText("Lỗi Graph API");
            if (msg.contains("pages_manage_engagement")) {
                msg = "Token thiếu quyền pages_manage_engagement — vào Kết nối hàng loạt Fanpage (Graph API) lấy token mới có quyền này.";
            }
            throw new IllegalStateException(msg);
        }
        return body;
    }
}
