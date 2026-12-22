package com.autopost.saas.service;

import com.autopost.saas.entity.ContentLane;
import com.autopost.saas.entity.ViralInboxItem;
import com.autopost.saas.entity.ViralSource;
import com.autopost.saas.repository.ContentLaneRepository;
import com.autopost.saas.repository.ViralInboxItemRepository;
import com.autopost.saas.repository.ViralSourceRepository;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;

/**
 * Kho link "để dành dùng sau": gửi hàng loạt link (từ bot Telegram hoặc dán tay trong Hộp bài) → mỗi link thành
 * 1 bài trong Hộp bài, gắn cờ fromTelegram + đợt gửi (tgBatchId) để hiện riêng ở mục "Từ Telegram", không lẫn bài quét.
 * Mỗi tuyến dùng 1 nguồn ảo type TELEGRAM (không bao giờ bị quét) nên bài tự mang đúng tuyến.
 * Mặc định CHỈ LƯU LINK (fetchState IDLE) cho nhẹ máy; bấm "Lấy nội dung" (cả đợt / bài đang chọn) mới cào —
 * Facebook lần lượt từng link (đi qua worker + nick), loại khác 3 luồng.
 */
@Service
@Slf4j
public class TelegramInboxService {

    public static final String SOURCE_TYPE = "TELEGRAM";
    public static final int MAX_LINKS_PER_BATCH = 300;
    /** Nghỉ giữa 2 lần cào Facebook liền nhau để nick cào không bị FB chặn khi đợt có cả trăm link. */
    private static final long FB_GAP_MS = 3_000;
    private static final DateTimeFormatter BATCH_ID = DateTimeFormatter.ofPattern("MMddHHmmss");

    private final ViralSourceRepository sourceRepository;
    private final ViralInboxItemRepository inboxRepository;
    private final ContentLaneRepository laneRepository;
    private final ScraperService scraperService;
    private final ImageCacheService imageCacheService;
    private final InboxLiteCache inboxLiteCache;
    private final ApplicationEventPublisher events;
    private final ObjectMapper objectMapper = new ObjectMapper();

    private final ExecutorService fbPool = daemonPool("tg-kho-fb", 1);
    private final ExecutorService otherPool = daemonPool("tg-kho", 3);
    /** Tiến độ các đợt đang lấy nội dung (mất khi khởi động lại — đợt dở được lấy tiếp, chỉ không nhắn tổng kết). */
    private final Map<String, Progress> progress = new ConcurrentHashMap<>();
    private final Object importLock = new Object();

    static final class Progress {
        final String batchId;
        final Long chatId;
        final String laneName;
        final AtomicInteger remaining;
        final AtomicInteger ok = new AtomicInteger();
        final AtomicInteger failed = new AtomicInteger();
        final int total;

        Progress(String batchId, Long chatId, String laneName, int total) {
            this.batchId = batchId;
            this.chatId = chatId;
            this.laneName = laneName;
            this.total = total;
            this.remaining = new AtomicInteger(total);
        }
    }

    public record BatchResult(String batchId, String laneName, int added, int moved, List<Long> ids) {
    }

    public TelegramInboxService(ViralSourceRepository sourceRepository, ViralInboxItemRepository inboxRepository,
                                ContentLaneRepository laneRepository, ScraperService scraperService,
                                ImageCacheService imageCacheService, InboxLiteCache inboxLiteCache,
                                ApplicationEventPublisher events) {
        this.sourceRepository = sourceRepository;
        this.inboxRepository = inboxRepository;
        this.laneRepository = laneRepository;
        this.scraperService = scraperService;
        this.imageCacheService = imageCacheService;
        this.inboxLiteCache = inboxLiteCache;
        this.events = events;
    }

    private static ExecutorService daemonPool(String name, int n) {
        AtomicInteger seq = new AtomicInteger();
        return Executors.newFixedThreadPool(n, r -> {
            Thread t = new Thread(r, name + "-" + seq.incrementAndGet());
            t.setDaemon(true);
            return t;
        });
    }

    // ====================================================================== nhận link

