package com.autopost.saas.service;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

/**
 * Săn theo từ khoá ở các nền tảng không cần trình duyệt/nick: Báo (Bing News) và Reddit.
 * Facebook/Threads/TikTok vẫn do worker (Playwright) đảm nhận. Mỗi nền tảng lỗi riêng, không kéo sập cả lượt.
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class KeywordWebHuntService {

    private static final ZoneId VN = ZoneId.of("Asia/Ho_Chi_Minh");
    /** Bing News: chỉ tin trong 7 ngày (không lọc thì trả lẫn cả bài 2–3 năm trước). */
    private static final String LAST_7_DAYS = "&qft=interval%3d%228%22";
    /** Từ khoá hẹp ít tin trong tuần thì lấy thêm bài cũ hơn, nhưng không quá ngần này ngày. */
    private static final int MAX_AGE_DAYS = 30;
    private static final int ENOUGH = 5;
    /** Trang tổng hợp/giật tít: vẫn hiện nhưng xếp sau báo chính thống. */
    private static final Pattern LOW_TRUST = Pattern.compile("soha|24h|eva\\b|2sao|saostar|afamily|ngôi sao vn|đời sống và pháp luật|người đưa tin|tin nhanh online", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    private final RssFeedService rssFeedService;
    private final RedditService redditService;

    public record Result(List<Map<String, Object>> items, Map<String, String> errors) {}

    public Result hunt(String keyword, Collection<String> platforms, int limit) {
        String kw = keyword == null ? "" : keyword.trim();
        int lim = Math.max(1, Math.min(limit, 50));
        Map<String, CompletableFuture<List<Map<String, Object>>>> tasks = new LinkedHashMap<>();
        if (platforms.contains("NEWS")) tasks.put("NEWS", CompletableFuture.supplyAsync(() -> wrap(() -> news(kw, lim))));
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

    // ── Báo: tin mọi báo theo từ khoá (Bing News RSS, tiếng Việt). Mỗi trang Bing chỉ ~10 bài → cần nhiều thì đọc thêm trang ──
    private List<Map<String, Object>> news(String kw, int lim) throws Exception {
        String week = RssFeedService.newsSearchUrl(kw) + LAST_7_DAYS;
        List<Map<String, Object>> found = new ArrayList<>(rssFeedService.fetch(week, 50));
        for (int page = 1; page < 3 && found.size() >= page * 8 && found.size() < lim; page++) {
            try {
                found.addAll(rssFeedService.fetch(week + "&first=" + (page * 10 + 1), 50));
            } catch (Exception e) {
                log.info("[KeywordHunt] Báo \"{}\" trang {} lỗi: {}", kw, page + 1, e.getMessage());
                break;
            }
        }
        if (found.size() < ENOUGH) {
            try {
                found.addAll(rssFeedService.fetch(RssFeedService.newsSearchUrl(kw), 50));
            } catch (Exception e) {
                if (found.isEmpty()) throw e;
            }
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> it : rankNews(found, lim, LocalDateTime.now(VN))) {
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

    /** Bỏ bài quá cũ và bài trùng (cùng link hoặc cùng tiêu đề), xếp trang giật tít xuống sau; còn lại giữ thứ tự của Bing. */
    static List<Map<String, Object>> rankNews(List<Map<String, Object>> found, int lim, LocalDateTime now) {
        List<Map<String, Object>> good = new ArrayList<>(), low = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (Map<String, Object> it : found) {
            LocalDateTime at = postedAt(it);
            if (at != null && at.isBefore(now.minusDays(MAX_AGE_DAYS))) continue;
            String title = str(it.get("title")).toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+", " ").trim();
            boolean freshUrl = seen.add("u:" + str(it.get("url")));
            boolean freshTitle = title.isEmpty() || seen.add("t:" + title);
            if (!freshUrl || !freshTitle) continue;
            (LOW_TRUST.matcher(str(it.get("author"))).find() ? low : good).add(it);
        }
        good.addAll(low);
        return good.size() > lim ? good.subList(0, lim) : good;
    }

    private static LocalDateTime postedAt(Map<String, Object> it) {
        try {
            return LocalDateTime.parse(str(it.get("postedAt")).substring(0, 16));
        } catch (Exception e) {
            return null;
        }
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

    private static String str(Object o) {
        return o == null ? "" : o.toString();
    }
}
