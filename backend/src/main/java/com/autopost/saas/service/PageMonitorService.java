package com.autopost.saas.service;

import com.autopost.saas.entity.PageDailyStat;
import com.autopost.saas.entity.PostQueue;
import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.repository.PageDailyStatRepository;
import com.autopost.saas.repository.PostQueueRepository;
import com.autopost.saas.repository.SocialAccountRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.PageRequest;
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
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Trang "Theo dõi Page": gom các kết nối của cùng 1 page (cookie + token Graph), đọc số liệu Facebook
 * (lượt xem, người xem, tương tác, theo dõi) qua token page, lưu theo ngày vào page_daily_stats, kèm số
 * bài trong hàng đợi hôm nay của tool.
 *
 * Meta đã bỏ page_impressions / page_fans / post_impressions (2025) — chỉ dùng các chỉ số còn sống (đã dò thật
 * 13/12/2026): page_follows, page_media_view, page_total_media_view_unique, page_post_engagements, page_daily_follows_unique,
 * page_daily_unfollows_unique, page_views_total; bài: post_media_view, post_total_media_view_unique.
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class PageMonitorService {

    static final String GRAPH = "https://graph.facebook.com/v24.0";
    static final String PAGE_METRICS = "page_media_view,page_total_media_view_unique,page_post_engagements,"
            + "page_daily_follows_unique,page_daily_unfollows_unique,page_views_total";
    /** Số người theo dõi từng ngày (thay page_fans) — cho phép lấy bù cả những ngày app không chạy. */
    static final String FOLLOWERS_METRIC = "page_follows";
    /** Facebook chỉ cho xem tối đa 90 ngày mỗi lần gọi. */
    static final int HISTORY_DAYS = 89;
    static final ZoneId VN = ZoneId.of("Asia/Ho_Chi_Minh");
    static final String GRAPH_SUFFIX = " (Graph API)";

    private final SocialAccountRepository socialAccountRepository;
    private final PageDailyStatRepository statRepository;
    private final PostQueueService postQueueService;
    private final PostQueueRepository postQueueRepository;
    private final SocialAccountService socialAccountService;

    private final ObjectMapper mapper = new ObjectMapper();
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    private final AtomicBoolean collecting = new AtomicBoolean(false);
    private volatile CollectResult lastCollect;
    /** Page đã thử lấy bù cả quãng dài trong lần chạy này — mỗi page chỉ thử 1 lần sau mỗi lần khởi động. */
    private final Set<String> backfilled = ConcurrentHashMap.newKeySet();

    /** Kết quả lượt lấy số liệu gần nhất — để màn hình không báo "vừa cập nhật" khi thật ra không page nào lấy được. */
    public record CollectResult(LocalDateTime finishedAt, int ok, int total, int deadTokens, String error) {}

    // ====================================================================== gom page

    /** 1 page trên trang theo dõi = mọi kết nối cookie cùng page + kết nối token Graph của nó (nếu khớp rõ ràng). */
    public record PageEntry(String key, String name, String cookiePageId, String graphPageId, List<Long> connectionIds,
                            String mode, boolean hasToken, String tokenStatus, String cookieStatus,
                            boolean paused, boolean ambiguous, boolean cookieAlive) {}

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
        // Trùng tên nhưng chỉ còn 1 page đang chạy (page kia đã tạm dừng ở mọi Via) → token là của page đang chạy
        Map<String, String> activeOwner = new HashMap<>();
        cookiePagesByGraph.forEach((gid, ids) -> {
            if (ids.size() < 2) return;
            List<String> active = ids.stream().filter(id -> cookiePages.get(id).stream()
                    .anyMatch(c -> !Boolean.TRUE.equals(c.getPaused()))).toList();
            if (active.size() == 1) activeOwner.put(gid, active.get(0));
        });

        List<PageEntry> out = new ArrayList<>();
        Set<String> usedTokens = new HashSet<>();
        for (Map.Entry<String, List<SocialAccount>> e : cookiePages.entrySet()) {
            List<SocialAccount> conns = e.getValue();
            String gid = graphOf.get(e.getKey());
            boolean ambiguous = cookiePagesByGraph.getOrDefault(gid, Set.of()).size() > 1
                    && !e.getKey().equals(activeOwner.get(gid));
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
                    ambiguous,
                    conns.stream().anyMatch(c -> !Boolean.TRUE.equals(c.getPaused())
                            && !"EXPIRED".equals(c.getTokenStatus()) && !"CHECKPOINT".equals(c.getTokenStatus()))));
        }
        for (Map.Entry<String, SocialAccount> t : tokens.entrySet()) {
            if (usedTokens.contains(t.getKey())) continue;
            // token của page đã nằm trong nhóm mơ hồ → vẫn hiện riêng để không mất page, ghi chú mơ hồ
            boolean ambiguous = cookiePagesByGraph.getOrDefault(t.getKey(), Set.of()).size() > 1;
            SocialAccount tok = t.getValue();
            out.add(new PageEntry("g:" + t.getKey(), cleanName(tok.getPageName(), t.getKey()), null, t.getKey(),
                    List.of(tok.getId()), "TOKEN_ONLY", true, tok.getTokenStatus(), null,
                    Boolean.TRUE.equals(tok.getPaused()), ambiguous, false));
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

    /** Mỗi 6 giờ (lần đầu 2 phút sau khi bật): lấy từ ngày cuối đã có; page thiếu lịch sử thì lấy bù tối đa 89 ngày. */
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
            String error = null;
            List<SocialAccount> dead = new ArrayList<>();
            for (SocialAccount t : tokens) {
                if (FacebookGraphApiService.isAppRateLimited()) {
                    error = "App Meta đang hết hạn mức gọi, lượt sau sẽ lấy tiếp";
                    break;
                }
                try {
                    collectPage(t);
                    ok++;
                    Thread.sleep(400);
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    break;
                } catch (GraphError e) {
                    error = e.getMessage();
                    if (e.code == 4) FacebookGraphApiService.markAppRateLimited();
                    if (e.code == 190) {
                        dead.add(t);
                        socialAccountRepository.markTokenExpired(t.getId(), t.getAccessToken());
                    }
                    log.warn("[PageMonitor] Không lấy được số liệu page {}: {}", t.getPageName(), e.getMessage());
                } catch (Exception e) {
                    error = e.getMessage();
                    log.warn("[PageMonitor] Không lấy được số liệu page {}: {}", t.getPageName(), e.getMessage());
                }
            }
            alertDeadTokens(dead);
            lastCollect = new CollectResult(LocalDateTime.now(), ok, tokens.size(), dead.size(), error);
            log.info("[PageMonitor] Đã cập nhật số liệu {}/{} page", ok, tokens.size());
            return true;
        } finally {
            collecting.set(false);
        }
    }

    /** Nhiều token cùng hỏng (đổi mật khẩu) → gộp 1 tin nhắn, không nhắn từng page. */
    private void alertDeadTokens(List<SocialAccount> dead) {
        if (dead.isEmpty()) return;
        SocialAccount first = dead.get(0);
        String names = dead.stream().limit(5).map(a -> cleanName(a.getPageName(), a.getPlatformAccountId()))
                .collect(Collectors.joining(", "));
        String title = dead.size() == 1 ? names : dead.size() + " page (" + names + (dead.size() > 5 ? "…" : "") + ")";
        socialAccountService.publishGraphTokenAlert(SocialAccount.builder().id(first.getId()).pageName(title)
                .platformAccountId(first.getPlatformAccountId()).build(), "EXPIRED",
                "Facebook đã huỷ phiên đăng nhập của token");
    }

    public void collectAllAsync() {
        Thread th = new Thread(this::collectAll, "page-monitor-collect");
        th.setDaemon(true);
        th.start();
    }

    public boolean isCollecting() {
        return collecting.get();
    }

    /** Số ngày cần lấy: nối tiếp ngày cuối đã có; lịch sử chưa đủ 60 ngày thì thử lấy bù cả quãng 1 lần. */
    static int daysToFetch(LocalDate firstWithViews, LocalDate lastWithViews, LocalDate today, boolean alreadyBackfilled) {
        if (lastWithViews == null) return HISTORY_DAYS;
        boolean shortHistory = firstWithViews.isAfter(today.minusDays(60));
        if (shortHistory && !alreadyBackfilled) return HISTORY_DAYS;
        long gap = java.time.temporal.ChronoUnit.DAYS.between(lastWithViews, today) + 2;
        return (int) Math.max(3, Math.min(HISTORY_DAYS, gap));
    }

    void collectPage(SocialAccount tokenAcc) throws Exception {
        String pid = tokenAcc.getPlatformAccountId().trim();
        String token = tokenAcc.getAccessToken();
        LocalDate today = LocalDate.now(VN);
        Long userId = tokenAcc.getUser() != null ? tokenAcc.getUser().getId() : null;
        Map<LocalDate, PageDailyStat> stored = new HashMap<>();
        for (PageDailyStat r : statRepository.findByGraphPageIdAndStatDateBetweenOrderByStatDateAsc(
                pid, today.minusDays(HISTORY_DAYS + 2L), today)) stored.put(r.getStatDate(), r);
        List<LocalDate> withViews = stored.values().stream().filter(r -> r.getViews() != null)
                .map(PageDailyStat::getStatDate).sorted().toList();
        int days = daysToFetch(withViews.isEmpty() ? null : withViews.get(0),
                withViews.isEmpty() ? null : withViews.get(withViews.size() - 1), today, backfilled.contains(pid));

        long until = Instant.now().getEpochSecond();
        long since = Instant.now().minus(Duration.ofDays(days)).getEpochSecond();
        JsonNode res;
        try {
            res = insights(pid, PAGE_METRICS + "," + FOLLOWERS_METRIC, since, until, token);
        } catch (GraphError e) {
            if (e.code != 100) throw e;
            res = insights(pid, PAGE_METRICS, since, until, token); // page không hỗ trợ page_follows
        }
        backfilled.add(pid);
        Map<LocalDate, PageDailyStat> changed = new TreeMap<>();
        Function<LocalDate, PageDailyStat> rowOf = d -> changed.computeIfAbsent(d, x -> stored.getOrDefault(x,
                PageDailyStat.builder().graphPageId(pid).statDate(x).userId(userId).build()));
        for (JsonNode metric : res.path("data")) {
            String name = metric.path("name").asText();
            for (JsonNode v : metric.path("values")) {
                LocalDate date = statDateOf(v.path("end_time").asText(null));
                if (date == null || !v.path("value").isNumber()) continue;
                applyMetric(rowOf.apply(date), name, v.path("value").asLong());
            }
        }
        collectEarnings(pid, token, stored, today, rowOf);
        JsonNode page = get(pid, Map.of("fields", "followers_count"), token);
        if (page.hasNonNull("followers_count")) {
            rowOf.apply(today).setFollowers(page.get("followers_count").asInt());
        }
        LocalDateTime now = LocalDateTime.now();
        changed.values().forEach(r -> r.setUpdatedAt(now));
        statRepository.saveAll(changed.values());
    }

    /** Tiền gọi riêng: page chưa bật kiếm tiền hoặc thiếu quyền thì các số khác vẫn lấy bình thường. */
    private void collectEarnings(String pid, String token, Map<LocalDate, PageDailyStat> stored, LocalDate today,
                                 Function<LocalDate, PageDailyStat> rowOf) throws Exception {
        List<LocalDate> has = stored.values().stream().filter(r -> r.getEarningsMicros() != null)
                .map(PageDailyStat::getStatDate).sorted().toList();
        // Số ước tính còn bị Facebook chỉnh lại → luôn đọc lại ít nhất 7 ngày
        int days = has.isEmpty() ? HISTORY_DAYS : Math.max(7, daysToFetch(has.get(0), has.get(has.size() - 1), today, true));
        JsonNode res;
        try {
            res = insights(pid, PageEarnings.METRIC, Instant.now().minus(Duration.ofDays(days)).getEpochSecond(),
                    Instant.now().getEpochSecond(), token);
        } catch (GraphError e) {
            if (e.code == 190 || e.code == 4) throw e;
            log.info("[PageMonitor] Page {} không có số tiền: {}", pid, e.getMessage());
            return;
        }
        for (JsonNode metric : res.path("data")) {
            if (!PageEarnings.METRIC.equals(metric.path("name").asText())) continue;
            JsonNode sample = null;
            for (JsonNode v : metric.path("values")) {
                LocalDate date = statDateOf(v.path("end_time").asText(null));
                PageEarnings.Money m = PageEarnings.parse(v.path("value"));
                if (date == null || m == null) continue;
                PageDailyStat row = rowOf.apply(date);
                row.setEarningsMicros(m.micros());
                row.setEarningsCurrency(m.currency());
                sample = v;
            }
            // Meta không ghi đơn vị trong tài liệu → giữ 1 mẫu trong nhật ký để đối chiếu với trang Kiếm tiền
            if (sample != null && has.isEmpty()) log.info("[PageMonitor] Mẫu số tiền page {}: {}", pid, sample);
        }
    }

    private JsonNode insights(String pid, String metrics, long since, long until, String token) throws Exception {
        return get(pid + "/insights", Map.of("metric", metrics, "period", "day",
                "since", String.valueOf(since), "until", String.valueOf(until)), token);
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
            case FOLLOWERS_METRIC -> row.setFollowers((int) value);
            case "page_views_total" -> row.setPageViews((int) value);
            default -> { }
        }
    }

    // ====================================================================== tổng hợp

    /** Nhịp đăng qua tool (cookie lẫn Graph, kể cả page chưa có token): số bài từng ngày và lần đăng gần nhất. */
    record Posting(Map<LocalDate, Integer> byDay, LocalDateTime lastAt, Set<String> targets) {
        int total(LocalDate from, LocalDate to) {
            return byDay.entrySet().stream().filter(e -> !e.getKey().isBefore(from) && !e.getKey().isAfter(to))
                    .mapToInt(Map.Entry::getValue).sum();
        }
    }

    /** rows: [target_fanpage_id, ngày, số bài, giờ đăng cuối] — gộp theo ID page (phần trước dấu ":"). */
    static Map<String, Posting> postingByPage(List<Object[]> rows) {
        Map<String, Posting> out = new HashMap<>();
        for (Object[] r : rows) {
            if (r[0] == null || r[1] == null) continue;
            String target = r[0].toString();
            LocalDate day = LocalDate.parse(r[1].toString().substring(0, 10));
            out.merge(target.split(":", -1)[0].trim(),
                    new Posting(new TreeMap<>(Map.of(day, ((Number) r[2]).intValue())), (LocalDateTime) r[3], Set.of(target)),
                    PageMonitorService::merge);
        }
        return out;
    }

    private static Posting merge(Posting a, Posting b) {
        Map<LocalDate, Integer> days = new TreeMap<>(a.byDay());
        b.byDay().forEach((d, n) -> days.merge(d, n, Integer::sum));
        Set<String> targets = new HashSet<>(a.targets());
        targets.addAll(b.targets());
        LocalDateTime last = a.lastAt() == null || (b.lastAt() != null && b.lastAt().isAfter(a.lastAt())) ? b.lastAt() : a.lastAt();
        return new Posting(days, last, targets);
    }

    static Posting postingOf(PageEntry e, Map<String, Posting> by) {
        Posting out = new Posting(Map.of(), null, Set.of());
        for (String id : idsOf(e)) if (by.containsKey(id)) out = merge(out, by.get(id));
        return out;
    }

    static Set<String> idsOf(PageEntry e) {
        Set<String> ids = new LinkedHashSet<>();
        if (e.cookiePageId() != null) ids.add(e.cookiePageId());
        if (e.graphPageId() != null) ids.add(e.graphPageId());
        return ids;
    }

    /** Phần số liệu chung của 1 page, dùng cho cả bảng tổng quan và trang chi tiết. */
    static Map<String, Object> metrics(PageEntry e, List<PageDailyStat> rows, Posting posting, PageGrowth.Range range, LocalDateTime now) {
        PageGrowth.Window w7 = PageGrowth.window(rows, 7);
        LocalDate today = now.toLocalDate();
        boolean hasViews = rows.stream().anyMatch(r -> r.getViews() != null);
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("dataEnd", PageGrowth.dataEnd(rows));
        m.put("hasViews", hasViews);
        m.put("followers", rows.stream().filter(r -> r.getFollowers() != null)
                .max(Comparator.comparing(PageDailyStat::getStatDate)).map(PageDailyStat::getFollowers).orElse(null));
        m.put("growth", growthMap(w7, PageGrowth.window(rows, 30), PageGrowth.window(rows, range)));
        Map<String, Object> earnings = new LinkedHashMap<>();
        earnings.put("d7", PageEarnings.period(rows, 7));
        earnings.put("d30", PageEarnings.period(rows, 30));
        earnings.put("sel", PageEarnings.period(rows, range));
        m.put("earnings", earnings);
        m.put("postsSel", range.fixed() ? posting.total(range.from(), range.to()) : posting.total(today.minusDays(range.days() - 1L), today));
        m.put("posts7", posting.total(today.minusDays(6), today));
        m.put("posts30", posting.total(today.minusDays(29), today));
        m.put("lastPublishedAt", posting.lastAt());
        m.put("alerts", PageGrowth.alerts(new PageGrowth.Health(e.paused(), e.hasToken(), e.tokenStatus(),
                e.cookiePageId() != null, e.cookieAlive(), "EXPIRED".equals(e.cookieStatus()), posting.lastAt()), w7, hasViews, now));
        return m;
    }

    private static Map<String, Object> growthMap(PageGrowth.Window w7, PageGrowth.Window w30, PageGrowth.Window sel) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("d7", w7);
        m.put("d30", w30);
        m.put("sel", sel);
        return m;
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

    /** Page có token Graph còn sống: chỉ nhóm này lấy được số liệu mới từ Facebook. */
    static boolean hasLiveToken(PageEntry e) {
        return e.hasToken() && !"EXPIRED".equalsIgnoreCase(e.tokenStatus());
    }

    /** Mặc định chỉ tính page có token Graph còn sống; all = true hoặc không còn token nào sống thì hiện hết. */
    public Map<String, Object> overview(Long userId, boolean all, int days, LocalDate fromDate, LocalDate toDate) {
        PageGrowth.Range range = PageGrowth.Range.of(days, fromDate, toDate);
        List<PageEntry> every = buildEntries(socialAccountRepository.findByUserId(userId));
        List<PageEntry> live = every.stream().filter(PageMonitorService::hasLiveToken).toList();
        List<PageEntry> entries = all || live.isEmpty() ? every : live;
        LocalDate today = LocalDate.now(VN);
        Set<String> gids = entries.stream().map(PageEntry::graphPageId).filter(Objects::nonNull).collect(Collectors.toSet());
        LocalDate from = loadFrom(range, today);
        List<PageDailyStat> stats = gids.isEmpty() ? List.of()
                : statRepository.findByGraphPageIdInAndStatDateBetween(gids, from, today);
        Map<String, Object> out = buildOverview(entries, stats,
                postQueueRepository.countPublishedByTargetAndDay(userId, from.atStartOfDay()),
                postQueueService.getRecentQueueForUser(userId, 1, null), range, LocalDateTime.now());
        out.put("withoutGraph", every.size() - live.size());
        out.put("deadTokenPages", every.stream().filter(e -> e.hasToken() && !hasLiveToken(e)).count());
        out.put("showingAll", entries.size() == every.size());
        out.put("collecting", collecting.get());
        out.put("lastCollect", lastCollect);
        return out;
    }

    /** Ít nhất đủ 89 ngày cho kỳ 30 ngày và kỳ trước, cộng quãng trễ khi token hỏng; kỳ dài hơn thì đọc xa hơn. */
    private static LocalDate loadFrom(PageGrowth.Range range, LocalDate today) {
        LocalDate usual = today.minusDays(HISTORY_DAYS), need = range.loadFrom(today);
        return need.isBefore(usual) ? need : usual;
    }

    static Map<String, Object> buildOverview(List<PageEntry> entries, List<PageDailyStat> stats, List<Object[]> publishedRows,
                                             List<PostQueue> queue, PageGrowth.Range range, LocalDateTime now) {
        Map<String, List<PageDailyStat>> statsBy = stats.stream().collect(Collectors.groupingBy(PageDailyStat::getGraphPageId));
        Map<String, Posting> postingBy = postingByPage(publishedRows);
        List<Map<String, Object>> pages = new ArrayList<>();
        List<PageGrowth.Window> w7 = new ArrayList<>(), w30 = new ArrayList<>(), sel = new ArrayList<>();
        List<PageEarnings.Period> e7 = new ArrayList<>(), e30 = new ArrayList<>(), eSel = new ArrayList<>();
        Map<LocalDate, Integer> postDays = new TreeMap<>();
        for (PageEntry e : entries) {
            List<PageDailyStat> rows = e.graphPageId() == null ? List.of() : statsBy.getOrDefault(e.graphPageId(), List.of());
            Posting posting = postingOf(e, postingBy);
            Map<String, Object> row = entryMap(e);
            Map<String, Object> m = metrics(e, rows, posting, range, now);
            row.putAll(m);
            row.put("spark", PageGrowth.spark(rows, 30));
            row.putAll(queueToday(queue, idsOf(e), now));
            pages.add(row);
            w7.add(PageGrowth.window(rows, 7));
            w30.add(PageGrowth.window(rows, 30));
            e7.add(PageEarnings.period(rows, 7));
            e30.add(PageEarnings.period(rows, 30));
            sel.add(PageGrowth.window(rows, range));
            eSel.add(PageEarnings.period(rows, range));
            posting.byDay().forEach((d, n) -> postDays.merge(d, n, Integer::sum));
        }
        Map<String, Object> total = new LinkedHashMap<>();
        total.put("followers", pages.stream().map(p -> (Integer) p.get("followers")).filter(Objects::nonNull)
                .mapToLong(Integer::longValue).boxed().reduce(Long::sum).orElse(null));
        total.put("pagesWithFollowerCount", pages.stream().filter(p -> p.get("followers") != null).count());
        total.put("d7", PageGrowth.total(w7));
        total.put("d30", PageGrowth.total(w30));
        total.put("earnings7", PageEarnings.total(e7));
        total.put("earnings30", PageEarnings.total(e30));
        total.put("sel", PageGrowth.total(sel));
        total.put("earningsSel", PageEarnings.total(eSel));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("pages", pages);
        out.put("total", total);
        out.put("daily", PageGrowth.dailyTotals(statsBy.values()));
        out.put("postsDaily", postDays);
        out.put("dataUpdatedAt", stats.stream().map(PageDailyStat::getUpdatedAt).filter(Objects::nonNull)
                .max(Comparator.naturalOrder()).orElse(null));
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
        row.put("cookieAlive", e.cookieAlive());
        return row;
    }

    // ====================================================================== chi tiết 1 page

    public Map<String, Object> detail(Long userId, String key, int days, LocalDate fromDate, LocalDate toDate) {
        PageGrowth.Range range = PageGrowth.Range.of(days, fromDate, toDate);
        List<SocialAccount> accounts = socialAccountRepository.findByUserId(userId);
        PageEntry e = buildEntries(accounts).stream().filter(x -> x.key().equals(key)).findFirst()
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy page"));
        Map<String, Object> out = entryMap(e);
        LocalDate today = LocalDate.now(VN);
        LocalDate from = loadFrom(range, today);
        List<PageDailyStat> rows = e.graphPageId() == null ? List.of()
                : statRepository.findByGraphPageIdAndStatDateBetweenOrderByStatDateAsc(e.graphPageId(), from, today);
        Posting posting = postingOf(e, postingByPage(
                postQueueRepository.countPublishedByTargetAndDay(userId, from.atStartOfDay())));
        out.putAll(metrics(e, rows, posting, range, LocalDateTime.now()));
        out.put("series", rows.stream().map(PageMonitorService::point).toList());
        out.put("postsDaily", posting.byDay());
        out.put("queue", queueToday(postQueueService.getRecentQueueForUser(userId, 1, null), idsOf(e), LocalDateTime.now()));
        out.put("toolPosts", posting.targets().isEmpty() ? List.of()
                : postQueueRepository.findRecentPublishedByTargets(userId, posting.targets(), PageRequest.of(0, 12)).stream()
                .map(PageMonitorService::toolPost).toList());
        return out;
    }

    static Map<String, Object> point(PageDailyStat r) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("date", r.getStatDate());
        m.put("views", r.getViews());
        m.put("viewers", r.getViewers());
        m.put("engagements", r.getEngagements());
        m.put("newFollows", r.getNewFollows());
        m.put("unfollows", r.getUnfollows());
        m.put("followers", r.getFollowers());
        m.put("earnings", PageEarnings.amount(r.getEarningsMicros(), r.getEarningsCurrency()));
        return m;
    }

    private static Map<String, Object> toolPost(PostQueue p) {
        String text = p.getTitle() != null && !p.getTitle().isBlank() ? p.getTitle() : Objects.requireNonNullElse(p.getContent(), "");
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", p.getId());
        m.put("publishedAt", p.getPublishedAt());
        m.put("message", text.length() > 160 ? text.substring(0, 160) + "…" : text);
        m.put("url", p.getPublishedPostUrl());
        return m;
    }

    /** Bài gần đây + giờ vàng, đọc trực tiếp từ Facebook. Tách khỏi detail để trang chi tiết hiện ngay. */
    public Map<String, Object> detailPosts(Long userId, String key) {
        List<SocialAccount> accounts = socialAccountRepository.findByUserId(userId);
        PageEntry e = buildEntries(accounts).stream().filter(x -> x.key().equals(key)).findFirst()
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy page"));
        SocialAccount token = e.graphPageId() == null ? null : accounts.stream()
                .filter(a -> "PAGE_TOKEN".equals(a.getAccountType()) && e.graphPageId().equals(a.getPlatformAccountId()))
                .findFirst().orElse(null);
        List<Map<String, Object>> posts = List.of();
        String error = null;
        if (token != null && "EXPIRED".equalsIgnoreCase(token.getTokenStatus())) {
            error = "Token Graph hết hiệu lực";
        } else if (token != null) {
            try {
                posts = recentPosts(e.graphPageId(), token.getAccessToken(), 40);
            } catch (GraphError ex) {
                error = postsError(ex.code, ex.getMessage());
            } catch (Exception ex) {
                error = "Không kết nối được Facebook";
            }
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("posts", posts);
        out.put("goldenHours", goldenHours(posts));
        out.put("error", error);
        return out;
    }

    static String postsError(int code, String message) {
        if (code == 190) return "Token Graph hết hiệu lực";
        if (message != null && message.contains("pages_read_user_content")) {
            return "Token thiếu quyền pages_read_user_content, hãy tạo lại token và tick thêm quyền này";
        }
        return message;
    }

    private List<Map<String, Object>> recentPosts(String pid, String token, int limit) throws Exception {
        try {
            // gọi riêng dưới tên "money": không ghi rõ kỳ thì Facebook không trả tiền cả đời bài
            return recentPosts(pid, token, limit, ",insights.metric(" + PageEarnings.METRIC + ").period(lifetime).as(money)");
        } catch (GraphError e) {
            if (e.code == 190 || e.code == 4 || postsError(e.code, e.getMessage()).contains("pages_read_user_content")) throw e;
            log.info("[PageMonitor] Page {} không lấy được tiền từng bài: {}", pid, e.getMessage());
            return recentPosts(pid, token, limit, ""); // page không được xem tiền → vẫn lấy tương tác
        }
    }

    private List<Map<String, Object>> recentPosts(String pid, String token, int limit, String moneyField) throws Exception {
        JsonNode res = get(pid + "/posts", Map.of("limit", String.valueOf(limit), "fields",
                "id,created_time,message,permalink_url,full_picture,shares,"
                        + "reactions.summary(true).limit(0),comments.summary(true).limit(0),"
                        + "insights.metric(post_media_view,post_total_media_view_unique)" + moneyField), token);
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
            Long views = null, viewers = null; // thiếu quyền read_insights → không có, không phải 0
            PageEarnings.Money money = PageEarnings.parse(p.path("money").path("data").path(0).path("values").path(0).path("value"));
            for (JsonNode ins : p.path("insights").path("data")) {
                JsonNode value = ins.path("values").path(0).path("value");
                Long v = value.isNumber() ? value.asLong() : null;
                if ("post_media_view".equals(ins.path("name").asText())) views = v;
                if ("post_total_media_view_unique".equals(ins.path("name").asText())) viewers = v;
            }
            m.put("views", views);
            m.put("viewers", viewers);
            m.put("earnings", money == null ? null : PageEarnings.amount(money.micros(), money.currency()));
            m.put("earningsCurrency", money == null ? null : money.currency());
            out.add(m);
        }
        return out;
    }

    /** Giờ đăng (giờ VN) → lượt xem trung bình mỗi bài, chỉ tính giờ có từ 2 bài trở lên; sắp giảm dần. */
    static List<Map<String, Object>> goldenHours(List<Map<String, Object>> posts) {
        Map<Integer, long[]> byHour = new TreeMap<>();
        for (Map<String, Object> p : posts) {
            Object ct = p.get("createdTime");
            if (ct == null || p.get("views") == null) continue;
            try {
                int hour = OffsetDateTime.parse(ct.toString(), DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ssZ"))
                        .atZoneSameInstant(VN).getHour();
                long[] acc = byHour.computeIfAbsent(hour, h -> new long[2]);
                acc[0] += ((Number) p.get("views")).longValue();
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
            throw new GraphError(body.path("error").path("code").asInt(), body.path("error").path("message").asText("Lỗi Graph API"));
        }
        return body;
    }

    static class GraphError extends IllegalStateException {
        final int code;

        GraphError(int code, String message) {
            super(message);
            this.code = code;
        }
    }
}