    /**
     * Lưu cả loạt link vào kho (đợt mới).
     * @param laneId   tuyến gắn cho đợt (null = không gắn tuyến)
     * @param chatId   chat Telegram để nhắn tổng kết khi lấy xong (null = gửi từ giao diện)
     * @param fetchNow true = lấy nội dung luôn ở nền; false = chỉ giữ link, bấm "Lấy nội dung" sau
     */
    public BatchResult importLinks(List<String> rawUrls, Long laneId, Long chatId, boolean fetchNow) {
        List<String> urls = normalizeAll(rawUrls);
        if (urls.isEmpty()) throw new IllegalArgumentException("Không có link hợp lệ.");
        if (urls.size() > MAX_LINKS_PER_BATCH) {
            throw new IllegalArgumentException("Tối đa " + MAX_LINKS_PER_BATCH + " link mỗi đợt (gửi " + urls.size() + ").");
        }
        ContentLane lane = laneId == null ? null : laneRepository.findById(laneId)
                .orElseThrow(() -> new IllegalArgumentException("Tuyến #" + laneId + " không còn."));
        ViralSource source = ensureSource(lane);
        String batchAt = LocalDateTime.now().withNano(0).toString();
        String batchId = LocalDateTime.now().format(BATCH_ID) + Integer.toString(new Random().nextInt(36 * 36), 36);
        List<Long> ids = new ArrayList<>();
        List<Long> toFetch = new ArrayList<>();
        int added = 0;
        int moved = 0;
        synchronized (importLock) {
            for (int i = 0; i < urls.size(); i++) {
                String url = urls.get(i);
                Map<String, Object> tg = new LinkedHashMap<>();
                tg.put("fromTelegram", true);
                tg.put("tgBatchId", batchId);
                tg.put("tgBatchAt", batchAt);
                tg.put("tgIndex", i);
                if (chatId != null) tg.put("tgChatId", chatId);
                try {
                    ViralInboxItem existing = inboxRepository.findByPostUrl(url).orElse(null);
                    if (existing != null) {
                        // Link đã có (bài quét được hoặc đợt trước): chuyển sang đợt này, giữ nội dung đã lấy
                        Map<String, Object> p = parse(existing.getPayload());
                        p.putAll(tg);
                        boolean hasContent = hasContent(p);
                        if (!hasContent) p.put("fetchState", fetchNow ? "PENDING" : "IDLE");
                        else p.putIfAbsent("fetchState", "OK");
                        existing.setPayload(objectMapper.writeValueAsString(p));
                        existing.setSourceId(source.getId());
                        existing.setSourceName(source.getName());
                        existing.setStatus("NEW");
                        inboxRepository.save(existing);
                        inboxLiteCache.invalidate(existing.getId());
                        ids.add(existing.getId());
                        if (!hasContent) toFetch.add(existing.getId());
                        moved++;
                        continue;
                    }
                    Map<String, Object> p = new LinkedHashMap<>();
                    p.put("url", url);
                    p.put("kind", kindOf(url));
                    p.put("author", hostLabel(url));
                    p.put("fetchState", fetchNow ? "PENDING" : "IDLE");
                    p.putAll(tg);
                    ViralInboxItem saved = inboxRepository.save(ViralInboxItem.builder()
                            .sourceId(source.getId())
                            .sourceName(source.getName())
                            .postUrl(url)
                            .payload(objectMapper.writeValueAsString(p))
                            .viralScore(0)
                            .status("NEW")
                            .build());
                    ids.add(saved.getId());
                    toFetch.add(saved.getId());
                    added++;
                } catch (Exception e) {
                    log.warn("[KhoLink] Không lưu được {}: {}", url, e.getMessage());
                }
            }
        }
        String laneName = lane != null ? lane.getName() : null;
        log.info("[KhoLink] Đợt {}: {} link mới, {} link đã có chuyển vào đợt ({}), {}",
                batchId, added, moved, laneName != null ? laneName : "không tuyến",
                fetchNow ? "lấy nội dung " + toFetch.size() + " link" : "chỉ giữ link");
        if (fetchNow) startFetch(batchId, chatId, laneName, toFetch);
        return new BatchResult(batchId, laneName, added, moved, ids);
    }

