package com.autopost.saas.service;

import com.autopost.saas.controller.VideoToolController;
import com.autopost.saas.entity.AppSetting;
import com.autopost.saas.entity.ContentLane;
import com.autopost.saas.entity.ViralInboxItem;
import com.autopost.saas.entity.ViralSource;
import com.autopost.saas.repository.AppSettingRepository;
import com.autopost.saas.repository.ContentLaneRepository;
import com.autopost.saas.repository.ViralInboxItemRepository;
import com.autopost.saas.repository.ViralSourceRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Quét tự động toàn bộ Kho Nguồn của trang Săn bài Viral: lần lượt cào từng Fanpage/Group (dùng lại
 * endpoint hunt-facebook-group để có sẵn chọn cookie + lọc bài đã đăng), bài mới chưa đăng và chưa có
 * trong hộp thì lưu vào viral_inbox_items (trạng thái NEW) chờ người dùng duyệt — KHÔNG tự đưa vào Hàng đợi.
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class ViralSourceScanService {

    public static final String KEY_ENABLED = "viral_auto_scan_enabled";
    public static final String KEY_INTERVAL_HOURS = "viral_auto_scan_interval_hours";
    public static final String KEY_LAST_RUN = "viral_auto_scan_last_run";
    private static final int DEFAULT_INTERVAL_HOURS = 3;
    private static final int SCAN_LIMIT_PER_SOURCE = 20;
    // Nghỉ giữa 2 nguồn để không mở trình duyệt liên tục vào Facebook
    private static final long PAUSE_BETWEEN_SOURCES_MS = 20_000;

    private final ViralSourceRepository sourceRepository;
    private final ContentLaneRepository laneRepository;
    private final ViralInboxItemRepository inboxRepository;
    private final AppSettingRepository appSettingRepository;
    private final VideoToolController videoToolController;
    private final RedditService redditService;
    private final RssFeedService rssFeedService;
    private final ImageCacheService imageCacheService;
    private final ArticleExtractorService articleExtractor;
    private final GoogleTrendsService googleTrendsService;
    private final ObjectMapper objectMapper = new ObjectMapper();

    private final ExecutorService scanExecutor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "viral-source-scan");
        t.setDaemon(true);
        return t;
    });
    private final AtomicBoolean running = new AtomicBoolean(false);
    private volatile String currentSourceName;

    // ── Vòng quét báo nhanh: RSS báo + tin theo từ khoá, chạy riêng mỗi ~10 phút (FB/Threads vẫn theo lịch tuyến) ──
    public static final String KEY_NEWS_FAST = "viral_news_fast_scan_enabled";
    private static final String KEY_LANE_KW_DONE = "viral_lane_keyword_sources";
    private static final int NEWS_SEARCH_MAX_AGE_DAYS = 3;
    private final ExecutorService newsExecutor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "viral-news-fast");
        t.setDaemon(true);
        return t;
    });
    private final AtomicBoolean newsRunning = new AtomicBoolean(false);
    /**
     * Mỗi báo (host) được gọi thưa: cách nhau ≥ 4s giữa 2 mục cùng báo, và khi báo không phản hồi (timeout / từ chối
     * kết nối — thường do tường lửa chống gọi dồn) thì cho cả báo nghỉ 30 phút thay vì gọi tiếp từng mục.
     */
    private static final long HOST_GAP_MS = 4000;
    private static final long HOST_COOLDOWN_MS = 30 * 60_000L;
    private final Map<String, Long> hostLastHit = new java.util.concurrent.ConcurrentHashMap<>();
    private final Map<String, Long> hostCooldownUntil = new java.util.concurrent.ConcurrentHashMap<>();

    static String hostOf(String url) {
        try {
            String h = java.net.URI.create(url.trim()).getHost();
            return h == null ? "" : h.toLowerCase(Locale.ROOT).replaceFirst("^www\\.", "");
        } catch (Exception e) {
            return "";
        }
    }

    /** Lỗi tạm thời (mạng chập chờn, worker bận) — tự thử lại lượt sau, không coi là nguồn hỏng. */
    static boolean isTransientError(Throwable e) {
        for (Throwable t = e; t != null; t = t.getCause()) {
            if (t instanceof java.net.http.HttpTimeoutException || t instanceof java.net.ConnectException
                    || t instanceof java.net.SocketTimeoutException || t instanceof java.net.UnknownHostException) return true;
        }
        return isTransientMessage(e.getMessage());
    }

    static boolean isTransientMessage(String m) {
        if (m == null) return false;
        String x = m.toLowerCase(Locale.ROOT);
        return x.contains("timed out") || x.contains("timeout") || x.contains("connection reset")
                || x.contains("connection refused") || x.contains("i/o error") || x.contains("worker không phản hồi");
    }

    private static String nowPlusText(long ms) {
        return LocalDateTime.now().plusNanos(ms * 1_000_000).format(java.time.format.DateTimeFormatter.ofPattern("HH:mm"));
    }

    /** Hai vòng quét (tuyến + báo nhanh) cùng ghi hộp bài → khoá để không lưu trùng 1 link. */
    private final Object inboxLock = new Object();

    public boolean isNewsFastEnabled() {
        return !"false".equals(getSetting(KEY_NEWS_FAST, "true"));
    }

    /** Nguồn báo đọc thẳng (RSS báo, tin theo từ khoá) — không gồm feed mạng xã hội qua RSSHub. */
    private static boolean isNewsSource(ViralSource s) {
        return "NEWS_SEARCH".equals(s.getType()) || "GOOGLE_TRENDS".equals(s.getType())
                || ("RSS".equals(s.getType()) && !RssFeedService.isRssHub(s.getUrl()));
    }

    /** Gọi từ scheduler mỗi 10 phút: quét mọi nguồn báo đang bật, chỉ tải feed nào có bài mới. */
    public void runNewsFast() {
        if (!isNewsFastEnabled() || !newsRunning.compareAndSet(false, true)) return;
        newsExecutor.submit(() -> {
            try {
                ensureLaneKeywordSources();
                ensureGoogleTrendsSource();
                Map<Long, ContentLane> lanes = lanesById();
                boolean global = isEnabled();
                List<ViralSource> sources = sourceRepository.findByAutoScanTrue().stream()
                        .filter(ViralSourceScanService::isNewsSource)
                        .filter(src -> {
                            ContentLane l = src.getLaneId() == null ? null : lanes.get(src.getLaneId());
                            // Xu hướng Google không thuộc tuyến nào nhưng luôn quét (khách tắt thì tắt "tự quét" của nguồn)
                            if (l == null) return global || "GOOGLE_TRENDS".equals(src.getType());
                            return Boolean.TRUE.equals(l.getAutoScan());
                        })
                        .toList();
                int totalNew = 0;
                long t0 = System.currentTimeMillis();
                // Xen kẽ theo báo (A1, B1, C1, A2, B2…) để không dồn nhiều mục cùng 1 báo liền nhau
                Map<String, java.util.ArrayDeque<ViralSource>> byHost = new LinkedHashMap<>();
                for (ViralSource src : sources) byHost.computeIfAbsent(hostOf(src.getUrl()), k -> new java.util.ArrayDeque<>()).add(src);
                List<ViralSource> ordered = new ArrayList<>();
                while (byHost.values().stream().anyMatch(q -> !q.isEmpty())) {
                    for (java.util.ArrayDeque<ViralSource> q : byHost.values()) if (!q.isEmpty()) ordered.add(q.poll());
                }
                for (ViralSource src : ordered) {
                    String host = hostOf(src.getUrl());
                    Long until = hostCooldownUntil.get(host);
                    if (until != null && until > System.currentTimeMillis()) continue; // báo đang nghỉ → để nguyên trạng thái "tạm hoãn"
                    Long last = hostLastHit.get(host);
                    long wait = last == null ? 0 : HOST_GAP_MS - (System.currentTimeMillis() - last);
                    if (wait > 0) Thread.sleep(wait);
                    hostLastHit.put(host, System.currentTimeMillis());
                    totalNew += scanOne(src, true);
                    Thread.sleep(300);
                }
                if (totalNew > 0) log.info("[NewsFast] {} nguồn báo, {} bài mới ({}s)", sources.size(), totalNew, (System.currentTimeMillis() - t0) / 1000);
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
            } catch (Exception e) {
                log.warn("[NewsFast] Lỗi lượt quét: {}", e.getMessage());
            } finally {
                newsRunning.set(false);
            }
        });
    }

    /** Nguồn "Xu hướng Google VN" (bài báo của các từ khoá người Việt đang tìm nhiều nhất) — tạo 1 lần. */
    private void ensureGoogleTrendsSource() {
        String key = "viral_google_trends_source_added";
        if ("true".equals(getSetting(key, "false"))) return;
        if (sourceRepository.findByUrl(GoogleTrendsService.FEED_URL).isEmpty()) {
            sourceRepository.save(ViralSource.builder()
                    .name("Xu hướng Google VN")
                    .url(GoogleTrendsService.FEED_URL)
                    .type("GOOGLE_TRENDS")
                    .description("Bài báo của các từ khoá người Việt đang tìm nhiều nhất")
                    .autoScan(true)
                    .build());
            log.info("[NewsFast] Thêm nguồn Xu hướng Google VN");
        }
        saveSetting(key, "true");
    }

    /**
     * Mỗi từ khoá của tuyến → 1 nguồn "Tin: từ khoá" (tin mọi báo, kể cả báo chưa có trong tuyến).
     * Tạo 1 lần cho mỗi cặp tuyến + từ khoá: khách xoá nguồn đó thì không tạo lại.
     */
    private void ensureLaneKeywordSources() {
        Set<String> done = new HashSet<>(Arrays.asList(getSetting(KEY_LANE_KW_DONE, "").split("\n")));
        boolean changed = false;
        for (ContentLane lane : laneRepository.findAll()) {
            if (lane.getKeywords() == null || !Boolean.TRUE.equals(lane.getAutoScan())) continue;
            for (String raw : lane.getKeywords().split("[\n,;]")) {
                String kw = raw.trim();
                if (kw.length() < 2 || kw.length() > 60) continue;
                String mark = lane.getId() + "|" + kw.toLowerCase(Locale.ROOT);
                if (done.contains(mark)) continue;
                String url = RssFeedService.newsSearchUrl(kw);
                if (sourceRepository.findByUrl(url).isEmpty()) {
                    sourceRepository.save(ViralSource.builder()
                            .name("Tin: " + kw)
                            .url(url)
                            .type("NEWS_SEARCH")
                            .description("Tin mọi báo theo từ khoá tuyến")
                            .autoScan(true)
                            .laneId(lane.getId())
                            .build());
                    log.info("[NewsFast] Tuyến {}: thêm nguồn tin theo từ khoá \"{}\"", lane.getName(), kw);
                }
                done.add(mark);
                changed = true;
            }
        }
        if (changed) {
            done.remove("");
            saveSetting(KEY_LANE_KW_DONE, String.join("\n", done));
        }
    }

    // ── Cài đặt ──
    public boolean isEnabled() {
        return "true".equals(getSetting(KEY_ENABLED, "false"));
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

    public LocalDateTime getNextRunAt() {
        if (!isEnabled()) return null;
        LocalDateTime last = getLastRunAt();
        return last == null ? LocalDateTime.now() : last.plusHours(getIntervalHours());
    }

    public void updateSettings(Boolean enabled, Integer intervalHours) {
        if (enabled != null) {
            boolean wasEnabled = isEnabled();
            saveSetting(KEY_ENABLED, String.valueOf(enabled));
            // Vừa bật: đếm lại từ bây giờ, lần quét đầu sau đúng 1 chu kỳ (muốn quét liền thì bấm "Quét tất cả ngay")
            if (enabled && !wasEnabled) saveSetting(KEY_LAST_RUN, LocalDateTime.now().toString());
        }
        if (intervalHours != null && intervalHours >= 1) saveSetting(KEY_INTERVAL_HOURS, String.valueOf(intervalHours));
    }

    public Map<String, Object> getStatus() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("enabled", isEnabled());
        m.put("intervalHours", getIntervalHours());
        m.put("lastRunAt", fmt(getLastRunAt()));
        m.put("nextRunAt", fmt(getNextRunAt()));
        m.put("running", running.get());
        m.put("currentSource", running.get() ? currentSourceName : null);
        m.put("newCount", inboxRepository.countByStatus("NEW"));
        return m;
    }

    /**
     * Gọi từ scheduler: tới hẹn thì quét. Lịch chung quét các nguồn không thuộc tuyến có lịch riêng;
     * tuyến có lịch riêng (scanIntervalHours) được quét theo hẹn của chính nó; tuyến tắt tự quét bị bỏ qua.
     */
    public void runIfDue() {
        if (running.get()) return;
        Map<Long, ContentLane> lanes = lanesById();
        if (isEnabled()) {
            LocalDateTime next = getNextRunAt();
            if (next != null && !LocalDateTime.now().isBefore(next)) {
                saveSetting(KEY_LAST_RUN, LocalDateTime.now().toString());
                List<ViralSource> global = sourceRepository.findByAutoScanTrue().stream()
                        .filter(src -> {
                            ContentLane l = src.getLaneId() == null ? null : lanes.get(src.getLaneId());
                            return l == null || (Boolean.TRUE.equals(l.getAutoScan()) && l.getScanIntervalHours() == null);
                        })
                        .toList();
                startScan(global, "định kỳ", null);
                return;
            }
        }
        for (ContentLane lane : lanes.values()) {
            if (!Boolean.TRUE.equals(lane.getAutoScan()) || lane.getScanIntervalHours() == null) continue;
            LocalDateTime last = lane.getLastScanAt();
            if (last == null || !LocalDateTime.now().isBefore(last.plusHours(Math.max(1, lane.getScanIntervalHours())))) {
                startScanLane(lane, "định kỳ tuyến");
                return; // mỗi lượt 1 tuyến, tuyến khác tới hẹn thì nhịp sau (5 phút) chạy tiếp
            }
        }
    }

    /** "Quét tất cả ngay": mọi nguồn bật tự quét, trừ nguồn thuộc tuyến đang tắt. Trả false nếu đang có lượt khác. */
    public boolean startScanAll(String reason) {
        Map<Long, ContentLane> lanes = lanesById();
        List<ViralSource> sources = sourceRepository.findByAutoScanTrue().stream()
                .filter(src -> {
                    ContentLane l = src.getLaneId() == null ? null : lanes.get(src.getLaneId());
                    return l == null || Boolean.TRUE.equals(l.getAutoScan());
                })
                .toList();
        boolean started = startScan(sources, reason, null);
        if (started) saveSetting(KEY_LAST_RUN, LocalDateTime.now().toString());
        return started;
    }

    /** Quét toàn bộ nguồn (bật tự quét) của 1 tuyến. Trả false nếu đang có lượt khác chạy. */
    public boolean startScanLane(ContentLane lane, String reason) {
        List<ViralSource> sources = sourceRepository.findByLaneId(lane.getId()).stream()
                .filter(src -> Boolean.TRUE.equals(src.getAutoScan()))
                .toList();
        Long laneId = lane.getId();
        boolean started = startScan(sources, reason + " · " + lane.getName(), () ->
                laneRepository.findById(laneId).ifPresent(l -> {
                    l.setLastScanAt(LocalDateTime.now());
                    laneRepository.save(l);
                }));
        if (started) {
            // Ghi mốc ngay khi bắt đầu để scheduler không gọi lại tuyến này trong lúc đang quét
            lane.setLastScanAt(LocalDateTime.now());
            laneRepository.save(lane);
        }
        return started;
    }

    private boolean startScan(List<ViralSource> sources, String reason, Runnable afterDone) {
        if (!running.compareAndSet(false, true)) return false;
        scanExecutor.submit(() -> {
            try {
                log.info("[ViralScan] Bắt đầu quét {} nguồn ({})", sources.size(), reason);
                int totalNew = 0;
                for (int i = 0; i < sources.size(); i++) {
                    totalNew += scanOne(sources.get(i));
                    // Nghỉ giữa các nguồn Facebook cho đỡ bị chặn; RSS báo đọc thẳng, không cần chờ
                    if (i < sources.size() - 1) Thread.sleep("RSS".equals(sources.get(i).getType()) || "NEWS_SEARCH".equals(sources.get(i).getType()) ? 1_000 : PAUSE_BETWEEN_SOURCES_MS);
                }
                int pruned = inboxRepository.deleteOlderThan(LocalDateTime.now().minusDays(14));
                imageCacheService.pruneOlderThanDays(16);
                log.info("[ViralScan] Xong: {} bài mới vào hộp duyệt{}", totalNew, pruned > 0 ? ", dọn " + pruned + " bài cũ >14 ngày" : "");
                if (afterDone != null) afterDone.run();
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
            } catch (Exception e) {
                log.error("[ViralScan] Lỗi lượt quét: {}", e.getMessage(), e);
            } finally {
                currentSourceName = null;
                running.set(false);
            }
        });
        return true;
    }

    private Map<Long, ContentLane> lanesById() {
        Map<Long, ContentLane> m = new LinkedHashMap<>();
        laneRepository.findAllByOrderBySortOrderAscIdAsc().forEach(l -> m.put(l.getId(), l));
        return m;
    }

    public boolean isRunning() {
        return running.get();
    }

    @SuppressWarnings("unchecked")
    /** Quét ngay 1 nguồn (nút "Cào ngay" của nguồn Reddit); trả số bài mới, -1 nếu đang có lượt quét khác. */
    public int scanSourceNow(ViralSource source) {
        if (!running.compareAndSet(false, true)) return -1;
        try {
            return scanOne(source);
        } finally {
            running.set(false);
            currentSourceName = null;
        }
    }

    private int scanOne(ViralSource source) {
        return scanOne(source, false);
    }

    private int scanOne(ViralSource source, boolean conditional) {
        if (!conditional) currentSourceName = source.getName();
        int added = 0;
        try {
            List<Map<String, Object>> items;
            if ("REDDIT".equals(source.getType())) {
                items = redditService.fetchPosts(source.getUrl(), SCAN_LIMIT_PER_SOURCE);
            } else if ("GOOGLE_TRENDS".equals(source.getType())) {
                items = googleTrendsService.articles();
            } else if ("RSS".equals(source.getType()) || "NEWS_SEARCH".equals(source.getType())) {
                items = conditional
                        ? rssFeedService.fetchIfChanged(source.getUrl(), SCAN_LIMIT_PER_SOURCE)
                        : rssFeedService.fetch(source.getUrl(), SCAN_LIMIT_PER_SOURCE);
                // Tin theo từ khoá (Bing) hay lẫn bài cũ vài tháng → chỉ lấy bài 3 ngày gần đây
                if ("NEWS_SEARCH".equals(source.getType())) {
                    LocalDateTime cutoff = LocalDateTime.now().minusDays(NEWS_SEARCH_MAX_AGE_DAYS);
                    items = items.stream().filter(it -> {
                        try { return it.get("postedAt") == null || !LocalDateTime.parse(it.get("postedAt").toString().substring(0, 16)).isBefore(cutoff); }
                        catch (Exception e) { return true; }
                    }).toList();
                }
            } else if ("THREADS".equals(source.getType())) {
                // Threads: worker mở trang @tài khoản / trang tìm kiếm (không cần nick)
                Map<String, Object> req = new HashMap<>();
                req.put("targetUrl", source.getUrl());
                req.put("limit", SCAN_LIMIT_PER_SOURCE);
                req.put("sortViral", false);
                ResponseEntity<Map<String, Object>> resp = videoToolController.huntThreads(req);
                Map<String, Object> body = resp.getBody();
                if (body == null || !Boolean.TRUE.equals(body.get("success"))) {
                    String err = body != null && body.get("error") != null ? body.get("error").toString() : "Worker không phản hồi";
                    markSource(source, isTransientMessage(err) ? "RETRY" : "ERROR", isTransientMessage(err) ? "Worker bận / quá thời gian — tự thử lại lượt quét sau. (" + firstLine(err) + ")" : err, 0);
                    return 0;
                }
                List<Map<String, Object>> raw = body.get("items") instanceof List<?> l ? (List<Map<String, Object>>) l : List.of();
                items = new ArrayList<>();
                for (Map<String, Object> r : raw) {
                    Map<String, Object> it = new HashMap<>(r);
                    if (r.get("mediaUrls") instanceof List<?> mu && !mu.isEmpty()) {
                        it.put("images", mu);
                        it.put("previewCover", mu.get(0));
                    }
                    if (r.get("publishedAt") != null) it.put("postedAt", r.get("publishedAt"));
                    it.put("kind", "THREADS");
                    items.add(it);
                }
            } else {
                Map<String, Object> req = new HashMap<>();
                req.put("groupUrl", source.getUrl());
                req.put("limit", SCAN_LIMIT_PER_SOURCE);
                req.put("sortViral", true);
                req.put("minReactions", 0);
                ResponseEntity<Map<String, Object>> resp = videoToolController.huntFacebookGroup(req);
                Map<String, Object> body = resp.getBody();
                if (body == null || !Boolean.TRUE.equals(body.get("success"))) {
                    String err = body != null && body.get("error") != null ? body.get("error").toString() : "Worker không phản hồi";
                    boolean transientErr = isTransientMessage(err);
                    markSource(source, transientErr ? "RETRY" : "ERROR", transientErr ? "Worker bận / quá thời gian — tự thử lại lượt quét sau. (" + firstLine(err) + ")" : err, 0);
                    log.warn("[ViralScan] {} lỗi: {}", source.getName(), err);
                    return 0;
                }
                items = body.get("items") instanceof List<?> l ? (List<Map<String, Object>>) l : List.of();
            }
            List<Map<String, Object>> fresh = new ArrayList<>();
            for (Map<String, Object> it : items) {
                Object url = it.get("url");
                if (url == null || url.toString().isBlank() || Boolean.TRUE.equals(it.get("isAlreadyImported"))) continue;
                if (isJunk(it)) continue;
                fresh.add(it);
            }
            Set<String> urls = new HashSet<>();
            fresh.forEach(it -> urls.add(it.get("url").toString()));
            synchronized (inboxLock) {
            Set<String> existing = urls.isEmpty() ? Set.of() : inboxRepository.findExistingUrls(urls);
            for (Map<String, Object> it : fresh) {
                String url = it.get("url").toString();
                if (url.length() > 700) continue;
                if (existing.contains(url)) {
                    refreshImages(url, it);
                    continue;
                }
                Map<String, Object> payload = new HashMap<>(it);
                if (isNewsSource(source) && "NEWS".equals(String.valueOf(it.get("kind")))) enrichArticle(url, payload);
                cacheImages(payload);
                payload.put("sourceGroup", source.getName());
                inboxRepository.save(ViralInboxItem.builder()
                        .sourceId(source.getId())
                        .sourceName(source.getName())
                        .postUrl(url)
                        .payload(objectMapper.writeValueAsString(payload))
                        .viralScore(it.get("viralScore") instanceof Number n ? n.intValue() : 0)
                        .status("NEW")
                        .build());
                existing = new HashSet<>(existing);
                existing.add(url);
                added++;
            }
            }
            markSource(source, "OK", null, added);
            log.info("[ViralScan] {}: quét {} bài, {} bài mới", source.getName(), items.size(), added);
        } catch (Exception e) {
            if (isTransientError(e)) {
                String host = hostOf(source.getUrl());
                boolean isNews = isNewsSource(source);
                if (isNews && !host.isBlank()) hostCooldownUntil.put(host, System.currentTimeMillis() + HOST_COOLDOWN_MS);
                String msg = isNews
                        ? host + " không phản hồi (" + firstLine(e.getMessage()) + ") — tạm nghỉ, tự thử lại lúc " + nowPlusText(HOST_COOLDOWN_MS)
                        : "Mạng / worker chập chờn — tự thử lại lượt quét sau. (" + firstLine(e.getMessage()) + ")";
                markSource(source, "RETRY", msg, added);
                log.info("[ViralScan] {} tạm hoãn: {}", source.getName(), e.getMessage());
            } else {
                markSource(source, "ERROR", e.getMessage(), added);
                log.warn("[ViralScan] {} lỗi: {}", source.getName(), e.getMessage());
            }
        }
        return added;
    }

    /** Tin rác không đăng được cho tuyến nội dung: kết quả xổ số, soi cầu, lô đề… (báo nào cũng đăng hằng ngày). */
    private static final java.util.regex.Pattern JUNK = java.util.regex.Pattern.compile(
            "x[oổ] s[oố]|\\bxs(mb|mn|mt|kt|td)\\b|vietlott|soi c[aầ]u|l[oô] [dđ][eề]|d[uự] [dđ]o[aá]n x[oổ]|k[eế]t qu[aả] (power|mega)",
            java.util.regex.Pattern.CASE_INSENSITIVE | java.util.regex.Pattern.UNICODE_CASE);

    static boolean isJunk(Map<String, Object> it) {
        String head = (String.valueOf(it.getOrDefault("title", "")) + " " + String.valueOf(it.getOrDefault("url", "")).replace('-', ' ')
                + " " + firstChars(String.valueOf(it.getOrDefault("caption", "")), 200)).toLowerCase();
        return JUNK.matcher(head).find() || head.contains("xo so") || head.contains("xoso");
    }

    private static String firstChars(String s, int n) { return s.length() > n ? s.substring(0, n) : s; }

    /**
     * Bài báo mới: cào sẵn toàn văn + đủ ảnh trong bài (HTTP thường, không mở trình duyệt) → mở Studio là có ngay,
     * AI viết lại đủ ý. Không tách được (trang chặn / chỉ có video) thì để nguyên, Studio tự cào như cũ.
     */
    private void enrichArticle(String url, Map<String, Object> payload) {
        ArticleExtractorService.Article a = articleExtractor.extract(url);
        if (a == null) return;
        payload.put("content", a.content());
        if (!a.sapo().isBlank()) payload.put("sapo", a.sapo());
        if (a.title() != null && !a.title().isBlank()) payload.put("title", a.title());
        LinkedHashSet<String> imgs = new LinkedHashSet<>();
        if (payload.get("previewCover") instanceof String c && !c.isBlank()) imgs.add(c);
        if (a.cover() != null) imgs.add(a.cover());
        imgs.addAll(a.images());
        if (!imgs.isEmpty()) {
            List<String> list = new ArrayList<>(imgs);
            payload.put("images", list);
            payload.putIfAbsent("previewCover", list.get(0));
            payload.put("mediaCount", list.size());
            if ("ARTICLE".equals(payload.get("mediaType")) || payload.get("mediaType") == null) payload.put("mediaType", "ARTICLE");
        }
        payload.put("wordCount", a.words());
        payload.put("fullText", true);
    }

    /** Lưu ảnh bìa + tối đa 6 ảnh đầu về máy chủ (link FB/Threads hết hạn sau vài ngày). Trả true nếu có đổi. */
    @SuppressWarnings("unchecked")
    private boolean cacheImages(Map<String, Object> payload) {
        boolean changed = false;
        if (payload.get("images") instanceof List<?> imgs && !imgs.isEmpty()) {
            List<Object> out = new ArrayList<>();
            for (int i = 0; i < imgs.size(); i++) {
                Object o = imgs.get(i);
                String c = i < 6 && o instanceof String u ? imageCacheService.cache(u) : null;
                if (c != null && !c.equals(o)) changed = true;
                out.add(c != null ? c : o);
            }
            payload.put("images", out);
        }
        if (payload.get("previewCover") instanceof String cover) {
            String c = imageCacheService.cache(cover);
            if (!c.equals(cover)) {
                payload.put("previewCover", c);
                changed = true;
            }
        }
        return changed;
    }

    /** Bài đã có trong hộp mà ảnh chưa lưu (link cũ hết hạn) → lấy link ảnh mới của lần quét này rồi lưu. */
    private void refreshImages(String url, Map<String, Object> fresh) {
        try {
            ViralInboxItem item = inboxRepository.findByPostUrl(url).orElse(null);
            if (item == null || !"NEW".equals(item.getStatus())) return;
            Map<String, Object> old = objectMapper.readValue(item.getPayload() == null ? "{}" : item.getPayload(),
                    new com.fasterxml.jackson.core.type.TypeReference<Map<String, Object>>() {});
            Object cover = old.get("previewCover");
            if (cover instanceof String c && c.startsWith(ImageCacheService.PUBLIC_PREFIX)) return;
            Map<String, Object> next = new HashMap<>(fresh);
            if (!cacheImages(next)) return;
            if (next.get("images") != null) old.put("images", next.get("images"));
            if (next.get("previewCover") != null) old.put("previewCover", next.get("previewCover"));
            for (String k : List.of("reactions", "comments", "shares", "viralScore")) if (next.get(k) != null) old.put(k, next.get(k));
            item.setPayload(objectMapper.writeValueAsString(old));
            inboxRepository.save(item);
        } catch (Exception e) {
            log.debug("[ImageCache] Không làm mới ảnh {}: {}", url, e.getMessage());
        }
    }

    /** Lưu ảnh cho bài đang chờ trong hộp (ảnh còn hạn) — chạy nền, xếp hàng sau lượt quét nếu có. */
    public void cacheInboxImagesAsync() {
        scanExecutor.submit(() -> {
            int done = 0;
            for (ViralInboxItem it : inboxRepository.findByStatusOrderByFoundAtDesc("NEW")) {
                try {
                    Map<String, Object> payload = objectMapper.readValue(it.getPayload() == null ? "{}" : it.getPayload(),
                            new com.fasterxml.jackson.core.type.TypeReference<Map<String, Object>>() {});
                    if (cacheImages(payload)) {
                        it.setPayload(objectMapper.writeValueAsString(payload));
                        inboxRepository.save(it);
                        done++;
                    }
                } catch (Exception e) {
                    log.debug("[ImageCache] bỏ qua bài {}: {}", it.getId(), e.getMessage());
                }
            }
            log.info("[ImageCache] Đã lưu ảnh cho {} bài trong hộp", done);
        });
    }

    private static String firstLine(String m) {
        if (m == null) return "";
        String f = m.split("\\R", 2)[0].trim();
        return f.length() > 140 ? f.substring(0, 140) + "…" : f;
    }

    private void markSource(ViralSource source, String status, String error, int newCount) {
        sourceRepository.findById(source.getId()).ifPresent(s -> {
            s.setLastScannedAt(LocalDateTime.now());
            s.setLastScanStatus(status);
            s.setLastScanError(error != null && error.length() > 1000 ? error.substring(0, 1000) : error);
            s.setLastNewCount(newCount);
            sourceRepository.save(s);
        });
    }

    private String getSetting(String key, String def) {
        return appSettingRepository.findById(key).map(AppSetting::getValue).orElse(def);
    }

    private void saveSetting(String key, String value) {
        appSettingRepository.save(new AppSetting(key, value));
    }

    private static String fmt(LocalDateTime t) {
        return t == null ? null : t.format(DateTimeFormatter.ISO_LOCAL_DATE_TIME);
    }
}
