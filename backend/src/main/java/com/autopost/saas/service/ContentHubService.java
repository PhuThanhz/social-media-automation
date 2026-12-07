package com.autopost.saas.service;

import com.autopost.saas.entity.AppSetting;
import com.autopost.saas.entity.ContentArticle;
import com.autopost.saas.entity.ContentTopic;
import com.autopost.saas.repository.AppSettingRepository;
import com.autopost.saas.repository.ContentArticleRepository;
import com.autopost.saas.repository.ContentTopicRepository;
import com.autopost.saas.util.LocalServices;
import com.autopost.saas.util.PooledRestTemplateFactory;
import com.autopost.saas.util.WorkerRetryHelper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestTemplate;

import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;

/**
 * Bộ quét "Kho Tin Tự Động": với mỗi chủ đề, lấy bài mới từ Google News RSS (theo từ khóa) và từ các
 * link RSS / chuyên mục báo, gộp các bài cùng sự kiện, chấm điểm độ hot rồi lưu vào content_articles
 * (trạng thái NEW) chờ người dùng duyệt. Chỉ đọc RSS / trang báo công khai, không đụng tới Facebook.
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class ContentHubService {

    public static final String KEY_ENABLED = "content_hub_auto_enabled";
    public static final String KEY_INTERVAL_HOURS = "content_hub_interval_hours";
    public static final String KEY_LAST_RUN = "content_hub_last_run";
    private static final int DEFAULT_INTERVAL_HOURS = 2;
    private static final int ITEMS_PER_FEED = 25;
    private static final int MAX_AGE_HOURS = 48;
    private static final long PAUSE_BETWEEN_TOPICS_MS = 2_500;
    private static final ZoneId VN = ZoneId.of("Asia/Ho_Chi_Minh");

    private static final Pattern VIRAL_WORDS = Pattern.compile(
            "cảnh báo|bất ngờ|sốc|lần đầu|kỷ lục|nóng|khẩn|choáng|gây sốt|xôn xao|hiếm có|phát hiện|"
                    + "bí quyết|sai lầm|cực kỳ|đột quỵ|ung thư|tử vong|cứu sống|thần kỳ|viral|triệu view|hot",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    private final ContentTopicRepository topicRepository;
    private final ContentArticleRepository articleRepository;
    private final AppSettingRepository appSettingRepository;
    private final RestTemplate restTemplate = PooledRestTemplateFactory.create(10_000, 120_000);

    private final ExecutorService executor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "content-hub-scan");
        t.setDaemon(true);
        return t;
    });
    private final AtomicBoolean running = new AtomicBoolean(false);
    private volatile String currentTopic;
    private volatile int progressDone;
    private volatile int progressTotal;

    // ───────────────────────── Cài đặt ─────────────────────────
    public boolean isEnabled() {
        return "true".equals(getSetting(KEY_ENABLED, "true"));
    }

    public int getIntervalHours() {
        try {
            return Math.max(1, Integer.parseInt(getSetting(KEY_INTERVAL_HOURS, String.valueOf(DEFAULT_INTERVAL_HOURS))));
        } catch (NumberFormatException e) {
            return DEFAULT_INTERVAL_HOURS;
        }
    }

    public LocalDateTime getLastRunAt() {
        String v = getSetting(KEY_LAST_RUN, null);
        try {
            return v == null ? null : LocalDateTime.parse(v);
        } catch (Exception e) {
            return null;
        }
    }

    public void updateSettings(Boolean enabled, Integer intervalHours) {
        if (enabled != null) saveSetting(KEY_ENABLED, String.valueOf(enabled));
        if (intervalHours != null && intervalHours >= 1 && intervalHours <= 48) {
            saveSetting(KEY_INTERVAL_HOURS, String.valueOf(intervalHours));
        }
    }

    public Map<String, Object> getStatus() {
        Map<String, Object> m = new LinkedHashMap<>();
        LocalDateTime last = getLastRunAt();
        m.put("enabled", isEnabled());
        m.put("intervalHours", getIntervalHours());
        m.put("lastRunAt", last != null ? last.toString() : null);
        m.put("nextRunAt", isEnabled() ? (last == null ? LocalDateTime.now() : last.plusHours(getIntervalHours())).toString() : null);
        m.put("running", running.get());
        m.put("currentTopic", running.get() ? currentTopic : null);
        m.put("progressDone", progressDone);
        m.put("progressTotal", progressTotal);
        m.put("newCount", articleRepository.countByStatus("NEW"));
        m.put("topicCount", topicRepository.count());
        return m;
    }

    // ───────────────────────── Lập lịch ─────────────────────────
    /** Gọi từ scheduler: tới hẹn thì quét toàn bộ chủ đề bật autoScan. */
    public void runIfDue() {
        if (!isEnabled() || running.get() || topicRepository.count() == 0) return;
        LocalDateTime last = getLastRunAt();
        if (last == null || !LocalDateTime.now().isBefore(last.plusHours(getIntervalHours()))) {
            startScan(null, "định kỳ");
        }
    }

    /**
     * Quét ở luồng riêng. topicIds = null → mọi chủ đề bật autoScan; có danh sách → chỉ các chủ đề đó.
     * Trả false nếu đang có lượt quét khác.
     */
    public boolean startScan(List<Long> topicIds, String reason) {
        if (!running.compareAndSet(false, true)) return false;
        if (topicIds == null) saveSetting(KEY_LAST_RUN, LocalDateTime.now().toString());
        executor.submit(() -> {
            try {
                List<ContentTopic> topics = topicIds == null
                        ? topicRepository.findByAutoScanTrue()
                        : topicRepository.findAllById(topicIds);
                progressTotal = topics.size();
                progressDone = 0;
                log.info("[ContentHub] Bắt đầu quét {} chủ đề ({})", topics.size(), reason);
                int totalNew = 0;
                for (int i = 0; i < topics.size(); i++) {
                    totalNew += scanTopic(topics.get(i));
                    progressDone = i + 1;
                    if (i < topics.size() - 1) Thread.sleep(PAUSE_BETWEEN_TOPICS_MS);
                }
                int pruned = articleRepository.deleteStaleBefore(LocalDateTime.now().minusDays(7));
                log.info("[ContentHub] Xong: {} bài mới{}", totalNew, pruned > 0 ? ", dọn " + pruned + " bài cũ" : "");
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
            } catch (Exception e) {
                log.error("[ContentHub] Lỗi lượt quét: {}", e.getMessage(), e);
            } finally {
                currentTopic = null;
                running.set(false);
            }
        });
        return true;
    }

    // ───────────────────────── Quét 1 chủ đề ─────────────────────────
    record RawItem(String url, String title, String sapo, String cover, String publisher,
                   String kind, LocalDateTime publishedAt, Set<String> tokens) {}

    int scanTopic(ContentTopic topic) {
        currentTopic = topic.getName();
        List<RawItem> raw = new ArrayList<>();
        List<String> errors = new ArrayList<>();
        int sourceCount = 0;

        for (String kw : lines(topic.getKeywords())) {
            sourceCount++;
            String feed = "https://news.google.com/rss/search?q="
                    + URLEncoder.encode(kw + " when:1d", StandardCharsets.UTF_8)
                    + "&hl=vi&gl=VN&ceid=VN:vi";
            fetchFeed("/api/parse-rss-feed", feed, "GOOGLE_NEWS", raw, errors, "Từ khóa \"" + kw + "\"");
        }
        for (String url : lines(topic.getFeedUrls())) {
            sourceCount++;
            String kind = looksLikeRss(url) ? "RSS" : "CATEGORY";
            fetchFeed("/api/news-radar/scrape-stream", url, kind, raw, errors, url);
        }

        int added = 0;
        try {
            List<RawItem> fresh = raw.stream()
                    .filter(it -> it.publishedAt() == null
                            || Duration.between(it.publishedAt(), LocalDateTime.now()).toHours() <= MAX_AGE_HOURS)
                    .toList();
            List<List<RawItem>> clusters = clusterByStory(fresh);

            List<Set<String>> recentTitles = articleRepository
                    .findRecentTitles(topic.getId(), LocalDateTime.now().minusDays(3)).stream()
                    .map(ContentHubService::tokens).toList();

            Map<String, ContentArticle> toSave = new LinkedHashMap<>();
            for (List<RawItem> cluster : clusters) {
                RawItem best = pickBest(cluster);
                if (best.tokens().size() >= 3 && recentTitles.stream().anyMatch(t -> jaccard(t, best.tokens()) >= 0.6)) {
                    continue; // sự kiện này đã có trong kho (link khác) trong 3 ngày gần đây
                }
                String hash = sha1(best.url());
                if (toSave.containsKey(hash)) continue;
                long distinctPublishers = cluster.stream().map(RawItem::publisher).filter(Objects::nonNull)
                        .map(String::toLowerCase).distinct().count();
                int coverage = (int) Math.max(1, distinctPublishers);
                toSave.put(hash, ContentArticle.builder()
                        .topicId(topic.getId())
                        .topicName(topic.getName())
                        .url(trim(best.url(), 1500))
                        .urlHash(hash)
                        .title(trim(best.title(), 500))
                        .sapo(best.sapo())
                        .coverImage(trim(best.cover(), 1500))
                        .publisher(trim(best.publisher(), 200))
                        .sourceKind(best.kind())
                        .publishedAt(best.publishedAt())
                        .coverage(coverage)
                        .hotScore(score(best, coverage))
                        .status("NEW")
                        .build());
            }
            if (!toSave.isEmpty()) {
                Set<String> existing = articleRepository.findExistingHashes(topic.getId(), toSave.keySet());
                for (Map.Entry<String, ContentArticle> e : toSave.entrySet()) {
                    if (existing.contains(e.getKey())) continue;
                    articleRepository.save(e.getValue());
                    added++;
                }
            }
        } catch (Exception e) {
            errors.add("Lỗi lưu bài: " + e.getMessage());
            log.warn("[ContentHub] {} lỗi lưu: {}", topic.getName(), e.getMessage());
        }

        String status = errors.isEmpty() ? "OK" : (errors.size() >= sourceCount ? "ERROR" : "PARTIAL");
        if (sourceCount == 0) {
            status = "ERROR";
            errors.add("Chủ đề chưa có từ khóa hay link nguồn nào.");
        }
        markTopic(topic.getId(), status, errors.isEmpty() ? null : String.join(" | ", errors), added);
        log.info("[ContentHub] {}: {} bài thô, {} bài mới ({})", topic.getName(), raw.size(), added, status);
        return added;
    }

    @SuppressWarnings("unchecked")
    private void fetchFeed(String path, String url, String kind, List<RawItem> out, List<String> errors, String label) {
        try {
            Map<String, Object> body = new HashMap<>();
            body.put("url", url);
            body.put("limit", ITEMS_PER_FEED);
            Map<String, Object> resp = WorkerRetryHelper.postWithConnectionRetry(
                    restTemplate, LocalServices.WORKER_BASE + path, body, Map.class);
            if (resp == null || !Boolean.TRUE.equals(resp.get("success"))) {
                errors.add(label + ": " + (resp != null && resp.get("error") != null ? resp.get("error") : "không đọc được"));
                return;
            }
            Object items = resp.get("items");
            if (!(items instanceof List<?> list)) return;
            for (Object o : list) {
                if (!(o instanceof Map<?, ?> m)) continue;
                String link = str(m.get("url"));
                if (link == null) link = str(m.get("link"));
                if (link == null || !link.startsWith("http")) continue;
                String title = str(m.get("title"));
                if (title == null || title.equals(link)) continue;
                String publisher = str(m.get("source"));
                if ("GOOGLE_NEWS".equals(kind)) {
                    // Google News: tiêu đề dạng "Tiêu đề bài - Tên báo"
                    int cut = title.lastIndexOf(" - ");
                    if (cut > 10) {
                        publisher = title.substring(cut + 3).trim();
                        title = title.substring(0, cut).trim();
                    }
                } else if (publisher == null) {
                    publisher = hostOf(link);
                }
                String sapo = str(m.get("sapo"));
                if (sapo != null && "GOOGLE_NEWS".equals(kind)) sapo = null; // mô tả Google News chỉ lặp lại tiêu đề
                out.add(new RawItem(link, title, sapo, str(m.get("coverImage")), publisher, kind,
                        parseDate(str(m.get("publishedTime"))), tokens(title)));
            }
        } catch (Exception e) {
            errors.add(label + ": " + e.getMessage());
        }
    }

    // ───────────────────────── Gộp sự kiện & chấm điểm ─────────────────────────
    private static List<List<RawItem>> clusterByStory(List<RawItem> items) {
        List<List<RawItem>> clusters = new ArrayList<>();
        for (RawItem it : items) {
            List<RawItem> home = null;
            if (it.tokens().size() >= 3) {
                for (List<RawItem> c : clusters) {
                    if (jaccard(c.get(0).tokens(), it.tokens()) >= 0.5) {
                        home = c;
                        break;
                    }
                }
            }
            if (home == null) {
                home = new ArrayList<>();
                clusters.add(home);
            }
            home.add(it);
        }
        return clusters;
    }

    /** Ưu tiên link báo gốc (không phải link chuyển hướng Google News), có ảnh, có sapo. */
    private static RawItem pickBest(List<RawItem> cluster) {
        return cluster.stream().max(Comparator
                .comparingInt((RawItem r) -> "GOOGLE_NEWS".equals(r.kind()) ? 0 : 1)
                .thenComparingInt(r -> r.cover() != null && !r.cover().isBlank() ? 1 : 0)
                .thenComparingInt(r -> r.sapo() != null ? r.sapo().length() : 0)).orElse(cluster.get(0));
    }

    static int score(RawItem it, int coverage) {
        int recency;
        if (it.publishedAt() == null) {
            recency = 15;
        } else {
            long hours = Math.max(0, Duration.between(it.publishedAt(), LocalDateTime.now()).toHours());
            recency = (int) Math.max(0, 40 - hours * 2);
        }
        int coverageScore = Math.min(coverage - 1, 6) * 10;
        String text = (it.title() == null ? "" : it.title()) + " " + (it.sapo() == null ? "" : it.sapo());
        int viralHits = 0;
        var m = VIRAL_WORDS.matcher(text);
        while (m.find() && viralHits < 2) viralHits++;
        int media = it.cover() != null && !it.cover().isBlank() ? 5 : 0;
        int direct = "GOOGLE_NEWS".equals(it.kind()) ? 0 : 5;
        return Math.min(100, recency + coverageScore + viralHits * 10 + media + direct);
    }

    static Set<String> tokens(String title) {
        if (title == null) return Set.of();
        String norm = title.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}\\s]", " ");
        Set<String> out = new HashSet<>();
        for (String w : norm.split("\\s+")) {
            if (w.length() >= 2) out.add(w);
        }
        return out;
    }

    static double jaccard(Set<String> a, Set<String> b) {
        if (a.isEmpty() || b.isEmpty()) return 0;
        int inter = 0;
        for (String x : a) if (b.contains(x)) inter++;
        return (double) inter / (a.size() + b.size() - inter);
    }

    // ───────────────────────── Tiện ích ─────────────────────────
    static LocalDateTime parseDate(String s) {
        if (s == null || s.isBlank()) return null;
        String v = s.trim();
        try {
            return ZonedDateTime.parse(v, DateTimeFormatter.RFC_1123_DATE_TIME).withZoneSameInstant(VN).toLocalDateTime();
        } catch (Exception ignored) { }
        try {
            return ZonedDateTime.parse(v).withZoneSameInstant(VN).toLocalDateTime();
        } catch (Exception ignored) { }
        try {
            return LocalDateTime.parse(v.length() > 19 ? v.substring(0, 19) : v);
        } catch (Exception ignored) { }
        return null;
    }

    private static boolean looksLikeRss(String url) {
        String u = url.toLowerCase(Locale.ROOT);
        return u.contains("/rss") || u.endsWith(".rss") || u.endsWith(".xml") || u.contains("rss.") || u.contains("feed");
    }

    public static List<String> lines(String text) {
        if (text == null) return List.of();
        return Arrays.stream(text.split("\\r?\\n")).map(String::trim).filter(s -> !s.isEmpty()).distinct().toList();
    }

    private static String hostOf(String url) {
        try {
            String h = URI.create(url).getHost();
            return h == null ? null : h.replaceFirst("^www\\.", "");
        } catch (Exception e) {
            return null;
        }
    }

    private static String sha1(String s) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-1").digest(s.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (byte b : d) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) {
            return Integer.toHexString(s.hashCode());
        }
    }

    private static String str(Object o) {
        if (o == null) return null;
        String s = o.toString().trim();
        return s.isEmpty() ? null : s;
    }

    private static String trim(String s, int max) {
        return s == null || s.length() <= max ? s : s.substring(0, max);
    }

    private void markTopic(Long id, String status, String error, int newCount) {
        topicRepository.findById(id).ifPresent(t -> {
            t.setLastScannedAt(LocalDateTime.now());
            t.setLastScanStatus(status);
            t.setLastScanError(trim(error, 1000));
            t.setLastNewCount(newCount);
            topicRepository.save(t);
        });
    }

    private String getSetting(String key, String def) {
        return appSettingRepository.findById(key).map(AppSetting::getValue).orElse(def);
    }

    private void saveSetting(String key, String value) {
        appSettingRepository.save(new AppSetting(key, value));
    }
}