    /** Lấy lại nội dung các link lỗi của 1 đợt. Trả số link được thử lại. */
    public int retryFailed(String batchId, Long chatId) {
        return fetchBatch(batchId, chatId, Set.of("FAILED"));
    }

    /** "Lấy nội dung cả đợt": cào mọi link chưa lấy (và link lỗi) của đợt. Trả số link bắt đầu cào. */
    public int fetchBatch(String batchId, Long chatId) {
        return fetchBatch(batchId, chatId, Set.of("IDLE", "FAILED"));
    }

    private int fetchBatch(String batchId, Long chatId, Set<String> states) {
        List<Long> ids = new ArrayList<>();
        String laneName = null;
        for (ViralInboxItem it : telegramItems()) {
            if (!"NEW".equals(it.getStatus())) continue;
            Map<String, Object> p = parse(it.getPayload());
            if (!batchId.equals(p.get("tgBatchId")) || !states.contains(stateOf(p))) continue;
            markPending(it.getId(), p);
            ids.add(it.getId());
            if (laneName == null) laneName = laneNameOfSource(it.getSourceId());
        }
        startFetch(batchId, chatId, laneName, ids);
        return ids.size();
    }

    /** "Lấy nội dung" cho các bài đang chọn trong Hộp bài (link chưa lấy / lỗi). Trả số link bắt đầu cào. */
    public int fetchItems(Collection<Long> inboxIds) {
        Set<Long> tgSources = new HashSet<>(telegramSourceIds());
        Map<String, List<Long>> byBatch = new LinkedHashMap<>();
        for (ViralInboxItem it : inboxRepository.findAllById(inboxIds)) {
            if (it.getSourceId() == null || !tgSources.contains(it.getSourceId())) continue;
            Map<String, Object> p = parse(it.getPayload());
            String st = stateOf(p);
            if (!"IDLE".equals(st) && !"FAILED".equals(st)) continue;
            markPending(it.getId(), p);
            byBatch.computeIfAbsent(String.valueOf(p.get("tgBatchId")), k -> new ArrayList<>()).add(it.getId());
        }
        int n = 0;
        for (Map.Entry<String, List<Long>> e : byBatch.entrySet()) {
            // Cào lẻ từ giao diện: không nhắn Telegram (chatId null)
            startFetch(e.getKey(), null, null, e.getValue());
            n += e.getValue().size();
        }
        return n;
    }

    /** Bài cũ (trước khi có IDLE) không ghi trạng thái → coi như chưa lấy. */
    private static String stateOf(Map<String, Object> p) {
        Object st = p.get("fetchState");
        return st == null ? "IDLE" : st.toString();
    }

    private void markPending(Long id, Map<String, Object> p) {
        p.put("fetchState", "PENDING");
        p.remove("fetchError");
        writePayload(id, p);
    }

    private void startFetch(String batchId, Long chatId, String laneName, List<Long> ids) {
        if (ids.isEmpty()) return;
        // Mỗi lượt cào có khoá riêng: cùng 1 đợt có thể vừa "Lấy cả đợt" vừa cào lẻ vài bài
        String key = batchId + "#" + System.nanoTime();
        progress.put(key, new Progress(batchId, chatId, laneName, ids.size()));
        for (Long id : ids) submitFetch(key, id);
    }

    private void submitFetch(String key, Long id) {
        String url = inboxRepository.findById(id).map(ViralInboxItem::getPostUrl).orElse("");
        boolean fb = "FACEBOOK".equals(kindOf(url));
        (fb ? fbPool : otherPool).submit(() -> {
            boolean ok = false;
            try {
                ok = fetchOne(id);
                if (fb) Thread.sleep(FB_GAP_MS);
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
            } catch (Exception e) {
                log.debug("[KhoLink] Lỗi lấy {}: {}", id, e.getMessage());
            } finally {
                done(key, ok);
            }
        });
    }

