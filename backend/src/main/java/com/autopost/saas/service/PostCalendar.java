package com.autopost.saas.service;

import com.autopost.saas.entity.FacebookSchedule;
import com.autopost.saas.entity.SocialAccount;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.YearMonth;
import java.time.ZoneId;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Lịch tháng theo Via (phần tính thuần, không đụng CSDL).
 * Bài đã đăng nằm ở ngày đăng thật; bài chưa đăng nằm ở ngày hẹn, riêng bài chờ đã quá giờ
 * được tính vào hôm nay vì scheduler sẽ đăng ngay khi tới lượt.
 */
public final class PostCalendar {

    /** Bài đăng bằng token Graph, không đi qua Via nào. */
    public static final String GRAPH = "graph";
    /** Kết nối đã bị xoá nên không còn biết Via. */
    public static final String UNKNOWN = "unknown";
    static final int PREVIEW = 3;

    private PostCalendar() {}

    public enum Bucket { published, waiting, review, failed }

    /**
     * Đường đăng: GRAPH = token Graph API (gồm lịch gửi thẳng cho Meta), COOKIE = trình duyệt Playwright,
     * MIXED = tường page qua Graph còn phần nhóm qua cookie. Bài chưa đăng là đường dự kiến theo cài đặt hiện tại.
     */
    public enum Channel { GRAPH, COOKIE, MIXED;
        boolean matches(Channel wanted) { return wanted == null || this == wanted || this == MIXED; }
    }

    /** id âm = lịch Meta (bảng facebook_schedule), để không trùng id bài trong hàng đợi. */
    public record Item(Long id, String status, Bucket bucket, LocalDateTime at, boolean overdue, String via, String pageId,
                       String pageName, String groups, String title, String url, String error, String postType, Channel channel) {}

    private static final Set<String> CARRIES_OVER = Set.of("PENDING", "PROCESSING", "PENDING_APPROVAL");

    static Bucket bucketOf(String status) {
        return switch (status) {
            case "PUBLISHED", "WARNING" -> Bucket.published;
            case "FAILED" -> Bucket.failed;
            case "PENDING_APPROVAL", "NEEDS_REVIEW", "META_UNCONFIRMED" -> Bucket.review;
            default -> Bucket.waiting;
        };
    }

    /** Via thật đứng sau 1 kết nối: Via được gán, nếu không có thì nick có cùng c_user. */
    static Map<Long, String> viaByConnection(Collection<SocialAccount> accounts) {
        Map<Long, SocialAccount> byId = accounts.stream().collect(Collectors.toMap(SocialAccount::getId, Function.identity()));
        Map<String, Long> profileByCUser = new HashMap<>();
        for (SocialAccount a : accounts) {
            String cUser = isProfile(a) ? NickThrottleService.extractCUser(a) : null;
            if (cUser != null) profileByCUser.merge(cUser, a.getId(), Math::min);
        }
        Map<Long, String> out = new HashMap<>();
        for (SocialAccount a : accounts) out.put(a.getId(), viaOf(a, byId, profileByCUser));
        return out;
    }

    private static String viaOf(SocialAccount start, Map<Long, SocialAccount> byId, Map<String, Long> profileByCUser) {
        SocialAccount a = start;
        // Nhóm có thể trỏ tới Page rồi Page mới trỏ tới Via; giới hạn số bước phòng khi trỏ vòng
        for (int hop = 0; a != null && hop < 4; hop++) {
            if ("PAGE_TOKEN".equals(a.getAccountType())) return GRAPH;
            if (isProfile(a)) return String.valueOf(a.getId());
            SocialAccount next = a.getPostingIdentityAccountId() == null ? null : byId.get(a.getPostingIdentityAccountId());
            if (next == null) {
                Long profile = profileByCUser.get(Objects.requireNonNullElse(NickThrottleService.extractCUser(a), ""));
                return profile == null ? UNKNOWN : String.valueOf(profile);
            }
            a = next;
        }
        return UNKNOWN;
    }

