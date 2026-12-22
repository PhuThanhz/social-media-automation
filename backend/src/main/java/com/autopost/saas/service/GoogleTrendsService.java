package com.autopost.saas.service;

import com.autopost.saas.entity.AppSetting;
import com.autopost.saas.repository.AppSettingRepository;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * "Đang hot trên Google" — Google Trends Việt Nam (RSS công khai, không cần key): những gì người Việt đang tìm
 * nhiều nhất lúc này + lượng tìm + 1-3 bài báo đang đưa tin. Theo dõi hạng giữa các lần đọc (học theo TrendRadar)
 * để gắn nhãn "Mới nổi" (xuất hiện < 2 giờ) và "Đang lên" (tăng hạng so với lần trước).
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class GoogleTrendsService {

    public static final String FEED_URL = "https://trends.google.com/trending/rss?geo=VN";
    private static final String KEY_HISTORY = "google_trends_vn_history";
    private static final long CACHE_MS = 5 * 60_000L;
    private static final Pattern ITEM = Pattern.compile("<item>(.*?)</item>", Pattern.DOTALL);
    private static final Pattern NEWS = Pattern.compile("<ht:news_item>(.*?)</ht:news_item>", Pattern.DOTALL);
    private static final ZoneId VN = ZoneId.of("Asia/Ho_Chi_Minh");

    private final AppSettingRepository settings;
    private final ObjectMapper objectMapper = new ObjectMapper();
    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .followRedirects(HttpClient.Redirect.NORMAL)
            .build();

    private volatile List<Map<String, Object>> cache = List.of();
    private volatile long cachedAt = 0;

    /** Danh sách xu hướng (đã gắn hạng / Mới nổi / Đang lên). Đọc lại Google tối đa 5 phút / lần. */
    public synchronized List<Map<String, Object>> trends() throws Exception {
        if (System.currentTimeMillis() - cachedAt < CACHE_MS && !cache.isEmpty()) return cache;
        HttpResponse<byte[]> res = http.send(HttpRequest.newBuilder(URI.create(FEED_URL))
                .timeout(Duration.ofSeconds(20))
                .header("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131 Safari/537.36")
                .GET().build(), HttpResponse.BodyHandlers.ofByteArray());
        if (res.statusCode() >= 400) throw new IllegalStateException("Google Trends trả lỗi HTTP " + res.statusCode());
        String xml = new String(res.body(), StandardCharsets.UTF_8);

        List<Map<String, Object>> out = new ArrayList<>();
        Matcher m = ITEM.matcher(xml);
        while (m.find()) {
            String it = m.group(1);
            String keyword = unescape(tag(it, "title"));
            if (keyword.isBlank()) continue;
            String trafficText = tag(it, "ht:approx_traffic");
            List<Map<String, Object>> news = new ArrayList<>();
            Matcher n = NEWS.matcher(it);
            while (n.find()) {
                String url = unescape(tag(n.group(1), "ht:news_item_url"));
                if (url.isBlank()) continue;
                Map<String, Object> a = new LinkedHashMap<>();
                a.put("title", unescape(tag(n.group(1), "ht:news_item_title")));
                a.put("url", url);
                a.put("picture", unescape(tag(n.group(1), "ht:news_item_picture")));
                a.put("source", unescape(tag(n.group(1), "ht:news_item_source")));
                news.add(a);
            }
            // Xổ số: tên từ khoá hoặc phần lớn bài báo đi kèm là xổ số → bỏ
            if (LotteryFilter.isLotteryTrend(keyword, news.stream().map(a -> String.valueOf(a.get("title"))).toList())) continue;
            Map<String, Object> t = new LinkedHashMap<>();
            t.put("keyword", keyword);
            t.put("traffic", parseTraffic(trafficText));
            t.put("trafficText", trafficText);
            t.put("picture", unescape(tag(it, "ht:picture")));
            t.put("startedAt", parsePubDate(tag(it, "pubDate")));
            t.put("news", news);
            out.add(t);
        }
        out.sort((a, b) -> Long.compare((long) b.get("traffic"), (long) a.get("traffic")));
        markHistory(out);
        cache = Collections.unmodifiableList(out);
        cachedAt = System.currentTimeMillis();
        return cache;
    }

    /**
     * Bài báo của các xu hướng → dạng item hộp bài (như RSS báo). Điểm hot theo lượng tìm, xu hướng mới nổi được cộng thêm.
     */
    public List<Map<String, Object>> articles() throws Exception {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> t : trends()) {
            long traffic = (long) t.get("traffic");
            int score = (int) Math.min(100_000, traffic / 10 + (Boolean.TRUE.equals(t.get("isNew")) ? 50 : 0));
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> news = (List<Map<String, Object>>) t.get("news");
            for (Map<String, Object> a : news) {
                Map<String, Object> it = new LinkedHashMap<>();
                String title = String.valueOf(a.get("title"));
                it.put("url", a.get("url"));
                it.put("title", title);
                it.put("caption", title);
                it.put("author", a.get("source"));
                String pic = String.valueOf(a.getOrDefault("picture", ""));
                if (!pic.isBlank()) {
                    it.put("previewCover", pic);
                    it.put("images", List.of(pic));
                    it.put("mediaCount", 1);
                }
                it.put("mediaType", "ARTICLE");
                it.put("kind", "NEWS");
                it.put("trendKeyword", t.get("keyword"));
                it.put("trendTraffic", t.get("trafficText"));
                it.put("viralScore", score);
                it.put("reactions", 0);
                it.put("comments", 0);
                it.put("shares", 0);
                if (t.get("startedAt") != null) it.put("postedAt", t.get("startedAt"));
                out.add(it);
            }
        }
        return out;
    }

    /** Gắn hạng, "Mới nổi" (lần đầu thấy < 2 giờ), "Đang lên" (tăng hạng); lưu lịch sử 2 ngày. */
    private void markHistory(List<Map<String, Object>> list) {
        Map<String, Map<String, Object>> hist = loadHistory();
        // Lần đọc đầu tiên trên máy: chưa có gì để so → không gắn "Mới nổi" cho cả loạt
        boolean firstRun = hist.isEmpty();
        LocalDateTime now = LocalDateTime.now();
        for (int i = 0; i < list.size(); i++) {
            Map<String, Object> t = list.get(i);
            String key = t.get("keyword").toString().toLowerCase(Locale.ROOT);
            int rank = i + 1;
            Map<String, Object> h = hist.computeIfAbsent(key, k -> new LinkedHashMap<>());
            String first = (String) h.get("firstSeen");
            if (first == null) {
                first = (firstRun ? now.minusHours(3) : now).toString();
                h.put("firstSeen", first);
            }
            Integer prevRank = h.get("rank") instanceof Number num ? num.intValue() : null;
            boolean isNew = LocalDateTime.parse(first).isAfter(now.minusHours(2));
            boolean rising = prevRank != null && rank < prevRank;
            t.put("rank", rank);
            t.put("prevRank", prevRank);
            t.put("firstSeenAt", first);
            t.put("isNew", isNew);
            t.put("rising", rising);
            h.put("rank", rank);
            h.put("lastSeen", now.toString());
        }
        hist.values().removeIf(h -> h.get("lastSeen") == null || LocalDateTime.parse(h.get("lastSeen").toString()).isBefore(now.minusDays(2)));
        try {
            settings.save(new AppSetting(KEY_HISTORY, objectMapper.writeValueAsString(hist)));
        } catch (Exception e) {
            log.debug("[GoogleTrends] Không lưu lịch sử: {}", e.getMessage());
        }
    }

    private Map<String, Map<String, Object>> loadHistory() {
        try {
            String raw = settings.findById(KEY_HISTORY).map(AppSetting::getValue).orElse(null);
            if (raw == null || raw.isBlank()) return new LinkedHashMap<>();
            return objectMapper.readValue(raw, new TypeReference<LinkedHashMap<String, Map<String, Object>>>() {});
        } catch (Exception e) {
            return new LinkedHashMap<>();
        }
    }

    /** "2000+" / "20K+" / "1M+" → số. */
    static long parseTraffic(String s) {
        if (s == null) return 0;
        Matcher m = Pattern.compile("([\\d.,]+)\\s*([KkMm]?)").matcher(s);
        if (!m.find()) return 0;
        try {
            double v = Double.parseDouble(m.group(1).replace(",", ""));
            return (long) (v * ("k".equalsIgnoreCase(m.group(2)) ? 1_000 : "m".equalsIgnoreCase(m.group(2)) ? 1_000_000 : 1));
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    private static String parsePubDate(String raw) {
        try {
            return ZonedDateTime.parse(raw.trim(), DateTimeFormatter.RFC_1123_DATE_TIME).withZoneSameInstant(VN).toLocalDateTime().toString();
        } catch (Exception e) {
            return null;
        }
    }

    private static String tag(String s, String name) {
        Matcher m = Pattern.compile("<" + Pattern.quote(name) + ">(.*?)</" + Pattern.quote(name) + ">", Pattern.DOTALL).matcher(s);
        if (!m.find()) return "";
        return m.group(1).replaceAll("^<!\\[CDATA\\[|]]>$", "").trim();
    }

    private static String unescape(String s) {
        return s == null ? "" : s.replace("&amp;", "&").replace("&quot;", "\"").replace("&#39;", "'")
                .replace("&apos;", "'").replace("&lt;", "<").replace("&gt;", ">");
    }
}