    private void done(String key, boolean ok) {
        Progress pr = progress.get(key);
        if (pr == null) return;
        (ok ? pr.ok : pr.failed).incrementAndGet();
        if (pr.remaining.decrementAndGet() == 0) {
            progress.remove(key);
            log.info("[KhoLink] Đợt {} lấy xong: {} ok, {} lỗi", pr.batchId, pr.ok.get(), pr.failed.get());
            events.publishEvent(new TelegramBatchDoneEvent(pr.batchId, pr.chatId, pr.laneName, pr.total, pr.ok.get(), pr.failed.get()));
        }
    }

    // ====================================================================== lấy nội dung 1 link

    /** Cào 1 link (giống "Xem trước" của Đăng tự động) rồi ghép caption / ảnh / video vào payload. */
    private boolean fetchOne(Long id) {
        ViralInboxItem item = inboxRepository.findById(id).orElse(null);
        if (item == null) return false;
        String url = item.getPostUrl();
        Map<String, Object> p = parse(item.getPayload());
        String kind = kindOf(url);
        try {
            String sourceType = "FACEBOOK".equals(kind) ? "FB_PAGE" : "TIKTOK".equals(kind) ? "TIKTOK" : "WEBSITE_CRAWLER";
            String cookie = "FACEBOOK".equals(kind) ? scraperService.resolveBestFacebookCookie(null) : null;
            List<Map<String, Object>> items = scraperService.fetchScrapedItems(url, sourceType, 1, false, cookie);
            if (items.isEmpty()) throw new IllegalStateException("Không lấy được nội dung (bài riêng tư, đã xoá hoặc trang chặn)");
            mergeScraped(p, items.get(0), kind);
            cacheImages(p);
            p.put("fetchState", "OK");
            p.remove("fetchError");
            writePayload(id, p);
            return true;
        } catch (Exception e) {
            // Lấy lại payload mới nhất (người dùng có thể vừa đổi gì đó) rồi chỉ ghi trạng thái lỗi
            Map<String, Object> cur = inboxRepository.findById(id).map(i -> parse(i.getPayload())).orElse(p);
            cur.put("fetchState", "FAILED");
            cur.put("fetchError", shorten(firstLine(e.getMessage()), 300));
            writePayload(id, cur);
            log.info("[KhoLink] {} lỗi: {}", url, firstLine(e.getMessage()));
            return false;
        }
    }

    private static final Pattern VIDEO_URL = Pattern.compile("\\.mp4|\\.m3u8|\\.webm|/video|video_|/v/t\\d+\\.\\d+-2/|mime_type=video", Pattern.CASE_INSENSITIVE);

    @SuppressWarnings("unchecked")
    static void mergeScraped(Map<String, Object> p, Map<String, Object> it, String kind) {
        String content = str(it.get("content"));
        String title = str(it.get("title"));
        if (content != null) p.put("caption", content);
        else if (title != null) p.put("caption", title);
        // Bài báo / trang web: giữ tiêu đề; mạng xã hội: tiêu đề chỉ là đoạn đầu caption → bỏ để thẻ hiện caption
        if ("WEB".equals(kind) && title != null) p.put("title", title);
        String author = str(it.get("author"));
        if (author != null) p.put("author", author);

        List<String> media = new ArrayList<>();
        if (it.get("mediaUrls") instanceof List<?> l) for (Object o : l) if (o instanceof String s && !s.isBlank()) media.add(s);
        List<?> kinds = it.get("mediaKinds") instanceof List<?> k ? k : null;
        List<String> images = new ArrayList<>();
        List<String> videos = new ArrayList<>();
        for (int i = 0; i < media.size(); i++) {
            String u = media.get(i);
            Object k = kinds != null && i < kinds.size() ? kinds.get(i) : null;
            boolean video = k != null ? String.valueOf(k).toLowerCase(Locale.ROOT).contains("video") : VIDEO_URL.matcher(u).find();
            (video ? videos : images).add(u);
        }
        String thumb = firstStr(it, "thumbnail", "thumbnailUrl", "ogImage", "image", "cover");
        if (images.isEmpty() && thumb != null && !VIDEO_URL.matcher(thumb).find()) images.add(thumb);
        if (!images.isEmpty()) {
            p.put("images", images);
            p.put("previewCover", images.get(0));
        }
        if (!videos.isEmpty()) {
            p.put("videoUrl", videos.get(0));
            p.put("videoUrls", videos);
        }
        p.put("mediaCount", media.size());
        String mt = String.valueOf(it.getOrDefault("mediaType", "")).toLowerCase(Locale.ROOT);
        p.put("mediaType", !videos.isEmpty() || mt.contains("video") ? "VIDEO"
                : !images.isEmpty() ? ("WEB".equals(kind) ? "ARTICLE" : "IMAGE")
                : ("WEB".equals(kind) ? "ARTICLE" : "TEXT"));
        Object likes = it.get("likes") != null ? it.get("likes") : it.get("reactions");
        if (likes instanceof Number n && n.longValue() > 0) p.put("reactions", n.longValue());
        if (it.get("comments") instanceof Number n && n.longValue() > 0) p.put("comments", n.longValue());
        if (it.get("shares") instanceof Number n && n.longValue() > 0) p.put("shares", n.longValue());
        Object posted = it.get("publishedAt") != null ? it.get("publishedAt") : it.get("postedAt");
        if (posted != null) p.put("postedAt", posted);
    }