    static boolean isProfile(SocialAccount a) {
        return "PERSONAL_PROFILE_COOKIE".equals(a.getAccountType());
    }

    static String nameOf(SocialAccount a) {
        String name = a.getPageName() == null || a.getPageName().isBlank() ? a.getPlatformAccountId() : a.getPageName();
        return name == null ? "" : name.replaceFirst("^👤\\s*Nick Cá Nhân\\s*\\((.*)\\)$", "$1").trim();
    }

    /** rows: cột theo thứ tự của PostQueueRepository.findPublishedForCalendar / findOpenForCalendar. */
    public static List<Item> items(List<Object[]> rows, Collection<SocialAccount> accounts, LocalDateTime now) {
        Map<Long, String> viaByConn = viaByConnection(accounts);
        Map<String, String> pageNames = new HashMap<>();
        Map<String, String> groupNames = new HashMap<>();
        Map<Long, String> connNames = new HashMap<>();
        Map<Long, SocialAccount> byId = new HashMap<>();
        Map<String, String> cookiePageByGraphId = cookiePageByGraphId(accounts);
        Set<String> liveTokens = accounts.stream().filter(a -> "PAGE_TOKEN".equals(a.getAccountType()) && !"EXPIRED".equalsIgnoreCase(a.getTokenStatus())
                && a.getAccessToken() != null && !a.getAccessToken().isBlank()).map(SocialAccount::getPlatformAccountId).collect(Collectors.toSet());
        for (SocialAccount a : accounts) {
            connNames.put(a.getId(), nameOf(a));
            byId.put(a.getId(), a);
            if (a.getPlatformAccountId() == null) continue;
            ("FACEBOOK_GROUP".equals(a.getPlatform()) ? groupNames : pageNames).putIfAbsent(a.getPlatformAccountId(), nameOf(a));
        }
        List<Item> out = new ArrayList<>(rows.size());
        for (Object[] r : rows) {
            String status = (String) r[1];
            Bucket bucket = bucketOf(status);
            LocalDateTime at = (LocalDateTime) (bucket == Bucket.published ? r[4] : r[3]);
            if (at == null) continue;
            boolean overdue = CARRIES_OVER.contains(status) && at.toLocalDate().isBefore(now.toLocalDate());

            String target = r[2] == null ? "" : (String) r[2];
            String[] parts = target.split(":");
            Long conn = parts.length > 2 && parts[2].matches("\\d{1,18}") ? Long.valueOf(parts[2]) : null;
            boolean personal = "PERSONAL_PROFILE".equals(parts[0]);
            String pageName = personal ? "Nick cá nhân" : conn != null && connNames.containsKey(conn) ? connNames.get(conn)
                    : pageNames.getOrDefault(parts[0], parts[0]);
            String via = conn == null ? UNKNOWN : viaByConn.getOrDefault(conn, parts[1].equals("PAGE_TOKEN") ? GRAPH : UNKNOWN);

            String title = oneLine((String) r[5]);
            if (title.isEmpty()) title = oneLine((String) r[6]);
            out.add(new Item(((Number) r[0]).longValue(), status, bucket, at, overdue, via, cookiePageByGraphId.getOrDefault(parts[0], parts[0]), pageName,
                    groupLabel((String) r[7], groupNames), title.length() > 120 ? title.substring(0, 120) + "…" : title,
                    (String) r[8], bucket == Bucket.published ? null : (String) r[9], (String) r[10],
                    channelOf(parts, conn == null ? null : byId.get(conn), liveTokens, bucket, (String) r[7], (String) r[10], (String) r[11])));
        }
        return out;
    }

