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
    /** Cào liên tục: tối đa số bài mỗi lượt (thường dừng sớm khi gặp bài đã lấy) + số bài cũ gửi kèm để nhận ra. */
    private static final int CONTINUOUS_LIMIT = 48;
    /** Lượt trước cách quá lâu (máy ngủ, tắt app) → quét lại sâu hơn để không sót bài ở giữa. */
    private static final int CONTINUOUS_DEEP_LIMIT = 100;
    /** Thấy lại ít nhất ngần này bài của lượt trước thì coi như đã nối liền, không sót. */
    private static final int KNOWN_HITS_TO_CONNECT = 3;
    private static final int KNOWN_POSTS_PER_SOURCE = 300;
    // Nghỉ giữa 2 nguồn Facebook/Threads liền nhau để không mở trình duyệt dồn dập vào FB (trước 20s)
    private static final long PAUSE_BETWEEN_SOURCES_MS = 8_000;
    /** Số báo (host) đọc song song; trong cùng 1 báo vẫn lần lượt + giãn HOST_GAP_MS. */
    private static final int NEWS_PARALLEL_HOSTS = 6;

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
    private final TikTokTagService tikTokTagService;
    private final InboxLiteCache inboxLiteCache;
    private final com.autopost.saas.repository.SocialAccountRepository socialAccountRepository;
    private final com.autopost.saas.repository.FacebookPageAccessRepository pageAccessRepository;
    private final org.springframework.context.ApplicationEventPublisher events;
    private final ObjectMapper objectMapper = new ObjectMapper();

    private static ExecutorService daemonPool(String name, int n) {
        java.util.concurrent.atomic.AtomicInteger seq = new java.util.concurrent.atomic.AtomicInteger();
        return Executors.newFixedThreadPool(n, r -> {
            Thread t = new Thread(r, name + "-" + seq.incrementAndGet());
            t.setDaemon(true);
            return t;
        });
    }

    /** Đọc nhiều báo cùng lúc (vòng tuyến + vòng báo nhanh dùng chung). */
    private final ExecutorService newsPool = daemonPool("viral-news", NEWS_PARALLEL_HOSTS);
    /** Tải toàn văn + lưu ảnh cho bài mới — chạy nền để vòng quét không phải chờ từng bài. */
    private final ExecutorService enrichPool = daemonPool("viral-enrich", 4);
    private final java.util.concurrent.atomic.AtomicInteger scanDone = new java.util.concurrent.atomic.AtomicInteger();
    private volatile int scanTotal;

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

    // ── Vòng quét fanpage/group mục tiêu: chạy riêng theo phút (vd 30'), không chờ lịch tuyến vài giờ ──
    public static final String KEY_TARGET_MINUTES = "viral_target_scan_minutes";
    /** Số nguồn quét cùng lúc trong vòng cào liên tục (máy mạnh thì tăng). */
    public static final String KEY_TARGET_PARALLEL = "viral_target_scan_parallel";
    public static final int MAX_TARGET_PARALLEL = 6;
    public static final String KEY_TARGET_LAST_RUN = "viral_target_scan_last_run";
    private final ExecutorService targetExecutor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "viral-target-scan");
        t.setDaemon(true);
        return t;
    });
    private final AtomicBoolean targetRunning = new AtomicBoolean(false);
    private volatile String targetCurrentSource;
    private volatile int targetTotal;
    /** Số nguồn phải chờ ở vòng gần nhất vì mọi nick đã đủ lượt trong giờ. */
    private volatile int targetWaiting;
    private final java.util.concurrent.atomic.AtomicInteger targetDone = new java.util.concurrent.atomic.AtomicInteger();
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

    // ── Công tắc của máy này + từ khoá Threads ──
    /** Tắt = máy này không tự lấy bài (mọi vòng tự động); cào bấm tay và lịch đăng bài vẫn chạy. */
    public static final String KEY_MACHINE_ENABLED = "viral_machine_scan_enabled";
    private static final int DEFAULT_TARGET_MINUTES = 15;
    static final int KEYWORD_MINUTES = 60;
    static final int DEFAULT_KEYWORD_MIN_LIKES = 100;
    private static final int KEYWORD_LIMIT = 60;
    private static final long KEYWORD_GAP_MS = 5_000;
    /** Hashtag TikTok: lượt đầu đọc sâu, các lượt sau chỉ cần phần mới (mỗi trang khoảng 20 clip). */
    private static final int TAG_FIRST_PAGES = 3;
    private static final int TAG_PAGES = 2;
    /** Hai từ khoá liền nhau cùng lỗi = bên đó đang chặn hoặc mất mạng → nghỉ riêng loại đó (Threads / TikTok), không gọi dồn. */
    private static final int KEYWORD_FAILS_TO_PAUSE = 2;
    private static final long KEYWORD_PAUSE_MS = 30 * 60_000L;
    /** Worker chỉ trả bài đăng trong 45 ngày; nhớ lâu hơn mức đó để bài đã bỏ qua không hiện lại. */
    private static final int KEYWORD_KEEP_DAYS = 50;
    private final ExecutorService keywordExecutor = daemonPool("viral-keyword", 1);
    private final AtomicBoolean keywordRunning = new AtomicBoolean(false);
    private final Map<String, Long> keywordPausedUntil = new java.util.concurrent.ConcurrentHashMap<>();

    public boolean isMachineEnabled() {
        return !"false".equals(getSetting(KEY_MACHINE_ENABLED, "true"));
    }

    /** Bật mà nhịp cào đang "Tắt" thì đặt nhịp mặc định, để một công tắc là đủ cho máy chạy. */
    public void updateMachineEnabled(boolean on) {
        saveSetting(KEY_MACHINE_ENABLED, String.valueOf(on));
        if (on && getTargetMinutes() <= 0) updateTargetMinutes(DEFAULT_TARGET_MINUTES);
    }

    static boolean isTikTokTag(ViralSource s) {
        return TikTokTagService.SOURCE_TYPE.equals(s.getType());
    }

    /** Nguồn tìm theo từ khoá Threads hoặc hashtag TikTok: đọc bằng HTTP thường, không cần nick, không mở trình duyệt. */
    static boolean isKeywordSource(ViralSource s) {
        return isTikTokTag(s) || "THREADS".equals(s.getType()) && s.getUrl() != null && s.getUrl().contains("/search?");
    }

    List<ViralSource> keywordSources() {
        return sourceRepository.findByContinuousTrue().stream().filter(ViralSourceScanService::isKeywordSource).toList();
    }

    private boolean keywordPaused(String type) {
        return System.currentTimeMillis() < keywordPausedUntil.getOrDefault(type, 0L);
    }

    private boolean keywordDue(ViralSource s, LocalDateTime now) {
        if (keywordPaused(s.getType())) return false;
        if (!backoff.errorRestOver(s.getId(), System.currentTimeMillis())) return false;
        return s.getLastScannedAt() == null
                || !now.isBefore(s.getLastScannedAt().plusNanos(backoff.targetDelayMs(s.getId(), KEYWORD_MINUTES) * 1_000_000));
    }

    /** Gọi từ scheduler mỗi phút: mỗi từ khoá 1 lần/giờ, lần lượt từng từ. */
    public void runKeywordsIfDue() {
        if (!isMachineEnabled() || getTargetMinutes() <= 0) return;
        LocalDateTime now = LocalDateTime.now();
        startKeywordScan(keywordSources().stream().filter(s -> keywordDue(s, now)).toList(), false);
    }

    /** Bấm "Cào ngay": tìm lại mọi từ khoá, không chờ hẹn. */
    public boolean startKeywordsNow() {
        keywordPausedUntil.clear();
        return startKeywordScan(keywordSources(), true);
    }

    private boolean startKeywordScan(List<ViralSource> sources, boolean byHand) {
        if (sources.isEmpty() || !keywordRunning.compareAndSet(false, true)) return false;
        keywordExecutor.submit(() -> {
            Map<String, Integer> failsByType = new HashMap<>();
            int added = 0;
            try {
                boolean first = true;
                for (ViralSource src : sources) {
                    if (keywordPaused(src.getType())) continue;
                    // TikTokTagService tự giãn từng lượt gọi, chỉ Threads cần nghỉ thêm
                    if (!first && !isTikTokTag(src)) Thread.sleep(KEYWORD_GAP_MS);
                    first = false;
                    added += scanOne(src);
                    boolean ok = sourceRepository.findById(src.getId()).map(s -> "OK".equals(s.getLastScanStatus())
                            // gõ sai hashtag là lỗi của riêng nguồn đó, không phải TikTok đang chặn
                            || (s.getLastScanError() != null && s.getLastScanError().startsWith(TikTokTagService.NO_TAG))).orElse(true);
                    int fails = ok ? 0 : failsByType.getOrDefault(src.getType(), 0) + 1;
                    failsByType.put(src.getType(), fails);
                    if (fails >= KEYWORD_FAILS_TO_PAUSE) {
                        keywordPausedUntil.put(src.getType(), System.currentTimeMillis() + KEYWORD_PAUSE_MS);
                        log.warn("[KeywordScan] {}: {} từ khoá liền nhau lỗi, nghỉ tới {}", src.getType(), fails, nowPlusText(KEYWORD_PAUSE_MS));
                    }
                }
                log.info("[KeywordScan] {} từ khoá{}, {} bài mới", sources.size(), byHand ? " (bấm tay)" : "", added);
                pruneInbox();
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
            } catch (Exception e) {
                log.warn("[KeywordScan] Lỗi lượt tìm: {}", e.getMessage());
            } finally {
                keywordRunning.set(false);
            }
        });
        return true;
    }

    // ── Ngó bài mới (page, group công khai): không cần nick, ra bài là lấy ngay ──
    static final int PEEK_MINUTES = 3;
    long peekGapMs = 2_500;
    private static final int PEEK_MAX_AGE_HOURS = 24;
    /** Chừng này page liền nhau bị Facebook chặn → nghỉ, trong lúc đó nick quét theo nhịp thường. */
    private static final int PEEK_BLOCKS_TO_PAUSE = 4;
    private static final long PEEK_PAUSE_MS = 30 * 60_000L;
    /** Page đang ngó được thì nick chỉ cần quét bù mỗi giờ (lấy bài đăng dồn trong vài phút, cập nhật số liệu). */
    static final int PEEKED_NICK_MINUTES = 60;
    /** Từ chừng này nguồn tới hẹn thì ngó hai luồng, để 100 page vẫn kịp vòng khoảng 3 phút. */
    private static final int PEEK_TWO_LANES_FROM = 20;

    /** okAt: lần ngó được gần nhất; newestAt: giờ đăng của bài mới nhất lúc đó. */
    private record Peek(long triedAt, long okAt, long newestAt, Set<String> seen) {}

    private final Map<Long, Peek> peeks = new java.util.concurrent.ConcurrentHashMap<>();
    /** Group đang đòi đăng nhập → riêng group đó nghỉ ngó tới giờ này (nick vẫn cào như thường). */
    private final Map<Long, Long> peekGroupRestUntil = new java.util.concurrent.ConcurrentHashMap<>();

    /** SKIPPED = riêng group này đòi đăng nhập, không nói lên điều gì về các nguồn khác. */
    enum PeekResult { OK, BLOCKED, SKIPPED }
    private final ExecutorService peekExecutor = daemonPool("viral-peek", 2);
    private final AtomicBoolean peekRunning = new AtomicBoolean(false);
    private volatile long peekPausedUntil;
    private volatile LocalDateTime peekAddedAt;

    /** Gọi từ scheduler: lần lượt các page/group tới hẹn; danh sách dài thì vòng tự dài ra chứ không gọi dồn. */
    public void runPeekIfDue() {
        long now = System.currentTimeMillis();
        if (!isMachineEnabled() || getTargetMinutes() <= 0 || now < peekPausedUntil) return;
        List<ViralSource> due = targetSources().stream().filter(ViralSourceScanService::isFacebookSource)
                .filter(s -> !peeks.containsKey(s.getId()) || now - peeks.get(s.getId()).triedAt() >= PEEK_MINUTES * 60_000L)
                .filter(s -> now >= peekGroupRestUntil.getOrDefault(s.getId(), 0L))
                .toList();
        if (due.isEmpty() || !peekRunning.compareAndSet(false, true)) return;
        int lanes = due.size() >= PEEK_TWO_LANES_FROM ? 2 : 1;
        java.util.concurrent.atomic.AtomicInteger next = new java.util.concurrent.atomic.AtomicInteger();
        java.util.concurrent.atomic.AtomicInteger blocked = new java.util.concurrent.atomic.AtomicInteger();
        java.util.concurrent.atomic.AtomicInteger open = new java.util.concurrent.atomic.AtomicInteger(lanes);
        for (int k = 0; k < lanes; k++) {
            peekExecutor.submit(() -> {
                try {
                    for (int i = next.getAndIncrement(); i < due.size() && isMachineEnabled(); i = next.getAndIncrement()) {
                        if (i >= lanes) Thread.sleep(peekGapMs);
                        if (blocked.get() >= PEEK_BLOCKS_TO_PAUSE) break;
                        PeekResult r = peekOne(due.get(i));
                        if (r == PeekResult.SKIPPED) continue;
                        if (r == PeekResult.OK) {
                            blocked.set(0);
                        } else if (blocked.incrementAndGet() == PEEK_BLOCKS_TO_PAUSE) {
                            peekPausedUntil = System.currentTimeMillis() + PEEK_PAUSE_MS;
                            log.warn("[Peek] {} page liền nhau bị chặn, nghỉ tới {}", PEEK_BLOCKS_TO_PAUSE, nowPlusText(PEEK_PAUSE_MS));
                            break;
                        }
                    }
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                } catch (Exception e) {
                    log.warn("[Peek] Lỗi vòng ngó: {}", e.getMessage());
                } finally {
                    if (open.decrementAndGet() == 0) peekRunning.set(false);
                }
            });
        }
    }

    /**
     * BLOCKED = page bị chặn / mất mạng. Facebook hay đòi đăng nhập với group trong khi page vẫn xem được,
     * nên group bị chặn là SKIPPED: không được làm cả vòng phải nghỉ.
     */
    @SuppressWarnings("unchecked")
    PeekResult peekOne(ViralSource source) {
        long now = System.currentTimeMillis();
        Peek old = peeks.get(source.getId());
        Set<String> seen = old == null ? Set.of() : old.seen();
        Map<String, Object> r = videoToolController.peekFacebook(source.getUrl());
        if (!Boolean.TRUE.equals(r.get("success"))) {
            peeks.put(source.getId(), new Peek(now, old == null ? 0 : old.okAt(), old == null ? 0 : old.newestAt(), seen));
            if (!Boolean.TRUE.equals(r.get("blocked"))) return PeekResult.OK;
            if (!"GROUP".equals(source.getType())) return PeekResult.BLOCKED;
            peekGroupRestUntil.put(source.getId(), now + PEEK_PAUSE_MS);
            return PeekResult.SKIPPED;
        }
        List<Map<String, Object>> fresh = new ArrayList<>();
        Set<String> ids = new HashSet<>(seen);
        long newest = 0;
        for (Map<String, Object> it : r.get("items") instanceof List<?> l ? (List<Map<String, Object>>) l : List.<Map<String, Object>>of()) {
            long at = it.get("postedAt") instanceof Number n ? n.longValue() : 0;
            newest = Math.max(newest, at);
            if (now - at > PEEK_MAX_AGE_HOURS * 3_600_000L || ids.contains(String.valueOf(it.get("postId")))) continue;
            fresh.add(it);
        }
        if (!fresh.isEmpty()) {
            // Nick đang quét đúng nguồn này → để lượt ngó sau, chưa ghi là đã thấy
            if (!scanningIds.add(source.getId())) return PeekResult.OK;
            try {
                int added = doScanOne(source, false, false, fresh);
                fresh.forEach(it -> ids.add(String.valueOf(it.get("postId"))));
                if (added > 0) {
                    peekAddedAt = LocalDateTime.now();
                    log.info("[Peek] {}: {} bài mới", source.getName(), added);
                }
            } finally {
                scanningIds.remove(source.getId());
            }
        }
        if (ids.size() > 200) ids.retainAll(fresh.stream().map(it -> String.valueOf(it.get("postId"))).toList());
        peeks.put(source.getId(), new Peek(now, now, newest, ids));
        return PeekResult.OK;
    }

    /** Page vẫn ngó được và đang thấy bài gần đây (không phải bài ghim cũ) → nick khỏi phải mở liên tục. */
    boolean coveredByPeek(ViralSource s, long now) {
        Peek p = "PAGE".equals(s.getType()) ? peeks.get(s.getId()) : null;
        return p != null && now - p.okAt() < 15 * 60_000L && now - p.newestAt() < 12 * 3_600_000L;
    }

    /**
     * Nhịp quét bù bằng nick cho page đang ngó được. Nhiều page thì giãn ra để phần này chỉ dùng nửa số lượt mở
     * của nick trong giờ, nửa còn lại dành cho group (group không ngó đủ bài nên phải dùng nick).
     */
    static int peekedNickMinutes(int coveredPages, int nicks) {
        int perHour = Math.max(1, Math.max(1, nicks) * ScanNickLimits.MAX_OPENS_PER_HOUR / 2);
        return Math.max(PEEKED_NICK_MINUTES, (int) Math.ceil(coveredPages * 60.0 / perHour));
    }

    private boolean nickScanDue(ViralSource s, long now, int peekedMinutes) {
        if (!coveredByPeek(s, now) || s.getLastScannedAt() == null) return true;
        return !LocalDateTime.now().isBefore(s.getLastScannedAt().plusMinutes(peekedMinutes - 2));
    }

    /** Nới 5 phút cho khớp nhịp cào liên tục. */
    private static final long CHANNEL_STATS_MS = 55 * 60_000L;
    private final Map<Long, Long> channelStatsAt = new java.util.concurrent.ConcurrentHashMap<>();
    private static final java.util.regex.Pattern TIKTOK_CHANNEL = java.util.regex.Pattern.compile("/tiktok/user/(@[A-Za-z0-9._]+)");
    private static final java.util.regex.Pattern TIKTOK_VIDEO = java.util.regex.Pattern.compile("/video/(\\d+)");

    /** "@ten" nếu nguồn là kênh TikTok đọc qua RSSHub, không thì null. */
    static String tikTokChannel(ViralSource s) {
        if (!"RSS".equals(s.getType()) || s.getUrl() == null) return null;
        java.util.regex.Matcher m = TIKTOK_CHANNEL.matcher(s.getUrl());
        return m.find() ? m.group(1) : null;
    }

    /** Feed kênh TikTok không có số liệu → ghép tim/bình luận/lượt xem từ worker, chỉ giữ clip đủ tim. */
    private synchronized List<Map<String, Object>> withTikTokStats(String handle, List<Map<String, Object>> items, int minLikes) {
        Map<String, Object> body = videoToolController.huntTikTokChannel(new HashMap<>(Map.of("handle", handle, "limit", 30))).getBody();
        if (body == null || !Boolean.TRUE.equals(body.get("success")) || !(body.get("items") instanceof List<?> list))
            throw new IllegalStateException("Worker không phản hồi số tim của kênh " + handle);
        Map<String, Map<?, ?>> byId = new HashMap<>();
        for (Object o : list) if (o instanceof Map<?, ?> m && m.get("id") != null) byId.put(m.get("id").toString(), m);
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> it : items) {
            java.util.regex.Matcher m = TIKTOK_VIDEO.matcher(String.valueOf(it.get("url")));
            Map<?, ?> st = m.find() ? byId.get(m.group(1)) : null;
            int likes = st != null && st.get("likes") instanceof Number n ? n.intValue() : 0;
            if (likes < minLikes) continue;
            int comments = st.get("comments") instanceof Number n ? n.intValue() : 0;
            Map<String, Object> x = new HashMap<>(it);
            x.put("reactions", likes);
            x.put("comments", comments);
            x.put("views", st.get("views"));
            x.put("viralScore", likes + comments * 2);
            out.add(x);
        }
        return out;
    }

    private static int keywordMinLikes(ContentLane lane) {
        return lane != null && lane.getKeywordMinLikes() != null ? lane.getKeywordMinLikes() : DEFAULT_KEYWORD_MIN_LIKES;
    }

    static boolean mediaMatches(String mode, Object mediaType) {
        String t = mediaType == null ? "TEXT" : mediaType.toString();
        return mode == null || ("VIDEO".equals(mode) ? "VIDEO".equals(t) : "VIDEO".equals(t) || "IMAGE".equals(t));
    }

    private int pruneInbox() {
        LocalDateTime now = LocalDateTime.now();
        List<Long> keep = new ArrayList<>(sourceRepository.findAll().stream().filter(ViralSourceScanService::isKeywordSource).map(ViralSource::getId).toList());
        if (keep.isEmpty()) keep.add(-1L); // "not in ()" rỗng không hợp lệ ở mọi CSDL
        return inboxRepository.deleteOlderThanExcept(now.minusDays(14), keep, now.minusDays(KEYWORD_KEEP_DAYS));
    }

    /** Hai vòng quét (tuyến + báo nhanh) cùng ghi hộp bài → khoá để không lưu trùng 1 link. */
    private final Object inboxLock = new Object();

    public boolean isNewsFastEnabled() {
        // Công tắc "Tự động quét kho nguồn" là công tắc tổng: khi tắt thì cả vòng báo nhanh
        // lẫn lịch riêng từng tuyến đều phải dừng. KEY_NEWS_FAST chỉ là công tắc phụ để có thể
        // tắt riêng báo nhanh khi công tắc tổng vẫn bật.
        return isMachineEnabled() && isEnabled() && !"false".equals(getSetting(KEY_NEWS_FAST, "true"));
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
                        .filter(src -> {
                            long now = System.currentTimeMillis();
                            return backoff.errorRestOver(src.getId(), now)
                                    && (!"NEWS_SEARCH".equals(src.getType()) || backoff.keywordDue(src.getId(), NEWS_FAST_MINUTES, now));
                        })
                        .toList();
                long t0 = System.currentTimeMillis();
                int totalNew = scanNewsParallel(sources, true, true, null);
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

    /**
     * Đọc các nguồn báo song song: mỗi báo (host) là 1 hàng đợi chạy lần lượt (giãn ≥ HOST_GAP_MS giữa 2 lần gọi
     * cùng báo), tối đa NEWS_PARALLEL_HOSTS báo cùng lúc. Trả tổng số bài mới.
     * @param conditional  chỉ tải feed khi có thay đổi (vòng báo nhanh)
     * @param skipCooling  bỏ qua báo đang nghỉ sau lỗi mạng
     */
    private int scanNewsParallel(List<ViralSource> sources, boolean conditional, boolean skipCooling,
                                 java.util.concurrent.atomic.AtomicInteger progress) throws InterruptedException {
        if (sources.isEmpty()) return 0;
        Map<String, List<ViralSource>> byHost = new LinkedHashMap<>();
        for (ViralSource src : sources) byHost.computeIfAbsent(hostOf(src.getUrl()), k -> new ArrayList<>()).add(src);
        java.util.concurrent.atomic.AtomicInteger total = new java.util.concurrent.atomic.AtomicInteger();
        List<java.util.concurrent.Future<?>> futures = new ArrayList<>();
        for (Map.Entry<String, List<ViralSource>> e : byHost.entrySet()) {
            String host = e.getKey();
            futures.add(newsPool.submit(() -> {
                for (ViralSource src : e.getValue()) {
                    try {
                        Long until = hostCooldownUntil.get(host);
                        if (skipCooling && until != null && until > System.currentTimeMillis()) continue; // báo đang nghỉ
                        Long last = hostLastHit.get(host);
                        long wait = last == null ? 0 : HOST_GAP_MS - (System.currentTimeMillis() - last);
                        if (wait > 0) Thread.sleep(wait);
                        hostLastHit.put(host, System.currentTimeMillis());
                        total.addAndGet(scanOne(src, conditional));
                    } catch (InterruptedException ie) {
                        Thread.currentThread().interrupt();
                        return;
                    } catch (Exception ex) {
                        log.warn("[ViralScan] {} lỗi: {}", src.getName(), ex.getMessage());
                    } finally {
                        if (progress != null) progress.incrementAndGet();
                    }
                }
            }));
        }
        for (java.util.concurrent.Future<?> f : futures) {
            try {
                f.get();
            } catch (java.util.concurrent.ExecutionException ex) {
                log.warn("[ViralScan] Lỗi luồng đọc báo: {}", ex.getMessage());
            }
        }
        return total.get();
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

    /** Fanpage / group Facebook (quét bằng worker + cookie nick). */
    static boolean isFacebookSource(ViralSource s) {
        return "PAGE".equals(s.getType()) || "GROUP".equals(s.getType());
    }

    /** Nguồn người dùng đưa vào "Nguồn cào liên tục" và đang bật. */
    static boolean isTargetSource(ViralSource s) {
        return Boolean.TRUE.equals(s.getContinuous()) && !TelegramInboxService.SOURCE_TYPE.equals(s.getType()) && !isKeywordSource(s);
    }

    /** Tên tạm cho group/page mới thêm bằng link — lượt quét đầu đọc được tên thật thì thay. */
    public static String placeholderName(String url) {
        String u = url == null ? "" : url.trim();
        java.util.regex.Matcher id = java.util.regex.Pattern.compile("[?&]id=(\\d+)").matcher(u);
        String path = u.replaceAll("[?#].*$", "").replaceAll("/+$", "");
        String slug = id.find() ? id.group(1) : path.substring(path.lastIndexOf('/') + 1);
        return (u.contains("/groups/") ? "Group " : "Fanpage ") + slug;
    }

    private static final String KEY_CONTINUOUS_MIGRATED = "viral_continuous_migrated";

    /** Máy đang bật vòng quét page/group kiểu cũ (mọi nguồn tự quét) → chuyển đúng các nguồn đó vào danh sách mới, 1 lần. */
    @org.springframework.context.event.EventListener(org.springframework.boot.context.event.ApplicationReadyEvent.class)
    public void migrateContinuousSources() {
        try {
            if ("true".equals(getSetting(KEY_CONTINUOUS_MIGRATED, "false"))) return;
            if (getTargetMinutes() > 0) {
                Map<Long, ContentLane> lanes = lanesById();
                for (ViralSource s : sourceRepository.findByAutoScanTrue()) {
                    ContentLane l = s.getLaneId() == null ? null : lanes.get(s.getLaneId());
                    if (!isFacebookSource(s) || s.getContinuous() != null || (l != null && !Boolean.TRUE.equals(l.getAutoScan()))) continue;
                    s.setContinuous(true);
                    sourceRepository.save(s);
                }
            }
            saveSetting(KEY_CONTINUOUS_MIGRATED, "true");
        } catch (Exception e) {
            log.warn("[TargetScan] Chưa chuyển được nguồn cũ sang danh sách cào liên tục: {}", e.getMessage());
        }
    }

    /** Nguồn đang được quét (vòng liên tục / vòng tuyến / bấm tay chạy khác luồng) → không quét trùng 1 nguồn cùng lúc. */
    private final Set<Long> scanningIds = java.util.concurrent.ConcurrentHashMap.newKeySet();
    private volatile int targetLastDurationSec;
    /** Giây cho mỗi nguồn ở lượt gần nhất (0 = chưa đo) → giao diện ước tính thời gian một vòng. */
    private volatile int targetSecPerSource;

    /** Nguồn đang vắng bài / hỏng lâu ngày thì lượt tự động quét thưa ra. */
    private final ScanBackoff backoff = new ScanBackoff();
    /** Nhịp vòng báo nhanh (xem ViralSourceScanScheduler.newsTick). */
    private static final int NEWS_FAST_MINUTES = 10;

    /** Người dùng vừa sửa kết nối của một loại nguồn (VD Reddit) → bỏ thời gian nghỉ do lỗi cũ. */
    public void resetBackoff(String type) {
        sourceRepository.findAll().stream().filter(s -> type.equals(s.getType())).forEach(s -> backoff.reset(s.getId()));
    }

    private static boolean isScheduled(String reason) {
        return reason != null && reason.startsWith("định kỳ");
    }

    /** 0 = tắt. Chỉ nhận 15–720 phút để không quét dồn làm nick bị chặn. */
    public int getTargetMinutes() {
        try {
            int m = Integer.parseInt(getSetting(KEY_TARGET_MINUTES, "0"));
            return m <= 0 ? 0 : Math.max(15, Math.min(720, m));
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    public LocalDateTime getTargetLastRunAt() {
        String v = getSetting(KEY_TARGET_LAST_RUN, null);
        try {
            return v == null ? null : LocalDateTime.parse(v);
        } catch (Exception e) {
            return null;
        }
    }

    public LocalDateTime getTargetNextRunAt() {
        int m = getTargetMinutes();
        if (m <= 0) return null;
        LocalDateTime last = getTargetLastRunAt();
        return last == null ? LocalDateTime.now() : last.plusMinutes(m);
    }

    /** Danh sách "Nguồn cào liên tục" đang bật — có công tắc riêng nên không phụ thuộc tự quét của nguồn/tuyến. */
    List<ViralSource> targetSources() {
        return sourceRepository.findByContinuousTrue().stream()
                .filter(ViralSourceScanService::isTargetSource)
                .toList();
    }

    /**
     * Gọi từ scheduler mỗi phút: tới hẹn thì quét lần lượt mọi nguồn cào liên tục. Chạy ở luồng riêng nên
     * không phải chờ lượt quét tuyến (có thể kéo dài hàng giờ). Có công tắc riêng — không phụ thuộc lịch chung.
     */
    public void runTargetsIfDue() {
        if (!isMachineEnabled() || getTargetMinutes() <= 0 || targetRunning.get()) return;
        checkScanNicks();
        LocalDateTime next = getTargetNextRunAt();
        if (next != null && LocalDateTime.now().isBefore(next)) return;
        startTargetScan("định kỳ");
    }

    private static final String KEY_NICK_LEVEL = "viral_scan_nick_level";

    /** Còn 1 nick hoặc hết nick cào → báo Telegram một lần; có thêm nick rồi lại thiếu thì mới báo tiếp. */
    void checkScanNicks() {
        if (events == null || targetSources().stream().noneMatch(ViralSourceScanService::isFacebookSource)) return;
        int level = Math.min(2, videoToolController.healthyScanNickCount());
        int before;
        try {
            before = Integer.parseInt(getSetting(KEY_NICK_LEVEL, "2"));
        } catch (NumberFormatException e) {
            before = 2;
        }
        if (level == before) return;
        saveSetting(KEY_NICK_LEVEL, String.valueOf(level));
        if (level > before) return;
        events.publishEvent(new AccountAlertEvent(null, null, "SCAN_NICK_LOW", level == 0
                ? "Không còn nick nào cào được. Group/page đang ngừng cập nhật bài mới."
                : "Chỉ còn 1 nick cào được. Nick này bị đăng xuất là mọi group/page ngừng cập nhật.", null, "scan-nick:" + level));
    }

    /** Nguồn quá hẹn lâu nhất đi trước: khi không đủ nick/giờ cho cả danh sách thì không nguồn nào bị bỏ đói. */
    List<ViralSource> mostOverdueFirst(List<ViralSource> sources) {
        int minutes = Math.max(1, getTargetMinutes());
        Map<Long, LocalDateTime> dueAt = new HashMap<>();
        for (ViralSource s : sources) {
            dueAt.put(s.getId(), s.getLastScannedAt() == null ? LocalDateTime.MIN
                    : s.getLastScannedAt().plusNanos(backoff.targetDelayMs(s.getId(), minutes) * 1_000_000));
        }
        return sources.stream().sorted(java.util.Comparator.comparing(s -> dueAt.get(s.getId()))).toList();
    }

    public boolean startTargetScan(String reason) {
        if (!targetRunning.compareAndSet(false, true)) return false;
        saveSetting(KEY_TARGET_LAST_RUN, LocalDateTime.now().toString());
        targetExecutor.submit(() -> {
            try {
                List<ViralSource> all = targetSources();
                int peekedMinutes = peekedNickMinutes((int) all.stream().filter(s -> coveredByPeek(s, System.currentTimeMillis())).count(),
                        videoToolController.healthyScanNickCount());
                List<ViralSource> sources = isScheduled(reason)
                        ? all.stream().filter(s -> backoff.targetDue(s.getId(), getTargetMinutes(), System.currentTimeMillis()))
                                .filter(s -> nickScanDue(s, System.currentTimeMillis(), peekedMinutes)).toList()
                        : all;
                if (sources.size() < all.size()) log.info("[TargetScan] {}/{} nguồn đang vắng bài, để lượt sau", all.size() - sources.size(), all.size());
                if (sources.isEmpty()) return;
                long t0 = System.currentTimeMillis();
                targetDone.set(0);
                targetTotal = sources.size();
                int lanes = effectiveParallel(sources.size());
                int totalNew = scanTargets(mostOverdueFirst(sources), lanes);
                targetSecPerSource = (int) Math.max(1, (System.currentTimeMillis() - t0) / 1000 * lanes / sources.size());
                targetLastDurationSec = (int) ((System.currentTimeMillis() - t0) / 1000);
                log.info("[TargetScan] {} nguồn ({}, {} luồng) xong trong {}s, {} bài mới", sources.size(), reason, lanes,
                        (System.currentTimeMillis() - t0) / 1000, totalNew);
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
            } catch (Exception e) {
                log.warn("[TargetScan] Lỗi lượt quét: {}", e.getMessage());
            } finally {
                targetCurrentSource = null;
                targetTotal = 0;
                targetRunning.set(false);
            }
        });
        return true;
    }

    public int getTargetParallel() {
        try {
            return Math.max(1, Math.min(MAX_TARGET_PARALLEL, Integer.parseInt(getSetting(KEY_TARGET_PARALLEL, "1"))));
        } catch (NumberFormatException e) {
            return 1;
        }
    }

    public void updateTargetParallel(int n) {
        saveSetting(KEY_TARGET_PARALLEL, String.valueOf(Math.max(1, Math.min(MAX_TARGET_PARALLEL, n))));
    }

    /** Không quét cùng lúc nhiều hơn số nick đang dùng được: 1 nick mở 2 nguồn một lúc dễ bị Facebook chặn. */
    int effectiveParallel(int sourceCount) {
        return Math.max(1, Math.min(Math.min(getTargetParallel(), sourceCount), videoToolController.usableScanNickCount()));
    }

    /** Chia nguồn cho n luồng; mỗi luồng vẫn nghỉ giữa 2 nguồn như khi quét tuần tự. Trả tổng bài mới. */
    private int scanTargets(List<ViralSource> sources, int n) throws InterruptedException {
        java.util.Queue<ViralSource> queue = new java.util.concurrent.ConcurrentLinkedQueue<>(sources);
        java.util.concurrent.atomic.AtomicInteger totalNew = new java.util.concurrent.atomic.AtomicInteger();
        Set<String> scanningNames = java.util.Collections.synchronizedSet(new LinkedHashSet<>());
        java.util.concurrent.atomic.AtomicInteger waiting = new java.util.concurrent.atomic.AtomicInteger();
        ExecutorService pool = daemonPool("viral-target-lane", n);
        try {
            List<java.util.concurrent.Future<?>> futures = new ArrayList<>();
            for (int k = 0; k < n; k++) {
                futures.add(pool.submit(() -> {
                    ViralSource src = queue.poll();
                    while (src != null) {
                        if (isFacebookSource(src) && videoToolController.scanNicksSpent()) {
                            // Hết lượt mở trong giờ: để nguyên giờ cào cũ, vòng sau nguồn này được xếp lên đầu
                            waiting.incrementAndGet();
                            src = queue.poll();
                            continue;
                        }
                        scanningNames.add(src.getName());
                        targetCurrentSource = String.join(", ", new ArrayList<>(scanningNames));
                        try {
                            totalNew.addAndGet(scanOne(src));
                        } catch (Exception e) {
                            log.warn("[TargetScan] {} lỗi: {}", src.getName(), e.getMessage());
                        } finally {
                            scanningNames.remove(src.getName());
                            targetDone.incrementAndGet();
                        }
                        ViralSource next = queue.poll();
                        if (next != null) {
                            try {
                                Thread.sleep(isBrowserSource(src) && isBrowserSource(next) ? PAUSE_BETWEEN_SOURCES_MS : HOST_GAP_MS);
                            } catch (InterruptedException ie) {
                                Thread.currentThread().interrupt();
                                return;
                            }
                        }
                        src = next;
                    }
                }));
            }
            for (java.util.concurrent.Future<?> f : futures) {
                try {
                    f.get();
                } catch (java.util.concurrent.ExecutionException e) {
                    log.warn("[TargetScan] Luồng quét lỗi: {}", e.getMessage());
                }
            }
        } finally {
            pool.shutdownNow();
        }
        targetWaiting = waiting.get();
        if (targetWaiting > 0) log.info("[TargetScan] {} nguồn chờ vòng sau vì nick đã đủ lượt trong giờ", targetWaiting);
        return totalNew.get();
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

    public void updateTargetMinutes(int minutes) {
        int m = minutes <= 0 ? 0 : Math.max(15, Math.min(720, minutes));
        boolean wasOff = getTargetMinutes() <= 0;
        saveSetting(KEY_TARGET_MINUTES, String.valueOf(m));
        // Vừa bật: quét luôn ở nhịp kế tiếp (≤ 1 phút) thay vì chờ hết 1 chu kỳ
        if (m > 0 && wasOff) appSettingRepository.deleteById(KEY_TARGET_LAST_RUN);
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
        String cur = currentSourceName;
        m.put("currentSource", running.get()
                ? (cur != null ? cur : "Báo") + (scanTotal > 0 ? " · " + scanDone.get() + "/" + scanTotal + " nguồn" : "")
                : null);
        m.put("newCount", inboxRepository.countByStatus("NEW"));
        int tm = getTargetMinutes();
        m.put("machineEnabled", isMachineEnabled());
        m.put("keywordRunning", keywordRunning.get());
        m.put("peekMinutes", PEEK_MINUTES);
        m.put("peekAddedAt", fmt(peekAddedAt));
        m.put("peekPaused", peekPausedUntil > System.currentTimeMillis());
        long peekFrom = System.currentTimeMillis() - 15 * 60_000L;
        m.put("peekIds", peeks.entrySet().stream().filter(e -> e.getValue().okAt() > peekFrom
                && e.getValue().newestAt() > System.currentTimeMillis() - PEEK_MAX_AGE_HOURS * 3_600_000L).map(Map.Entry::getKey).toList());
        long pausedUntil = keywordPausedUntil.values().stream().mapToLong(Long::longValue).max().orElse(0);
        m.put("keywordPausedUntil", pausedUntil > System.currentTimeMillis()
                ? fmt(LocalDateTime.now().plusNanos((pausedUntil - System.currentTimeMillis()) * 1_000_000)) : null);
        m.put("targetMinutes", tm);
        m.put("targetParallel", getTargetParallel());
        m.put("targetNicks", videoToolController.usableScanNickCount());
        m.put("targetCount", targetSources().size());
        m.put("targetLastDurationSec", targetLastDurationSec);
        m.put("targetSecPerSource", targetSecPerSource);
        m.put("targetWaiting", targetWaiting);
        m.put("nickOpensPerHour", ScanNickLimits.MAX_OPENS_PER_HOUR);
        m.put("targetRunning", targetRunning.get());
        m.put("targetLastRunAt", fmt(getTargetLastRunAt()));
        m.put("targetNextRunAt", fmt(getTargetNextRunAt()));
        String tc = targetCurrentSource;
        m.put("targetCurrentSource", targetRunning.get() && tc != null
                ? tc + (targetTotal > 0 ? " · " + targetDone.get() + "/" + targetTotal : "") : null);
        return m;
    }

    /**
     * Gọi từ scheduler: tới hẹn thì quét. Lịch chung quét các nguồn không thuộc tuyến có lịch riêng;
     * tuyến có lịch riêng (scanIntervalHours) được quét theo hẹn của chính nó; tuyến tắt tự quét bị bỏ qua.
     */
    public void runIfDue() {
        // Trước đây công tắc tổng chỉ dừng nguồn chung; các tuyến có scanIntervalHours vẫn tiếp tục
        // cào ngầm. Trả về ngay để checkbox trên UI thực sự dừng toàn bộ quét tự động. Quét tay qua
        // startScanAll() vẫn hoạt động bình thường.
        if (!isMachineEnabled() || !isEnabled() || running.get()) return;
        Map<Long, ContentLane> lanes = lanesById();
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

    private boolean startScan(List<ViralSource> sourcesAll, String reason, Runnable afterDone) {
        if (!running.compareAndSet(false, true)) return false;
        List<ViralSource> sourcesIn = sourcesAll.stream().filter(src -> !TelegramInboxService.SOURCE_TYPE.equals(src.getType())).toList();
        // Vòng cào liên tục đang bật thì các nguồn trong danh sách đó đã được quét theo phút → lượt tuyến bỏ qua cho đỡ quét trùng
        // (chỉ lượt tự động; bấm tay "Quét tất cả/Quét tuyến" vẫn quét đủ)
        // Tương tự, báo đã có vòng báo nhanh đọc mỗi 10 phút → lượt tuyến tự động không đọc lại
        final boolean skipTargets = isScheduled(reason) && getTargetMinutes() > 0;
        final boolean skipNews = isScheduled(reason) && isNewsFastEnabled();
        final List<ViralSource> sources = !isScheduled(reason) ? sourcesIn : sourcesIn.stream()
                .filter(src -> !isKeywordSource(src)) // có vòng riêng theo giờ
                .filter(src -> !(skipTargets && isTargetSource(src)))
                .filter(src -> !(skipNews && isNewsSource(src)))
                .filter(src -> backoff.errorRestOver(src.getId(), System.currentTimeMillis()))
                .filter(src -> !"THREADS".equals(src.getType()) || backoff.threadsDue(src.getId(), System.currentTimeMillis()))
                .toList();
        scanExecutor.submit(() -> {
            try {
                long t0 = System.currentTimeMillis();
                if (!sources.isEmpty()) log.info("[ViralScan] Bắt đầu quét {} nguồn ({})", sources.size(), reason);
                scanDone.set(0);
                scanTotal = sources.size();
                // Báo (HTTP thường) đọc song song trên newsPool; mạng xã hội (mở trình duyệt / RSSHub) lần lượt ở luồng này
                List<ViralSource> news = sources.stream().filter(ViralSourceScanService::isParallelSource).toList();
                List<ViralSource> social = sources.stream().filter(src -> !isParallelSource(src)).toList();
                java.util.concurrent.CompletableFuture<Integer> newsJob = java.util.concurrent.CompletableFuture.supplyAsync(() -> {
                    try {
                        return scanNewsParallel(news, false, false, scanDone);
                    } catch (InterruptedException ie) {
                        Thread.currentThread().interrupt();
                        return 0;
                    }
                });
                int totalNew = 0;
                for (int i = 0; i < social.size(); i++) {
                    ViralSource src = social.get(i);
                    currentSourceName = src.getName();
                    totalNew += scanOne(src);
                    scanDone.incrementAndGet();
                    // Chỉ nghỉ dài giữa 2 nguồn cùng mở trình duyệt (FB/Threads); RSSHub chỉ cần nghỉ ngắn
                    if (i < social.size() - 1) Thread.sleep(isBrowserSource(src) && isBrowserSource(social.get(i + 1)) ? PAUSE_BETWEEN_SOURCES_MS : 1_000);
                }
                currentSourceName = null;
                try {
                    totalNew += newsJob.get();
                } catch (java.util.concurrent.ExecutionException ex) {
                    log.warn("[ViralScan] Lỗi nhóm báo: {}", ex.getMessage());
                }
                if (!sources.isEmpty()) log.info("[ViralScan] {} nguồn ({} báo song song, {} mạng xã hội) xong trong {}s", sources.size(), news.size(), social.size(), (System.currentTimeMillis() - t0) / 1000);
                int pruned = pruneInbox();
                imageCacheService.pruneOlderThanDays(16);
                if (!sources.isEmpty() || pruned > 0) log.info("[ViralScan] Xong: {} bài mới vào hộp duyệt{}", totalNew, pruned > 0 ? ", dọn " + pruned + " bài cũ >14 ngày" : "");
                if (afterDone != null) afterDone.run();
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
            } catch (Exception e) {
                log.error("[ViralScan] Lỗi lượt quét: {}", e.getMessage(), e);
            } finally {
                currentSourceName = null;
                scanTotal = 0;
                running.set(false);
            }
        });
        return true;
    }

    /** Nguồn đọc bằng HTTP thường (không mở trình duyệt) → được đọc song song theo báo. */
    private static boolean isParallelSource(ViralSource s) {
        return isNewsSource(s) || "REDDIT".equals(s.getType());
    }

    /** Nguồn phải mở trình duyệt ở worker (Facebook page/group, Threads). */
    private static boolean isBrowserSource(ViralSource s) {
        String t = s.getType();
        return t == null || "PAGE".equals(t) || "GROUP".equals(t) || "THREADS".equals(t);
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
        if (scanningIds.contains(source.getId()) || !running.compareAndSet(false, true)) return -1;
        try {
            currentSourceName = source.getName();
            return scanOne(source, false, true);
        } finally {
            running.set(false);
            currentSourceName = null;
        }
    }

    private int scanOne(ViralSource source) {
        return scanOne(source, false);
    }

    private int scanOne(ViralSource source, boolean conditional) {
        return scanOne(source, conditional, false);
    }

    /** byHand = người dùng bấm cào đúng nguồn này → không bị chặn bởi trần lượt mỗi giờ. */
    private int scanOne(ViralSource source, boolean conditional, boolean byHand) {
        if (!scanningIds.add(source.getId())) return 0; // luồng khác đang quét đúng nguồn này
        try {
            return doScanOne(source, conditional, byHand, null);
        } finally {
            scanningIds.remove(source.getId());
        }
    }

    /** Đoạn đầu nội dung đã chuẩn hoá để nhận ra cùng 1 bài (link pfbid của Fanpage đổi theo từng nick quét); "" nếu quá ngắn. */
    static String captionKey(Object caption) {
        if (caption == null) return "";
        String c = com.autopost.saas.util.FacebookPostIds.normalizeContentForDedup(caption.toString());
        return c.length() < 30 ? "" : c.substring(0, Math.min(80, c.length()));
    }

    /** Nội dung quá ngắn để so một mình ("M.N nghĩ sao??") thì kèm thêm ngày đăng, khỏi lưu hai lần từ hai cách đọc. */
    static String sameKey(Object caption, Object postedAt) {
        String key = captionKey(caption);
        if (!key.isEmpty() || caption == null || !(postedAt instanceof Number n)) return key;
        String c = com.autopost.saas.util.FacebookPostIds.normalizeContentForDedup(caption.toString());
        return c.length() < 6 ? "" : c + "#" + n.longValue() / 86_400_000L;
    }

    private static final long USED_TTL_MS = 60_000L;
    private static final int USED_DAYS = 14;
    private volatile Set<String> usedCaptions = Set.of();
    private volatile long usedCaptionsAt;

    /** Đoạn đầu nội dung các bài đã đưa vào hàng đợi 14 ngày qua: page khác đăng lại y vậy thì không bày ra nữa. */
    private Set<String> usedCaptions() {
        long now = System.currentTimeMillis();
        if (now - usedCaptionsAt < USED_TTL_MS) return usedCaptions;
        Set<String> keys = new HashSet<>();
        for (ViralInboxItem i : inboxRepository.findByStatusAndFoundAtAfterOrderByFoundAtDesc("QUEUED", LocalDateTime.now().minusDays(USED_DAYS))) {
            try {
                String key = captionKey(objectMapper.readTree(i.getPayload()).path("caption").asText(""));
                if (!key.isEmpty()) keys.add(key);
            } catch (Exception ignored) { /* payload hỏng: bỏ qua bài này */ }
        }
        usedCaptions = keys;
        usedCaptionsAt = now;
        return keys;
    }

    /** Tên page/nick của mình (chữ thường): bài mình tự đăng vào group thì không cào ngược về hộp duyệt. */
    private Set<String> ownNames() {
        Set<String> own = new HashSet<>();
        socialAccountRepository.findAll().forEach(a -> addName(own, a.getPageName()));
        pageAccessRepository.findAll().forEach(a -> {
            addName(own, a.getPageName());
            addName(own, a.getProfileName());
        });
        return own;
    }

    private static void addName(Set<String> names, String name) {
        if (name != null && !name.isBlank()) names.add(name.trim().toLowerCase(Locale.ROOT));
    }

    /** Link + đoạn đầu nội dung các bài đã lấy từ nguồn này (kể cả bài đã bỏ qua / đã dùng). */
    private void loadKnownPosts(ViralSource source, List<String> urls, Set<String> captions, Map<String, Long> idByCaption) {
        for (ViralInboxItem i : inboxRepository.findBySourceIdOrderByFoundAtDesc(source.getId(), org.springframework.data.domain.PageRequest.of(0, KNOWN_POSTS_PER_SOURCE))) {
            urls.add(i.getPostUrl());
            try {
                com.fasterxml.jackson.databind.JsonNode n = objectMapper.readTree(i.getPayload());
                String key = sameKey(n.path("caption").asText(""), n.path("postedAt").isNumber() ? n.path("postedAt").asLong() : null);
                if (!key.isEmpty()) {
                    captions.add(key);
                    if (i.getId() != null) idByCaption.putIfAbsent(key, i.getId()); // mới nhất trước → giữ bài mới nhất
                }
            } catch (Exception ignored) { /* payload hỏng: vẫn còn link để so */ }
        }
    }

    /** peeked != null: bài đã đọc sẵn từ vòng ngó → chỉ lọc trùng và lưu, không cào lại, không tính là một lượt quét. */
    private int doScanOne(ViralSource source, boolean conditional, boolean byHand, List<Map<String, Object>> peeked) {
        int added = 0;
        String note = null;
        String staleNote = null;
        boolean continuousFb = isFacebookSource(source) && isTargetSource(source);
        Set<String> knownCaptions = new HashSet<>();
        Map<String, Long> knownIdByCaption = new HashMap<>();
        Set<String> own = continuousFb && "GROUP".equals(source.getType()) ? ownNames() : Set.of();
        // Nguồn ảo của kho link Telegram: chỉ chứa link người dùng gửi, không có gì để quét
        if (TelegramInboxService.SOURCE_TYPE.equals(source.getType())) return 0;
        try {
            List<Map<String, Object>> items;
            if (peeked != null) {
                loadKnownPosts(source, new ArrayList<>(), knownCaptions, knownIdByCaption);
                items = peeked;
            } else if ("REDDIT".equals(source.getType())) {
                items = redditService.fetchPosts(source.getUrl(), SCAN_LIMIT_PER_SOURCE);
            } else if ("GOOGLE_TRENDS".equals(source.getType())) {
                items = googleTrendsService.articles();
            } else if ("RSS".equals(source.getType()) || "NEWS_SEARCH".equals(source.getType())) {
                // Tuyến có đặt số thích: kênh TikTok phải đọc thêm số tim, mỗi kênh tối đa 1 lần/giờ
                ContentLane channelLane = tikTokChannel(source) != null && source.getLaneId() != null ? laneRepository.findById(source.getLaneId()).orElse(null) : null;
                String channel = channelLane != null && channelLane.getKeywordMinLikes() != null && channelLane.getKeywordMinLikes() > 0 ? tikTokChannel(source) : null;
                if (channel != null) {
                    long now = System.currentTimeMillis();
                    if (!byHand && now - channelStatsAt.getOrDefault(source.getId(), 0L) < CHANNEL_STATS_MS) return 0;
                    channelStatsAt.put(source.getId(), now);
                }
                try {
                    items = conditional
                            ? rssFeedService.fetchIfChanged(source.getUrl(), SCAN_LIMIT_PER_SOURCE)
                            : rssFeedService.fetch(source.getUrl(), SCAN_LIMIT_PER_SOURCE);
                    if (channel != null && !items.isEmpty()) items = withTikTokStats(channel, items, keywordMinLikes(channelLane));
                } catch (Exception e) {
                    // Máy không có RSSHub hoặc yt-dlp → đọc thẳng trang nhúng công khai của kênh
                    String handle = tikTokChannel(source);
                    if (handle == null) throw e;
                    log.debug("[ViralScan] {} đọc qua trang nhúng: {}", handle, e.getMessage());
                    items = tikTokTagService.fetchChannel(handle, channel != null ? keywordMinLikes(channelLane) : 0, inboxRepository::findExistingUrls);
                }
                // Báo trả 304 (không đổi) thì giữ cảnh báo của lượt trước, đừng xoá
                if ("RSS".equals(source.getType())) staleNote = items.isEmpty() ? source.getLastScanNote() : staleFeedNote(items, LocalDateTime.now());
                // Tin theo từ khoá (Bing) hay lẫn bài cũ vài tháng → chỉ lấy bài 3 ngày gần đây
                if ("NEWS_SEARCH".equals(source.getType())) {
                    LocalDateTime cutoff = LocalDateTime.now().minusDays(NEWS_SEARCH_MAX_AGE_DAYS);
                    items = items.stream().filter(it -> {
                        try { return it.get("postedAt") == null || !LocalDateTime.parse(it.get("postedAt").toString().substring(0, 16)).isBefore(cutoff); }
                        catch (Exception e) { return true; }
                    }).toList();
                }
            } else if (isTikTokTag(source)) {
                ContentLane lane = source.getLaneId() == null ? null : laneRepository.findById(source.getLaneId()).orElse(null);
                int minLikes = keywordMinLikes(lane);
                items = tikTokTagService.fetch(source.getUrl(), source.getLastScannedAt() == null ? TAG_FIRST_PAGES : TAG_PAGES).stream()
                        .filter(it -> ((Number) it.get("reactions")).intValue() >= minLikes)
                        .filter(it -> lane == null || (mediaMatches(lane.getReviewMedia(), it.get("mediaType"))
                                && com.autopost.saas.util.CaptionLang.matches(lane.getCaptionLang(), it.get("caption"), it.get("region"))))
                        .toList();
                if (items.isEmpty()) note = "Không có clip nào đủ số thích và đúng tiếng, nên đổi hashtag hoặc giảm số thích";
            } else if ("THREADS".equals(source.getType())) {
                // Threads: worker mở trang @tài khoản / trang tìm kiếm (không cần nick)
                Map<String, Object> req = new HashMap<>();
                req.put("targetUrl", source.getUrl());
                req.put("limit", SCAN_LIMIT_PER_SOURCE);
                req.put("sortViral", false);
                ContentLane kwLane = isKeywordSource(source) && source.getLaneId() != null ? laneRepository.findById(source.getLaneId()).orElse(null) : null;
                if (isKeywordSource(source)) {
                    req.put("limit", KEYWORD_LIMIT);
                    req.put("minReactions", keywordMinLikes(kwLane));
                    if (!byHand) req.put("fastOnly", true);
                }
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
                    if (kwLane != null && !mediaMatches(kwLane.getReviewMedia(), r.get("mediaType"))) continue;
                    if (kwLane != null && !com.autopost.saas.util.CaptionLang.matches(kwLane.getCaptionLang(), r.get("caption"), null)) continue;
                    Map<String, Object> it = new HashMap<>(r);
                    if (r.get("mediaUrls") instanceof List<?> mu && !mu.isEmpty()) {
                        it.put("images", mu);
                        it.put("previewCover", mu.get(0));
                    }
                    if (r.get("publishedAt") != null) it.put("postedAt", r.get("publishedAt"));
                    it.put("kind", "THREADS");
                    items.add(it);
                }
                if (isKeywordSource(source) && items.isEmpty()) note = "Không có bài nào đủ số thích và đúng loại bài, nên đổi từ khoá hoặc giảm số thích";
            } else {
                Map<String, Object> req = new HashMap<>();
                req.put("groupUrl", source.getUrl());
                if (!byHand) req.put("background", true);
                List<String> knownUrls = new ArrayList<>();
                if (continuousFb) loadKnownPosts(source, knownUrls, knownCaptions, knownIdByCaption);
                // Lần cào đầu lấy hẳn 100 bài; bài có sẵn từ vòng ngó không được làm dừng cuộn (trùng thì lọc lúc lưu)
                boolean firstScan = continuousFb && source.getLastScannedAt() == null;
                if (firstScan) knownUrls.clear();
                // Các lần sau: cuộn từ bài mới nhất tới khi gặp bài đã lấy, nên cho phép lấy nhiều hơn để không sót
                req.put("limit", firstScan ? CONTINUOUS_DEEP_LIMIT : knownUrls.isEmpty() ? SCAN_LIMIT_PER_SOURCE : CONTINUOUS_LIMIT);
                req.put("sortViral", !continuousFb);
                if (continuousFb) req.put("readTimes", true); // đọc giờ đăng thật của bài group
                if (!knownUrls.isEmpty()) {
                    req.put("knownUrls", knownUrls);
                    req.put("knownSnippets", new ArrayList<>(knownCaptions));
                    req.put("knownAuthors", new ArrayList<>(own)); // bài của mình không lưu vào hộp nhưng vẫn tính là "đã biết"
                }
                req.put("minReactions", 0);
                ResponseEntity<Map<String, Object>> resp = videoToolController.huntFacebookGroup(req);
                Map<String, Object> body = resp.getBody();
                if (body == null || !Boolean.TRUE.equals(body.get("success"))) {
                    if (body != null && VideoToolController.SCAN_NICK_BUSY.equals(body.get("code"))) return 0; // chờ vòng sau, không phải lỗi
                    String err = body != null && body.get("error") != null ? body.get("error").toString() : "Worker không phản hồi";
                    if (err.contains("chưa tham gia nhóm riêng tư")) err = "Không nick nào vào được group kín này. Cho một nick tham gia group rồi cào lại.";
                    boolean transientErr = isTransientMessage(err);
                    markSource(source, transientErr ? "RETRY" : "ERROR", transientErr ? "Worker bận / quá thời gian — tự thử lại lượt quét sau. (" + firstLine(err) + ")" : err, 0);
                    log.warn("[ViralScan] {} lỗi: {}", source.getName(), err);
                    return 0;
                }
                String realName = body.get("groupName") == null ? "" : body.get("groupName").toString().trim();
                if (placeholderName(source.getUrl()).equals(source.getName()) && !realName.isEmpty()
                        && !Set.of("Facebook", "Facebook Group", "Fanpage Facebook", "Thông báo", "Notifications", "Đoạn chat", "Chats").contains(realName)) {
                    source.setName(firstChars(realName, 250));
                    sourceRepository.findById(source.getId()).ifPresent(s -> {
                        s.setName(source.getName());
                        sourceRepository.save(s);
                    });
                }
                items = body.get("items") instanceof List<?> l ? (List<Map<String, Object>>) l : List.of();
                if (continuousFb && !knownUrls.isEmpty() && !connectedToLastScan(body, items)) {
                    // Đọc hết hạn mức mà chưa gặp lại bài cũ (máy ngủ lâu, group đăng dồn) → quét sâu thêm 1 lần
                    if (items.size() >= CONTINUOUS_LIMIT) {
                        Map<String, Object> deep = new HashMap<>(req);
                        deep.put("limit", CONTINUOUS_DEEP_LIMIT);
                        Map<String, Object> deepBody = videoToolController.huntFacebookGroup(deep).getBody();
                        if (deepBody != null && Boolean.TRUE.equals(deepBody.get("success")) && deepBody.get("items") instanceof List<?> dl && dl.size() > items.size()) {
                            body = deepBody;
                            items = (List<Map<String, Object>>) dl;
                        }
                    }
                    if (!connectedToLastScan(body, items)) {
                        note = items.isEmpty()
                                ? "Không đọc được bài nào ở lượt này"
                                : "Chưa gặp lại bài của lượt trước, có thể sót vài bài ở giữa";
                    }
                }
            }
            List<Map<String, Object>> fresh = new ArrayList<>();
            for (Map<String, Object> it : items) {
                Object url = it.get("url");
                if (url == null || url.toString().isBlank() || Boolean.TRUE.equals(it.get("isAlreadyImported"))) continue;
                if (isJunk(it)) continue;
                fresh.add(it);
            }
            ContentLane ownLane = source.getLaneId() == null || fresh.isEmpty() ? null : laneRepository.findById(source.getLaneId()).orElse(null);
            boolean rawOnly = ownLane != null && Boolean.TRUE.equals(ownLane.getRawOnly());
            if (ownLane != null && !isKeywordSource(source)) {
                String lang = ownLane.getCaptionLang();
                fresh.removeIf(it -> com.autopost.saas.util.CaptionLang.clashes(lang, it.get("caption")));
            }
            if (rawOnly) fresh.removeIf(it -> com.autopost.saas.util.ClipFrame.isAiTagged(it.get("caption")));
            if (!own.isEmpty() && !fresh.isEmpty()) {
                int before = fresh.size();
                fresh.removeIf(it -> it.get("author") != null && own.contains(it.get("author").toString().trim().toLowerCase(Locale.ROOT)));
                if (fresh.size() < before) log.info("[ViralScan] {}: bỏ {} bài do page/nick của mình đăng", source.getName(), before - fresh.size());
            }
            Set<String> urls = new HashSet<>();
            fresh.forEach(it -> urls.add(it.get("url").toString()));
            synchronized (inboxLock) {
            Set<String> existing = urls.isEmpty() ? Set.of() : inboxRepository.findExistingUrls(urls);
            Set<String> used = fresh.isEmpty() || isNewsSource(source) ? Set.of() : usedCaptions();
            for (Map<String, Object> it : fresh) {
                String url = it.get("url").toString();
                if (url.length() > 700) continue;
                if (existing.contains(url)) {
                    refreshExisting(inboxRepository.findByPostUrl(url).orElse(null), it);
                    continue;
                }
                if (continuousFb) {
                    // Cùng bài nhưng link khác (pfbid đổi theo nick quét) → không lưu trùng, chỉ cập nhật số liệu bài cũ
                    String key = sameKey(it.get("caption"), it.get("postedAt"));
                    if (Boolean.TRUE.equals(it.get("isKnown")) || (!key.isEmpty() && !knownCaptions.add(key))) {
                        Long oldId = key.isEmpty() ? null : knownIdByCaption.get(key);
                        if (oldId != null) refreshSamePost(oldId, it);
                        continue;
                    }
                }
                String usedKey = captionKey(it.get("caption"));
                boolean alreadyUsed = !usedKey.isEmpty() && used.contains(usedKey);
                Map<String, Object> payload = new HashMap<>(it);
                payload.put("sourceGroup", source.getName());
                // Mốc đo số liệu → điểm "đang lên" = tương tác ÷ số giờ từ lúc đăng tới lúc đo
                payload.putIfAbsent("statsAt", java.time.Instant.now().toString());
                boolean article = isNewsSource(source) && "NEWS".equals(String.valueOf(it.get("kind")));
                ViralInboxItem saved = inboxRepository.save(ViralInboxItem.builder()
                        .sourceId(source.getId())
                        .sourceName(source.getName())
                        .postUrl(url)
                        .payload(objectMapper.writeValueAsString(payload))
                        .viralScore(it.get("viralScore") instanceof Number n ? n.intValue() : 0)
                        .status(alreadyUsed ? "DISMISSED" : "NEW")
                        .build());
                if (alreadyUsed) {
                    // Vẫn lưu để lượt sau nhận ra link, nhưng không bày ra cho lấy lần hai
                    log.info("[ViralScan] {}: ẩn 1 bài trùng nội dung bài đã đưa vào hàng đợi", source.getName());
                    existing = new HashSet<>(existing);
                    existing.add(url);
                    continue;
                }
                // Toàn văn bài báo + lưu ảnh: làm nền sau khi đã lưu (trước đây làm tuần tự ngay trong vòng quét)
                enrichLater(saved.getId(), url, article, rawOnly);
                existing = new HashSet<>(existing);
                existing.add(url);
                added++;
            }
            }
            if (peeked != null) {
                if (added > 0) backoff.reset(source.getId());
                return added;
            }
            markSource(source, "OK", null, added, items.size(), note);
            // Lưu riêng: link chết ngầm vẫn tính là lượt trống bình thường để giãn nhịp
            if (staleNote != null) saveNote(source.getId(), staleNote);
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

    static final int NEWS_KEEP_DAYS = 3;
    static final int SOCIAL_KEEP_DAYS = 7;

    /**
     * Ẩn bài chưa duyệt đã nguội khỏi Hộp bài: tin báo quá 3 ngày, bài mạng xã hội quá 7 ngày → EXPIRED.
     * Không xoá gì (việc xoá sau 14 ngày vẫn như cũ); kho link Telegram và bài đã xếp hàng giữ nguyên.
     */
    public int expireOldItems() {
        LocalDateTime now = LocalDateTime.now();
        List<Long> news = new ArrayList<>();
        List<Long> social = new ArrayList<>();
        for (ViralSource s : sourceRepository.findAll()) {
            if (TelegramInboxService.SOURCE_TYPE.equals(s.getType())) continue;
            (isNewsSource(s) ? news : social).add(s.getId());
        }
        int n = 0;
        if (!news.isEmpty()) n += inboxRepository.expireOlderThan(news, now.minusDays(NEWS_KEEP_DAYS), now);
        if (!social.isEmpty()) n += inboxRepository.expireOlderThan(social, now.minusDays(SOCIAL_KEEP_DAYS), now);
        if (n > 0) log.info("[ViralScan] Ẩn {} bài cũ chưa duyệt khỏi Hộp bài", n);
        return n;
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

    private final Map<String, Object> enrichHostLocks = new java.util.concurrent.ConcurrentHashMap<>();

    private void enrichLater(Long id, String url, boolean article, boolean rawOnly) {
        if (id == null) return;
        enrichPool.submit(() -> {
            try {
                ViralInboxItem item = inboxRepository.findById(id).orElse(null);
                if (item == null) return;
                Map<String, Object> payload = objectMapper.readValue(item.getPayload() == null ? "{}" : item.getPayload(),
                        new com.fasterxml.jackson.core.type.TypeReference<Map<String, Object>>() {});
                boolean changed = false;
                if (article) {
                    // Mỗi báo chỉ 1 lượt tải bài gốc cùng lúc (tránh tường lửa chống gọi dồn)
                    synchronized (enrichHostLocks.computeIfAbsent(hostOf(url), k -> new Object())) {
                        enrichArticle(url, payload);
                    }
                    changed = Boolean.TRUE.equals(payload.get("fullText"));
                }
                if (cacheImages(payload)) changed = true;
                if (changed) {
                    inboxRepository.updatePayload(id, objectMapper.writeValueAsString(payload));
                    inboxLiteCache.invalidate(id);
                }
                // Ảnh bìa vừa lưu về máy → xem có phải clip ghép khung không
                if (rawOnly && "VIDEO".equals(payload.get("mediaType")) && payload.get("previewCover") instanceof String cover
                        && imageCacheService.hasFrame(cover) && inboxRepository.dismissNew(id, LocalDateTime.now()) > 0) {
                    inboxLiteCache.invalidate(id);
                    log.info("[ViralScan] Bỏ clip ghép khung: {}", url);
                }
            } catch (Exception e) {
                log.debug("[ViralScan] Làm giàu bài {} lỗi: {}", url, e.getMessage());
            }
        });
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

    /**
     * Bài đã có trong hộp, quét lại thấy lần nữa:
     *  - luôn cập nhật số liệu tương tác + mốc đo (statsAt) → điểm "đang lên" tính theo số liệu mới nhất;
     *  - ảnh chưa lưu (link cũ hết hạn) → lấy link ảnh mới của lần quét này rồi lưu.
     */
    private void refreshExisting(ViralInboxItem item, Map<String, Object> fresh) {
        try {
            if (item == null || !"NEW".equals(item.getStatus())) return;
            Map<String, Object> old = objectMapper.readValue(item.getPayload() == null ? "{}" : item.getPayload(),
                    new com.fasterxml.jackson.core.type.TypeReference<Map<String, Object>>() {});
            boolean changed = mergeFreshStats(old, fresh);
            Object cover = old.get("previewCover");
            boolean imagesCached = cover instanceof String c && c.startsWith(ImageCacheService.PUBLIC_PREFIX);
            if (!imagesCached) cacheImagesLater(item.getId(), fresh);
            if (!changed) return;
            item.setPayload(objectMapper.writeValueAsString(old));
            if (old.get("viralScore") instanceof Number n) item.setViralScore(n.intValue());
            inboxRepository.save(item);
            inboxLiteCache.invalidate(item.getId());
        } catch (Exception e) {
            log.debug("[ViralScan] Không làm mới bài {}: {}", item.getPostUrl(), e.getMessage());
        }
    }

    /**
     * Nhận ra bài cũ theo nội dung (link khác). Trang có thể đăng lại y nguyên một nội dung → bản đăng lại ít tương tác
     * hơn thì không được kéo số liệu của bài cũ xuống.
     */
    private void refreshSamePost(Long id, Map<String, Object> fresh) {
        ViralInboxItem item = inboxRepository.findById(id).orElse(null);
        if (item == null) return;
        try {
            Map<String, Object> old = objectMapper.readValue(item.getPayload() == null ? "{}" : item.getPayload(),
                    new com.fasterxml.jackson.core.type.TypeReference<Map<String, Object>>() {});
            if (engagement(fresh) < engagement(old)) return;
        } catch (Exception e) {
            return;
        }
        refreshExisting(item, fresh);
    }

    private static long engagement(Map<String, Object> m) {
        long total = 0;
        for (String k : List.of("reactions", "comments", "shares")) {
            if (m.get(k) instanceof Number n) total += n.longValue();
        }
        return total;
    }

    /** Tải ảnh ở luồng nền: vòng quét đang giữ inboxLock, không được chờ mạng. */
    private void cacheImagesLater(Long id, Map<String, Object> fresh) {
        if (id == null) return;
        Map<String, Object> next = new HashMap<>(fresh);
        enrichPool.submit(() -> {
            try {
                if (!cacheImages(next)) return;
                synchronized (inboxLock) {
                    ViralInboxItem item = inboxRepository.findById(id).orElse(null);
                    if (item == null) return;
                    Map<String, Object> cur = objectMapper.readValue(item.getPayload() == null ? "{}" : item.getPayload(),
                            new com.fasterxml.jackson.core.type.TypeReference<Map<String, Object>>() {});
                    if (next.get("images") != null) cur.put("images", next.get("images"));
                    if (next.get("previewCover") != null) cur.put("previewCover", next.get("previewCover"));
                    inboxRepository.updatePayload(id, objectMapper.writeValueAsString(cur));
                    inboxLiteCache.invalidate(id);
                }
            } catch (Exception e) {
                log.debug("[ViralScan] Lưu ảnh bài {} lỗi: {}", id, e.getMessage());
            }
        });
    }

    /**
     * Chép số liệu tương tác của lần quét mới vào payload cũ (chỉ khi lần mới có số liệu thật, không ghi đè bằng 0)
     * và ghi mốc đo statsAt. Trả true nếu có thay đổi.
     */
    static boolean mergeFreshStats(Map<String, Object> old, Map<String, Object> fresh) {
        if (engagement(fresh) <= 0) return false;
        for (String k : List.of("reactions", "comments", "shares", "viralScore")) {
            if (fresh.get(k) != null) old.put(k, fresh.get(k));
        }
        if (fresh.get("postedAt") != null && old.get("postedAt") == null) old.put("postedAt", fresh.get("postedAt"));
        old.put("statsAt", fresh.get("statsAt") != null ? fresh.get("statsAt") : java.time.Instant.now().toString());
        return true;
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
                        inboxLiteCache.invalidate(it.getId());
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

    /** Lượt này đã gặp lại đủ bài của lượt trước chưa (nối liền = không sót bài ở giữa). */
    static boolean connectedToLastScan(Map<String, Object> body, List<Map<String, Object>> items) {
        if ("REACHED_KNOWN".equals(body.get("stopReason"))) return true;
        return items.stream().filter(it -> Boolean.TRUE.equals(it.get("isKnown"))).count() >= KNOWN_HITS_TO_CONNECT;
    }

    private void markSource(ViralSource source, String status, String error, int newCount) {
        markSource(source, status, error, newCount, null, null);
    }

    private void markSource(ViralSource source, String status, String error, int newCount, Integer readCount, String note) {
        // note != null: lượt này đọc không trọn (0 bài / có thể sót) → không coi là nguồn vắng bài
        if ("OK".equals(status) && (newCount > 0 || note == null)) backoff.ok(source.getId(), newCount, System.currentTimeMillis());
        else if ("ERROR".equals(status) && !isFacebookSource(source) && ScanBackoff.isPermanentMessage(error)) backoff.permanentError(source.getId(), System.currentTimeMillis());
        sourceRepository.findById(source.getId()).ifPresent(s -> {
            s.setLastScannedAt(LocalDateTime.now());
            s.setLastScanStatus(status);
            s.setLastScanError(error != null && error.length() > 1000 ? error.substring(0, 1000) : error);
            s.setLastNewCount(newCount);
            s.setLastReadCount(readCount);
            s.setLastScanNote(note);
            sourceRepository.save(s);
        });
    }

    private void saveNote(Long id, String note) {
        sourceRepository.findById(id).ifPresent(s -> {
            s.setLastScanNote(note);
            sourceRepository.save(s);
        });
    }

    static final int STALE_FEED_DAYS = 14;

    /** Link RSS vẫn mở được nhưng báo đã ngừng cập nhật (đổi tên miền, bỏ chuyên mục) → trước đây vẫn báo OK mãi. */
    static String staleFeedNote(List<Map<String, Object>> items, LocalDateTime now) {
        LocalDateTime newest = null;
        for (Map<String, Object> it : items) {
            Object at = it.get("postedAt");
            if (at == null) return null; // có bài không rõ ngày thì không kết luận
            try {
                LocalDateTime t = LocalDateTime.parse(at.toString().substring(0, 16));
                if (newest == null || t.isAfter(newest)) newest = t;
            } catch (RuntimeException e) {
                return null;
            }
        }
        return newest == null || !newest.isBefore(now.minusDays(STALE_FEED_DAYS)) ? null
                : "Báo ngừng cập nhật link này từ " + newest.format(DateTimeFormatter.ofPattern("dd/MM/yyyy")) + ", nên thay link khác";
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