    private void cacheImages(Map<String, Object> p) {
        if (p.get("images") instanceof List<?> imgs && !imgs.isEmpty()) {
            List<Object> out = new ArrayList<>();
            for (int i = 0; i < imgs.size(); i++) {
                Object o = imgs.get(i);
                out.add(i < 6 && o instanceof String u ? imageCacheService.cache(u) : o);
            }
            p.put("images", out);
            p.put("previewCover", out.get(0));
        }
    }

    // ====================================================================== đợt / danh sách

    /** Các đợt gần nhất (mới trước): id, giờ, tuyến, tổng link, chưa dùng, đang lấy, lỗi. */
    public List<Map<String, Object>> batches(int limit) {
        Map<Long, String> laneBySource = new HashMap<>();
        Map<Long, String> laneNames = new HashMap<>();
        laneRepository.findAll().forEach(l -> laneNames.put(l.getId(), l.getName()));
        Map<String, Map<String, Object>> byBatch = new LinkedHashMap<>();
        for (ViralSource s : telegramSources()) laneBySource.put(s.getId(), s.getLaneId() == null ? null : laneNames.get(s.getLaneId()));
        for (ViralInboxItem it : telegramItems()) {
            Map<String, Object> p = parse(it.getPayload());
            String bid = str(p.get("tgBatchId"));
            if (bid == null) continue;
            Map<String, Object> b = byBatch.computeIfAbsent(bid, k -> {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("batchId", k);
                m.put("at", p.get("tgBatchAt"));
                m.put("laneName", laneBySource.get(it.getSourceId()));
                m.put("total", 0);
                m.put("unused", 0);
                m.put("idle", 0);
                m.put("pending", 0);
                m.put("failed", 0);
                return m;
            });
            b.merge("total", 1, (a, c) -> (Integer) a + (Integer) c);
            if ("NEW".equals(it.getStatus())) b.merge("unused", 1, (a, c) -> (Integer) a + (Integer) c);
            String st = stateOf(p);
            if ("IDLE".equals(st) && "NEW".equals(it.getStatus())) b.merge("idle", 1, (a, c) -> (Integer) a + (Integer) c);
            if ("PENDING".equals(st)) b.merge("pending", 1, (a, c) -> (Integer) a + (Integer) c);
            if ("FAILED".equals(st)) b.merge("failed", 1, (a, c) -> (Integer) a + (Integer) c);
        }
        List<Map<String, Object>> out = new ArrayList<>(byBatch.values());
        out.sort(Comparator.comparing((Map<String, Object> m) -> String.valueOf(m.get("at"))).reversed());
        return out.size() > limit ? out.subList(0, limit) : out;
    }

    public List<Long> telegramSourceIds() {
        return telegramSources().stream().map(ViralSource::getId).toList();
    }

    private List<ViralSource> telegramSources() {
        return sourceRepository.findAll().stream().filter(s -> SOURCE_TYPE.equals(s.getType())).toList();
    }