    /** Theo đúng luật chọn đường của PostQueueService: nhóm luôn đi cookie, tường page đi Graph khi bật công tắc và token còn sống. */
    private static Channel channelOf(String[] target, SocialAccount conn, Set<String> liveTokens, Bucket bucket, String groups, String postType, String fbPostId) {
        if (target.length > 1 && "PAGE_TOKEN".equals(target[1])) return Channel.GRAPH;
        boolean hasGroups = groups != null && !groups.isBlank();
        if (hasGroups && groups.startsWith("GROUP_ONLY")) return Channel.COOKIE;
        boolean wallViaGraph;
        if (bucket == Bucket.published) {
            wallViaGraph = fbPostId != null && !fbPostId.isBlank(); // chỉ đăng qua Graph mới lưu mã bài
        } else {
            String graphId = conn == null ? null : conn.getGraphPageId() != null && !conn.getGraphPageId().isBlank()
                    ? conn.getGraphPageId().trim() : conn.getPlatformAccountId();
            wallViaGraph = conn != null && liveTokens.contains(graphId)
                    && ("STORY".equals(postType) || Boolean.TRUE.equals(conn.getGraphPosting()));
        }
        return !wallViaGraph ? Channel.COOKIE : hasGroups ? Channel.MIXED : Channel.GRAPH;
    }

    /** Page có ID khác nhau giữa cookie và Graph: quy về ID cookie để bộ lọc page không tách đôi (bỏ qua nếu trỏ tới nhiều page). */
    private static Map<String, String> cookiePageByGraphId(Collection<SocialAccount> accounts) {
        Map<String, Set<String>> all = new HashMap<>();
        for (SocialAccount a : accounts) {
            if (a.getGraphPageId() == null || a.getGraphPageId().isBlank() || a.getPlatformAccountId() == null || "PAGE_TOKEN".equals(a.getAccountType())) continue;
            all.computeIfAbsent(a.getGraphPageId().trim(), k -> new HashSet<>()).add(a.getPlatformAccountId());
        }
        Map<String, String> out = new HashMap<>();
        all.forEach((graphId, pages) -> { if (pages.size() == 1) out.put(graphId, pages.iterator().next()); });
        return out;
    }

    /** Lịch đã gửi thẳng cho Meta: không nằm trong hàng đợi của app nên phải đọc riêng. */
    public static List<Item> metaItems(List<FacebookSchedule> schedules, Collection<SocialAccount> accounts, LocalDateTime now) {
        Map<String, String> cookiePage = cookiePageByGraphId(accounts);
        List<Item> out = new ArrayList<>(schedules.size());
        for (FacebookSchedule s : schedules) {
            LocalDateTime at = LocalDateTime.ofInstant(Instant.ofEpochSecond(s.getPublishAt()), ZoneId.systemDefault());
            String status = switch (String.valueOf(s.getState())) {
                case "PUBLISHED" -> "PUBLISHED";
                case "REJECTED" -> "FAILED";
                case "CONFIRMED" -> at.isAfter(now) ? "META_SCHEDULED" : "META_UNCONFIRMED";
                default -> "META_UNCONFIRMED";
            };
            String pageId = s.getPageId() == null ? "" : s.getPageId();
            String title = oneLine(s.getPreview());
            out.add(new Item(-s.getId(), status, bucketOf(status), at, false, GRAPH, cookiePage.getOrDefault(pageId, pageId),
                    s.getPageName() == null ? pageId : s.getPageName(), null, title.length() > 120 ? title.substring(0, 120) + "…" : title,
                    null, "FAILED".equals(status) ? s.getDetail() : null, s.getKind(), Channel.GRAPH));
        }
        return out;
    }

    private static String oneLine(String s) {
        return s == null ? "" : s.replaceAll("\\s+", " ").trim();
    }

    private static String groupLabel(String raw, Map<String, String> names) {
        if (raw == null || raw.isBlank()) return null;
        return Arrays.stream(raw.replaceFirst("^GROUP_ONLY(_ANON)?:", "").split(",")).map(String::trim)
                .filter(g -> !g.isEmpty()).map(g -> names.getOrDefault(g, g)).distinct().collect(Collectors.joining(", "));
    }

    static LocalDate dayOf(Item i, LocalDateTime now) {
        return i.overdue() ? now.toLocalDate() : i.at().toLocalDate();
    }

