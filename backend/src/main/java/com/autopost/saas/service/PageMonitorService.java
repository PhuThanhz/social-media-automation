package com.autopost.saas.service;

import com.autopost.saas.entity.PageDailyStat;
import com.autopost.saas.entity.PostQueue;
import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.repository.PageDailyStatRepository;
import com.autopost.saas.repository.SocialAccountRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.stream.Collectors;

/**
 * Trang "Theo dõi Page": gom các kết nối của cùng 1 page (cookie + token Graph), đọc số liệu Facebook
 * (lượt xem, người xem, tương tác, theo dõi) qua token page, lưu theo ngày vào page_daily_stats, kèm số
 * bài trong hàng đợi hôm nay của tool.
 *
 * Meta đã bỏ page_impressions / page_fans / post_impressions (2025) — chỉ dùng các chỉ số còn sống (đã dò thật
 * 13/12/2026): page_media_view, page_total_media_view_unique, page_post_engagements, page_daily_follows_unique,
 * page_daily_unfollows_unique, page_views_total; bài: post_media_view, post_total_media_view_unique.
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class PageMonitorService {

    static final String GRAPH = "https://graph.facebook.com/v21.0";
    static final String PAGE_METRICS = "page_media_view,page_total_media_view_unique,page_post_engagements,"
            + "page_daily_follows_unique,page_daily_unfollows_unique,page_views_total";
    static final ZoneId VN = ZoneId.of("Asia/Ho_Chi_Minh");
    static final String GRAPH_SUFFIX = " (Graph API)";

    private final SocialAccountRepository socialAccountRepository;
    private final PageDailyStatRepository statRepository;
    private final PostQueueService postQueueService;

    private final ObjectMapper mapper = new ObjectMapper();
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    private final AtomicBoolean collecting = new AtomicBoolean(false);
    private volatile LocalDateTime lastCollectFinishedAt;

    // ====================================================================== gom page

    /** 1 page trên trang theo dõi = mọi kết nối cookie cùng page + kết nối token Graph của nó (nếu khớp rõ ràng). */
    public record PageEntry(String key, String name, String cookiePageId, String graphPageId, List<Long> connectionIds,
                            String mode, boolean hasToken, String tokenStatus, String cookieStatus,
                            boolean paused, boolean ambiguous) {}

    static List<PageEntry> buildEntries(List<SocialAccount> accounts) {
        Map<String, SocialAccount> tokens = new LinkedHashMap<>();
        Map<String, List<SocialAccount>> cookiePages = new LinkedHashMap<>();
        for (SocialAccount a : accounts) {
            if (a.getPlatformAccountId() == null || a.getPlatformAccountId().isBlank()) continue;
            if ("PAGE_TOKEN".equals(a.getAccountType())) {
                tokens.putIfAbsent(a.getPlatformAccountId().trim(), a);
            } else if ("PERSONAL_COOKIE".equals(a.getAccountType()) && "FACEBOOK_PAGE".equals(a.getPlatform())) {
                cookiePages.computeIfAbsent(a.getPlatformAccountId().trim(), k -> new ArrayList<>()).add(a);
            }
        }
        // ID Graph nối vào bao nhiêu page cookie khác nhau — >1 là khớp mơ hồ (trùng tên), không gắn số liệu
        Map<String, Set<String>> cookiePagesByGraph = new HashMap<>();
        Map<String, String> graphOf = new HashMap<>();
        for (Map.Entry<String, List<SocialAccount>> e : cookiePages.entrySet()) {
            String gid = e.getValue().stream().map(SocialAccount::getGraphPageId)
                    .filter(s -> s != null && !s.isBlank()).findFirst().orElse(e.getKey());
            graphOf.put(e.getKey(), gid);
            cookiePagesByGraph.computeIfAbsent(gid, k -> new HashSet<>()).add(e.getKey());
        }

        List<PageEntry> out = new ArrayList<>();
        Set<String> usedTokens = new HashSet<>();
        for (Map.Entry<String, List<SocialAccount>> e : cookiePages.entrySet()) {
            List<SocialAccount> conns = e.getValue();
            String gid = graphOf.get(e.getKey());
            boolean ambiguous = cookiePagesByGraph.getOrDefault(gid, Set.of()).size() > 1;
            SocialAccount token = ambiguous ? null : tokens.get(gid);
            if (token != null) usedTokens.add(gid);
            boolean graphOn = conns.stream().anyMatch(c -> Boolean.TRUE.equals(c.getGraphPosting()));
            out.add(new PageEntry(e.getKey(), cleanName(conns.get(0).getPageName(), e.getKey()), e.getKey(),
                    token != null ? gid : null,
                    conns.stream().map(SocialAccount::getId).toList(),
                    graphOn && token != null ? "GRAPH" : "COOKIE",
                    token != null, token != null ? token.getTokenStatus() : null,
                    worstStatus(conns.stream().map(SocialAccount::getTokenStatus).toList()),
                    conns.stream().allMatch(c -> Boolean.TRUE.equals(c.getPaused())),
                    ambiguous));
        }
        for (Map.Entry<String, SocialAccount> t : tokens.entrySet()) {
            if (usedTokens.contains(t.getKey())) continue;
            // token của page đã nằm trong nhóm mơ hồ → vẫn hiện riêng để không mất page, ghi chú mơ hồ
            boolean ambiguous = cookiePagesByGraph.getOrDefault(t.getKey(), Set.of()).size() > 1;
            SocialAccount tok = t.getValue();
            out.add(new PageEntry("g:" + t.getKey(), cleanName(tok.getPageName(), t.getKey()), null, t.getKey(),
                    List.of(tok.getId()), "TOKEN_ONLY", true, tok.getTokenStatus(), null,
                    Boolean.TRUE.equals(tok.getPaused()), ambiguous));
        }
        return out;
    }

    static String cleanName(String name, String fallback) {
        if (name == null || name.isBlank()) return fallback;
        String n = name.trim();
        return n.endsWith(GRAPH_SUFFIX) ? n.substring(0, n.length() - GRAPH_SUFFIX.length()).trim() : n;
    }

    static String worstStatus(List<String> statuses) {
        if (statuses.contains("EXPIRED")) return "EXPIRED";
        if (statuses.contains("EXPIRING_SOON")) return "EXPIRING_SOON";
        if (statuses.contains("OK")) return "OK";
        return "UNKNOWN";
    }

    // ====================================================================== thu thập số liệu Facebook

    /** Mỗi 6 giờ (lần đầu 2 phút sau khi bật): page chưa có số liệu lấy 30 ngày, page đã có lấy 3 ngày gần nhất. */
    @Scheduled(fixedDelay = 6 * 3600_000L, initialDelay = 120_000L)
    public void scheduledCollect() {
        collectAll();
    }

    /** Thu thập cho mọi token page còn dùng được. Trả false nếu đang có lượt khác chạy. */
    public boolean collectAll() {
        if (!collecting.compareAndSet(false, true)) return false;
        try {
            List<SocialAccount> tokens = socialAccountRepository.findByAccountType("PAGE_TOKEN").stream()
                    .filter(a -> a.getAccessToken() != null && !a.getAccessToken().isBlank())
                    .filter(a -> !"EXPIRED".equalsIgnoreCase(a.getTokenStatus()))
                    .toList();
            int ok = 0;
            for (SocialAccount t : tokens) {
                try {
                    int days = statRepository.existsByGraphPageId(t.getPlatformAccountId()) ? 3 : 30;
                    collectPage(t, days);
                    ok++;
                    Thread.sleep(400);
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    break;
                } catch (Exception e) {
                    log.warn("[PageMonitor] Không lấy được số liệu page {}: {}", t.getPageName(), e.getMessage());
                }
            }
            lastCollectFinishedAt = LocalDateTime.now();
            log.info("[PageMonitor] Đã cập nhật số liệu {}/{} page", ok, tokens.size());
            return true;
        } finally {
            collecting.set(false);
        }
    }

    public void collectAllAsync() {
        Thread th = new Thread(this::collectAll, "page-monitor-collect");
        th.setDaemon(true);
        th.start();
    }

    public boolean isCollecting() {
        return collecting.get();
    }

    void collectPage(SocialAccount tokenAcc, int days) throws Exception {
        String pid = tokenAcc.getPlatformAccountId().trim();
        String token = tokenAcc.getAccessToken();
        long until = Instant.now().getEpochSecond();
        long since = Instant.now().minus(Duration.ofDays(Math.min(days, 90))).getEpochSecond();
        JsonNode res = get(pid + "/insights", Map.of("metric", PAGE_METRICS, "period", "day",
                "since", String.valueOf(since), "until", String.valueOf(until)), token);
        Map<LocalDate, PageDailyStat> byDate = new TreeMap<>();
        Long userId = tokenAcc.getUser() != null ? tokenAcc.getUser().getId() : null;
        for (JsonNode metric : res.path("data")) {
            String name = metric.path("name").asText();
            for (JsonNode v : metric.path("values")) {
                LocalDate date = statDateOf(v.path("end_time").asText(null));
                if (date == null || !v.path("value").isNumber()) continue;
                PageDailyStat row = byDate.computeIfAbsent(date, d -> statRepository.findByGraphPageIdAndStatDate(pid, d)
                        .orElseGet(() -> PageDailyStat.builder().graphPageId(pid).statDate(d).userId(userId).build()));
                applyMetric(row, name, v.path("value").asLong());
            }
        }
        JsonNode page = get(pid, Map.of("fields", "followers_count"), token);
        if (page.hasNonNull("followers_count")) {
            LocalDate today = LocalDate.now(VN);
            PageDailyStat row = byDate.computeIfAbsent(today, d -> statRepository.findByGraphPageIdAndStatDate(pid, d)
                    .orElseGet(() -> PageDailyStat.builder().graphPageId(pid).statDate(d).userId(userId).build()));
            row.setFollowers(page.get("followers_count").asInt());
        }
        LocalDateTime now = LocalDateTime.now();
        for (PageDailyStat row : byDate.values()) {
            row.setUpdatedAt(now);
            statRepository.save(row);
        }
    }

    /** end_time của Facebook là MỐC CUỐI ngày (00:00 giờ Thái Bình Dương hôm sau) → số liệu thuộc ngày trước đó. */
    static LocalDate statDateOf(String endTime) {
        if (endTime == null || endTime.isBlank()) return null;
        try {
            OffsetDateTime t = OffsetDateTime.parse(endTime, DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ssZ"));
            return t.toLocalDate().minusDays(1);
        } catch (Exception e) {
            return null;
        }
    }

    static void applyMetric(PageDailyStat row, String metric, long value) {
        switch (metric) {
            case "page_media_view" -> row.setViews(value);
            case "page_total_media_view_unique" -> row.setViewers(value);
            case "page_post_engagements" -> row.setEngagements(value);
            case "page_daily_follows_unique" -> row.setNewFollows((int) value);
            case "page_daily_unfollows_unique" -> row.setUnfollows((int) value);
            case "page_views_total" -> row.setPageViews((int) value);
            default -> { }
        }
    }

    // ====================================================================== tổng hợp

    /** Tổng 7 ngày gần nhất (đến hôm qua) và 7 ngày trước đó; người theo dõi lấy mốc chụp mới nhất. */
    static Map<String, Object> summarize(List<PageDailyStat> rows, LocalDate today) {
        LocalDate end = today.minusDays(1);
        LocalDate start = end.minusDays(6);
        LocalDate prevEnd = start.minusDays(1);
        LocalDate prevStart = prevEnd.minusDays(6);
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("views7", sum(rows, start, end, PageDailyStat::getViews));
        m.put("viewsPrev7", sum(rows, prevStart, prevEnd, PageDailyStat::getViews));
        m.put("viewers7", sum(rows, start, end, PageDailyStat::getViewers));
        m.put("engagements7", sum(rows, start, end, PageDailyStat::getEngagements));
        m.put("engagementsPrev7", sum(rows, prevStart, prevEnd, PageDailyStat::getEngagements));
        long follows = sum(rows, start, end, r -> r.getNewFollows() == null ? null : r.getNewFollows().longValue());
        long unfollows = sum(rows, start, end, r -> r.getUnfollows() == null ? null : r.getUnfollows().longValue());
        m.put("followDelta7", follows - unfollows);
        PageDailyStat latest = rows.stream().filter(r -> r.getFollowers() != null)
                .max(Comparator.comparing(PageDailyStat::getStatDate)).orElse(null);
        m.put("followers", latest != null ? latest.getFollowers() : null);
        m.put("hasStats", rows.stream().anyMatch(r -> r.getViews() != null));
        m.put("updatedAt", rows.stream().map(PageDailyStat::getUpdatedAt).filter(Objects::nonNull)
                .max(Comparator.naturalOrder()).orElse(null));
        return m;
    }

    private static long sum(List<PageDailyStat> rows, LocalDate from, LocalDate to,
                            java.util.function.Function<PageDailyStat, Long> f) {
        long s = 0;
        for (PageDailyStat r : rows) {
            if (r.getStatDate().isBefore(from) || r.getStatDate().isAfter(to)) continue;
            Long v = f.apply(r);
            if (v != null) s += v;
        }
        return s;
    }

    /** Bài hôm nay của page trong hàng đợi tool: đã đăng / còn chờ / lỗi và giờ bài kế tiếp. */
    static Map<String, Object> queueToday(List<PostQueue> posts, Set<String> pageIds, LocalDateTime now) {
        LocalDate today = now.toLocalDate();
        int published = 0, pending = 0, failed = 0;
        LocalDateTime next = null;
        for (PostQueue p : posts) {
            String target = p.getTargetFanpageId();
            if (target == null) continue;
            String pid = target.split(":", -1)[0].trim();
            if (!pageIds.contains(pid)) continue;
            String st = p.getStatus();
            if (("PUBLISHED".equals(st) || "WARNING".equals(st)) && p.getPublishedAt() != null
                    && p.getPublishedAt().toLocalDate().equals(today)) published++;
            else if ("FAILED".equals(st) && p.getUpdatedAt() != null && p.getUpdatedAt().toLocalDate().equals(today)) failed++;
            else if (("PENDING".equals(st) || "PROCESSING".equals(st)) && p.getScheduledAt() != null) {
                if (!p.getScheduledAt().toLocalDate().isAfter(today)) pending++;
                if (!p.getScheduledAt().isBefore(now.minusMinutes(5)) && (next == null || p.getScheduledAt().isBefore(next))) {
                    next = p.getScheduledAt();
                }
            }
        }
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("publishedToday", published);
        m.put("pendingToday", pending);
        m.put("failedToday", failed);
        m.put("nextAt", next);
        return m;
    }

    public Map<String, Object> overview(Long userId) {
        List<PageEntry> entries = buildEntries(socialAccountRepository.findByUserId(userId));
        LocalDate today = LocalDate.now(VN);
        Set<String> gids = entries.stream().map(PageEntry::graphPageId).filter(Objects::nonNull).collect(Collectors.toSet());
        Map<String, List<PageDailyStat>> statsBy = gids.isEmpty() ? Map.of()
                : statRepository.findByGraphPageIdInAndStatDateBetween(gids, today.minusDays(16), today).stream()
                .collect(Collectors.groupingBy(PageDailyStat::getGraphPageId));
        List<PostQueue> posts = postQueueService.getRecentQueueForUser(userId, 1, null);
        LocalDateTime now = LocalDateTime.now();
        List<Map<String, Object>> pages = new ArrayList<>();
        for (PageEntry e : entries) {
            Map<String, Object> row = entryMap(e);
            row.putAll(summarize(e.graphPageId() != null ? statsBy.getOrDefault(e.graphPageId(), List.of()) : List.of(), today));
            Set<String> ids = new HashSet<>();
            if (e.cookiePageId() != null) ids.add(e.cookiePageId());
            if (e.graphPageId() != null) ids.add(e.graphPageId());
            row.putAll(queueToday(posts, ids, now));
            pages.add(row);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("pages", pages);
        out.put("collecting", collecting.get());
        out.put("lastCollectFinishedAt", lastCollectFinishedAt);
        return out;
    }

    private static Map<String, Object> entryMap(PageEntry e) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("key", e.key());
        row.put("name", e.name());
        row.put("cookiePageId", e.cookiePageId());
        row.put("graphPageId", e.graphPageId());
        row.put("connectionIds", e.connectionIds());
        row.put("mode", e.mode());
        row.put("hasToken", e.hasToken());
        row.put("tokenStatus", e.tokenStatus());
        row.put("cookieStatus", e.cookieStatus());
        row.put("paused", e.paused());
        row.put("ambiguous", e.ambiguous());
        return row;
    }

    // ====================================================================== chi tiết 1 page

    public Map<String, Object> detail(Long userId, String key) {
        List<SocialAccount> accounts = socialAccountRepository.findByUserId(userId);
        PageEntry e = buildEntries(accounts).stream().filter(x -> x.key().equals(key)).findFirst()
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy page"));
        Map<String, Object> out = entryMap(e);
        LocalDate today = LocalDate.now(VN);
        List<PageDailyStat> rows = e.graphPageId() == null ? List.of()
                : statRepository.findByGraphPageIdAndStatDateBetweenOrderByStatDateAsc(e.graphPageId(), today.minusDays(31), today);
        out.putAll(summarize(rows, today));
        out.put("series", rows.stream().map(r -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("date", r.getStatDate());
            m.put("views", r.getViews());
            m.put("viewers", r.getViewers());
            m.put("engagements", r.getEngagements());
            m.put("newFollows", r.getNewFollows());
            m.put("unfollows", r.getUnfollows());
            m.put("followers", r.getFollowers());
            return m;
        }).toList());

        List<Map<String, Object>> posts = new ArrayList<>();
        String postsError = null;
        SocialAccount token = e.graphPageId() == null ? null : accounts.stream()
                .filter(a -> "PAGE_TOKEN".equals(a.getAccountType()) && e.graphPageId().equals(a.getPlatformAccountId()))
                .findFirst().orElse(null);
        if (token != null && !"EXPIRED".equalsIgnoreCase(token.getTokenStatus())) {
            try {
                posts = recentPosts(e.graphPageId(), token.getAccessToken(), 40);
            } catch (Exception ex) {
                postsError = ex.getMessage();
            }
        }
        out.put("posts", posts);
        out.put("postsError", postsError);
        out.put("goldenHours", goldenHours(posts));
        out.put("queue", queueToday(postQueueService.getRecentQueueForUser(userId, 1, null),
                new HashSet<>(Arrays.asList(Objects.requireNonNullElse(e.cookiePageId(), ""),
                        Objects.requireNonNullElse(e.graphPageId(), ""))), LocalDateTime.now()));
        return out;
    }

    private List<Map<String, Object>> recentPosts(String pid, String token, int limit) throws Exception {
        JsonNode res = get(pid + "/posts", Map.of("limit", String.valueOf(limit), "fields",
                "id,created_time,message,permalink_url,full_picture,shares,"
                        + "reactions.summary(true).limit(0),comments.summary(true).limit(0),"
                        + "insights.metric(post_media_view,post_total_media_view_unique)"), token);
        List<Map<String, Object>> out = new ArrayList<>();
        for (JsonNode p : res.path("data")) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", p.path("id").asText());
            m.put("createdTime", p.path("created_time").asText(null));
            String msg = p.path("message").asText("");
            m.put("message", msg.length() > 160 ? msg.substring(0, 160) + "…" : msg);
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

    /** Giờ đăng (giờ VN) → lượt xem trung bình mỗi bài, chỉ tính giờ có từ 2 bài trở lên; sắp giảm dần. */
    static List<Map<String, Object>> goldenHours(List<Map<String, Object>> posts) {
        Map<Integer, long[]> byHour = new TreeMap<>();
        for (Map<String, Object> p : posts) {
            Object ct = p.get("createdTime");
            if (ct == null) continue;
            try {
                int hour = OffsetDateTime.parse(ct.toString(), DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ssZ"))
                        .atZoneSameInstant(VN).getHour();
                long[] acc = byHour.computeIfAbsent(hour, h -> new long[2]);
                acc[0] += ((Number) p.getOrDefault("views", 0L)).longValue();
                acc[1]++;
            } catch (Exception ignored) {
                // created_time lạ → bỏ qua bài
            }
        }
        return byHour.entrySet().stream().filter(en -> en.getValue()[1] >= 2)
                .map(en -> {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("hour", en.getKey());
                    m.put("posts", en.getValue()[1]);
                    m.put("avgViews", en.getValue()[0] / en.getValue()[1]);
                    return m;
                })
                .sorted(Comparator.comparingLong((Map<String, Object> m) -> (Long) m.get("avgViews")).reversed())
                .toList();
    }

    // ====================================================================== HTTP

    private JsonNode get(String path, Map<String, String> query, String token) throws Exception {
        StringBuilder url = new StringBuilder(GRAPH).append('/').append(path).append('?');
        for (Map.Entry<String, String> q : query.entrySet()) {
            url.append(q.getKey()).append('=').append(URLEncoder.encode(q.getValue(), StandardCharsets.UTF_8)).append('&');
        }
        url.append("access_token=").append(URLEncoder.encode(token, StandardCharsets.UTF_8));
        HttpResponse<String> resp = http.send(HttpRequest.newBuilder(URI.create(url.toString()))
                .timeout(Duration.ofSeconds(25)).GET().build(), HttpResponse.BodyHandlers.ofString());
        JsonNode body = mapper.readTree(resp.body());
        if (body.has("error")) {
            throw new IllegalStateException(body.path("error").path("message").asText("Lỗi Graph API"));
        }
        return body;
    }
}