    private List<ViralInboxItem> telegramItems() {
        List<Long> ids = telegramSourceIds();
        return ids.isEmpty() ? List.of() : inboxRepository.findBySourceIdIn(ids);
    }

    /** Nguồn ảo của tuyến: type TELEGRAM, tắt tự quét, url telegram://lane/<id>. */
    private ViralSource ensureSource(ContentLane lane) {
        String url = "telegram://lane/" + (lane != null ? lane.getId() : "none");
        String name = lane != null ? "Telegram · " + lane.getName() : "Telegram";
        synchronized (importLock) {
            ViralSource s = sourceRepository.findByUrl(url).orElse(null);
            if (s == null) {
                s = sourceRepository.save(ViralSource.builder()
                        .name(name)
                        .url(url)
                        .type(SOURCE_TYPE)
                        .description("Link gửi từ Telegram / dán tay — để dành dùng sau, không quét")
                        .laneId(lane != null ? lane.getId() : null)
                        .autoScan(false)
                        .build());
            } else if (!SOURCE_TYPE.equals(s.getType()) || Boolean.TRUE.equals(s.getAutoScan())) {
                s.setType(SOURCE_TYPE);
                s.setAutoScan(false);
                s = sourceRepository.save(s);
            }
            return s;
        }
    }

    private String laneNameOfSource(Long sourceId) {
        if (sourceId == null) return null;
        return sourceRepository.findById(sourceId)
                .map(ViralSource::getLaneId)
                .flatMap(laneRepository::findById)
                .map(ContentLane::getName)
                .orElse(null);
    }

    // ====================================================================== nền

    /** Khởi động lại giữa chừng: lấy tiếp các link còn PENDING (không nhắn tổng kết vì đã mất tiến độ). */
    @EventListener(ApplicationReadyEvent.class)
    public void resumePending() {
        try {
            int n = 0;
            for (ViralInboxItem it : telegramItems()) {
                Map<String, Object> p = parse(it.getPayload());
                if (!"PENDING".equals(p.get("fetchState")) || !"NEW".equals(it.getStatus())) continue;
                String bid = String.valueOf(p.get("tgBatchId"));
                (("FACEBOOK".equals(kindOf(it.getPostUrl()))) ? fbPool : otherPool).submit(() -> {
                    try {
                        fetchOne(it.getId());
                    } catch (Exception e) {
                        log.debug("[KhoLink] Lấy tiếp {} lỗi: {}", bid, e.getMessage());
                    }
                });
                n++;
            }
            if (n > 0) log.info("[KhoLink] Lấy tiếp {} link còn dở sau khi khởi động lại", n);
        } catch (Exception e) {
            log.warn("[KhoLink] Không lấy tiếp được link dở: {}", e.getMessage());
        }
    }

    /**
     * Ảnh đã lưu bị dọn sau 16 ngày (theo giờ sửa file) — link trong kho để dành lâu hơn thế nên mỗi ngày
     * "chạm" lại ảnh của các link chưa dùng để chúng không bị dọn.
     */
    @Scheduled(cron = "0 20 4 * * *")
    public void keepImagesOfUnused() {
        int n = 0;
        for (ViralInboxItem it : telegramItems()) {
            if (!"NEW".equals(it.getStatus())) continue;
            Map<String, Object> p = parse(it.getPayload());
            Set<String> paths = new HashSet<>();
            if (p.get("previewCover") instanceof String c) paths.add(c);
            if (p.get("images") instanceof List<?> l) for (Object o : l) if (o instanceof String s) paths.add(s);
            for (String s : paths) if (imageCacheService.touch(s)) n++;
        }
        if (n > 0) log.info("[KhoLink] Giữ {} ảnh của link chưa dùng", n);
    }

    // ====================================================================== tiện ích

    private void writePayload(Long id, Map<String, Object> p) {
        try {
            inboxRepository.updatePayload(id, objectMapper.writeValueAsString(p));
            inboxLiteCache.invalidate(id);
        } catch (Exception e) {
            log.warn("[KhoLink] Không ghi được bài {}: {}", id, e.getMessage());
        }
    }