    /** Lỗi và việc cần xử lý lên trước, rồi tới bài chờ, bài đã đăng; trong mỗi loại xếp theo giờ. */
    private static final Comparator<Item> IMPORTANT_FIRST = Comparator
            .comparingInt((Item i) -> switch (i.bucket()) { case failed -> 0; case review -> 1; case waiting -> 2; case published -> 3; })
            .thenComparing(Item::at).thenComparing(Item::id);

    public static Map<String, Object> month(List<Item> all, Collection<SocialAccount> accounts, YearMonth month,
                                            String via, String pageId, Channel channel, LocalDateTime now) {
        List<Item> inMonth = all.stream().filter(i -> YearMonth.from(dayOf(i, now)).equals(month)).toList();

        Map<String, Integer> perVia = new HashMap<>();
        inMonth.forEach(i -> perVia.merge(i.via(), 1, Integer::sum));
        List<Map<String, Object>> vias = new ArrayList<>();
        accounts.stream().filter(PostCalendar::isProfile).sorted(Comparator.comparing(PostCalendar::nameOf, String.CASE_INSENSITIVE_ORDER))
                .forEach(a -> vias.add(option(String.valueOf(a.getId()), nameOf(a), perVia.getOrDefault(String.valueOf(a.getId()), 0))));
        if (perVia.containsKey(UNKNOWN)) vias.add(option(UNKNOWN, "Kết nối đã xoá", perVia.get(UNKNOWN)));

        List<Item> ofVia = inMonth.stream().filter(i -> via == null || via.equals(i.via())).toList();
        Map<String, List<Item>> byPage = ofVia.stream().collect(Collectors.groupingBy(Item::pageId));
        List<Map<String, Object>> pages = byPage.entrySet().stream()
                .map(e -> option(e.getKey(), e.getValue().get(0).pageName(), e.getValue().size()))
                .sorted(Comparator.comparing((Map<String, Object> m) -> (Integer) m.get("count")).reversed()
                        .thenComparing(m -> (String) m.get("name"))).toList();

        List<Item> ofPage = ofVia.stream().filter(i -> pageId == null || pageId.equals(i.pageId())).toList();
        Map<String, Object> channels = new LinkedHashMap<>();
        channels.put("ALL", ofPage.size());
        for (Channel c : List.of(Channel.COOKIE, Channel.GRAPH)) channels.put(c.name(), (int) ofPage.stream().filter(i -> i.channel().matches(c)).count());
        List<Item> shown = ofPage.stream().filter(i -> i.channel().matches(channel)).toList();
        Map<String, Object> days = new TreeMap<>();
        shown.stream().collect(Collectors.groupingBy(i -> dayOf(i, now))).forEach((day, list) -> {
            Map<String, Object> d = counts(list);
            d.put("graph", (int) list.stream().filter(i -> i.channel() != Channel.COOKIE).count());
            d.put("items", list.stream().sorted(IMPORTANT_FIRST).limit(PREVIEW).toList());
            days.put(day.toString(), d);
        });
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("month", month.toString());
        out.put("total", counts(shown));
        out.put("vias", vias);
        out.put("pages", pages);
        out.put("channels", channels);
        out.put("days", days);
        return out;
    }

    public static List<Item> day(List<Item> all, LocalDate day, String via, String pageId, Channel channel, LocalDateTime now) {
        return all.stream().filter(i -> dayOf(i, now).equals(day))
                .filter(i -> via == null || via.equals(i.via())).filter(i -> pageId == null || pageId.equals(i.pageId()))
                .filter(i -> i.channel().matches(channel))
                .sorted(Comparator.comparing(Item::at).thenComparing(Item::id)).toList();
    }

    private static Map<String, Object> counts(List<Item> list) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (Bucket b : Bucket.values()) m.put(b.name(), (int) list.stream().filter(i -> i.bucket() == b).count());
        return m;
    }

    private static Map<String, Object> option(String id, String name, int count) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", id);
        m.put("name", name);
        m.put("count", count);
        return m;
    }
}