    private Map<String, Object> parse(String json) {
        try {
            return json == null || json.isBlank() ? new LinkedHashMap<>() : objectMapper.readValue(json, new TypeReference<LinkedHashMap<String, Object>>() {});
        } catch (Exception e) {
            return new LinkedHashMap<>();
        }
    }

    private static boolean hasContent(Map<String, Object> p) {
        return str(p.get("caption")) != null || str(p.get("title")) != null
                || (p.get("images") instanceof List<?> l && !l.isEmpty()) || str(p.get("videoUrl")) != null;
    }

    /** Query rác hay gặp trong link chia sẻ (FB/TikTok/IG/YouTube) — bỏ đi để cùng 1 bài không vào kho 2 lần. */
    private static final Set<String> TRACKING = Set.of("mibextid", "rdid", "share_url", "fbclid", "__tn__", "igsh", "igshid",
            "is_from_webapp", "sender_device", "_r", "_t", "si", "feature", "ref", "refsrc", "s", "app", "sfnsn", "wtsid");

    static List<String> normalizeAll(List<String> raw) {
        LinkedHashSet<String> out = new LinkedHashSet<>();
        if (raw != null) for (String u : raw) {
            String n = normalize(u);
            if (n != null) out.add(n);
        }
        return new ArrayList<>(out);
    }

    static String normalize(String raw) {
        if (raw == null) return null;
        String u = raw.trim().replaceAll("[).,;!?\\]]+$", "");
        if (!u.matches("(?i)^https?://\\S+")) return null;
        int hash = u.indexOf('#');
        if (hash > 0) u = u.substring(0, hash);
        int q = u.indexOf('?');
        if (q > 0) {
            StringBuilder kept = new StringBuilder();
            for (String part : u.substring(q + 1).split("&")) {
                if (part.isBlank()) continue;
                String key = part.split("=", 2)[0].toLowerCase(Locale.ROOT);
                if (TRACKING.contains(key) || key.startsWith("utm_") || key.startsWith("__cft__")) continue;
                kept.append(kept.length() == 0 ? "" : "&").append(part);
            }
            u = u.substring(0, q) + (kept.length() > 0 ? "?" + kept : "");
        }
        if (u.endsWith("/") && u.indexOf('/', 8) < u.length() - 1) u = u.substring(0, u.length() - 1);
        return u.length() > 700 ? null : u;
    }

    public static String kindOf(String url) {
        String h = host(url);
        if (h.endsWith("facebook.com") || h.equals("fb.watch") || h.equals("fb.me") || h.endsWith("fb.com")) return "FACEBOOK";
        if (h.endsWith("tiktok.com") || h.endsWith("douyin.com")) return "TIKTOK";
        if (h.endsWith("threads.net") || h.endsWith("threads.com")) return "THREADS";
        if (h.endsWith("instagram.com")) return "INSTAGRAM";
        if (h.endsWith("youtube.com") || h.equals("youtu.be")) return "YOUTUBE";
        if (h.equals("x.com") || h.endsWith("twitter.com")) return "X";
        return "WEB";
    }

    private static String hostLabel(String url) {
        String h = host(url);
        return h.startsWith("www.") ? h.substring(4) : h;
    }

    private static String host(String url) {
        try {
            String h = URI.create(url).getHost();
            return h == null ? "" : h.toLowerCase(Locale.ROOT);
        } catch (Exception e) {
            return "";
        }
    }

    private static String firstStr(Map<String, Object> m, String... keys) {
        for (String k : keys) {
            String v = str(m.get(k));
            if (v != null && v.startsWith("http")) return v;
        }
        return null;
    }

    private static String str(Object o) {
        if (o == null) return null;
        String s = o.toString().trim();
        return s.isEmpty() || "null".equals(s) ? null : s;
    }

    private static String firstLine(String s) {
        if (s == null) return "Lỗi không rõ";
        int nl = s.indexOf('\n');
        return nl > 0 ? s.substring(0, nl) : s;
    }

    private static String shorten(String s, int max) {
        return s.length() <= max ? s : s.substring(0, max - 1) + "…";
    }
}
