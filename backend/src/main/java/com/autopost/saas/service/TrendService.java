package com.autopost.saas.service;

import com.autopost.saas.entity.AppSetting;
import com.autopost.saas.entity.ContentLane;
import com.autopost.saas.entity.TrendItem;
import com.autopost.saas.entity.ViralSource;
import com.autopost.saas.repository.AppSettingRepository;
import com.autopost.saas.repository.ContentLaneRepository;
import com.autopost.saas.repository.TrendItemRepository;
import com.autopost.saas.repository.ViralSourceRepository;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.text.Normalizer;
import java.time.*;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * Trang "Xu hướng": gom cái người Việt đang quan tâm từ
 *  - Google Trends "Đang thịnh hành" (trang đầy đủ ~150 từ khoá/24h, dữ liệu nằm sẵn trong HTML — RSS chỉ có 10),
 *  - danh sách "tin xem nhiều" của VnExpress, Tuổi Trẻ.
 * Mỗi xu hướng được gắn vào tuyến content theo chủ đề Google + từ khoá tuyến + tên tỉnh của nguồn trong tuyến.
 * Xu hướng mới nổi đủ lớn khớp tuyến → báo Telegram.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class TrendService {

    public static final String GOOGLE = "GOOGLE";
    static final String KEY_LANE_CATEGORIES = "trends.lane_categories";
    static final String KEY_ALERT_ENABLED = "trends.alert_enabled";
    static final String KEY_ALERT_MIN_VOLUME = "trends.alert_min_volume";
    static final long DEFAULT_ALERT_MIN_VOLUME = 2000;
    static final int SPORTS = 17;

    /** Mã chủ đề của Google Trends "Đang thịnh hành". */
    public static final Map<Integer, String> CATEGORIES = new LinkedHashMap<>();
    static {
        CATEGORIES.put(1, "Xe cộ");
        CATEGORIES.put(2, "Làm đẹp & thời trang");
        CATEGORIES.put(3, "Kinh doanh & tài chính");
        CATEGORIES.put(4, "Giải trí");
        CATEGORIES.put(5, "Ăn uống");
        CATEGORIES.put(6, "Game");
        CATEGORIES.put(7, "Sức khoẻ");
        CATEGORIES.put(8, "Sở thích");
        CATEGORIES.put(9, "Việc làm & giáo dục");
        CATEGORIES.put(10, "Pháp luật & nhà nước");
        CATEGORIES.put(11, "Khác");
        CATEGORIES.put(13, "Thú cưng & động vật");
        CATEGORIES.put(14, "Chính trị");
        CATEGORIES.put(15, "Khoa học");
        CATEGORIES.put(16, "Mua sắm");
        CATEGORIES.put(17, "Thể thao");
        CATEGORIES.put(18, "Công nghệ");
        CATEGORIES.put(19, "Du lịch & giao thông");
        CATEGORIES.put(20, "Thời tiết & khí hậu");
    }

    record NewsSite(String code, String name, String url, String linkClass, String base) {}

    static final List<NewsSite> NEWS_SITES = List.of(
            new NewsSite("VNEXPRESS", "VnExpress", "https://vnexpress.net/tin-xem-nhieu", "title-news", "https://vnexpress.net"),
            new NewsSite("TUOITRE", "Tuổi Trẻ", "https://tuoitre.vn/tin-xem-nhieu.htm", "box-category-link-title", "https://tuoitre.vn"));

    private static final String GOOGLE_URL = "https://trends.google.com/trending?geo=VN&hours=24&hl=vi";
    private static final String UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36";
    private static final ZoneId VN = ZoneId.of("Asia/Ho_Chi_Minh");

    private final TrendItemRepository repository;
    private final ContentLaneRepository laneRepository;
    private final ViralSourceRepository sourceRepository;
    private final AppSettingRepository settings;
    private final ApplicationEventPublisher events;
    private final ObjectMapper mapper = new ObjectMapper();
    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(15)).followRedirects(HttpClient.Redirect.NORMAL).build();

    private volatile LocalDateTime lastRefreshAt;
    private volatile Map<String, String> lastErrors = Map.of();

    // ====================================================================== thu thập

    @Scheduled(fixedDelay = 30 * 60_000L, initialDelay = 90_000L)
    public void scheduledRefresh() {
        try {
            refresh();
        } catch (Exception e) {
            log.warn("[Trends] Làm mới xu hướng lỗi: {}", e.getMessage());
        }
    }

    public synchronized Map<String, Object> refresh() {
        LocalDateTime now = LocalDateTime.now(VN);
        boolean firstRun = repository.count() == 0;
        Map<String, String> errors = new LinkedHashMap<>();
        List<TrendItem> fresh = new ArrayList<>();
        int google = 0, news = 0;

        try {
            List<TrendItem> items = parseGoogle(get(GOOGLE_URL));
            if (items.isEmpty()) errors.put(GOOGLE, "Google Trends không trả xu hướng nào (có thể đã đổi giao diện)");
            for (TrendItem t : items) {
                if (isLottery(t)) continue; // xổ số: ngày nào cũng lên top, không dùng được → không lưu, không báo
                if (upsert(t, now)) fresh.add(t);
            }
            google = items.size();
        } catch (Exception e) {
            errors.put(GOOGLE, e.getMessage());
            log.warn("[Trends] Google Trends lỗi: {}", e.getMessage());
        }
        for (NewsSite site : NEWS_SITES) {
            try {
                List<TrendItem> items = parseMostRead(get(site.url()), site);
                if (items.isEmpty()) errors.put(site.code(), site.name() + " không trả bài nào");
                for (TrendItem t : items) if (!isLottery(t)) upsert(t, now);
                news += items.size();
            } catch (Exception e) {
                errors.put(site.code(), e.getMessage());
                log.warn("[Trends] {} lỗi: {}", site.name(), e.getMessage());
            }
        }
        repository.deleteOlderThan(now.minusDays(7));
        lastRefreshAt = now;
        lastErrors = errors;

        int alerted = firstRun ? markAlertedSilently(fresh) : alertNew(fresh);
        log.info("[Trends] Đã cập nhật {} xu hướng Google, {} tin xem nhiều; {} xu hướng mới, báo Telegram {}",
                google, news, fresh.size(), alerted);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("google", google);
        out.put("news", news);
        out.put("newCount", fresh.size());
        out.put("alerted", alerted);
        out.put("errors", errors);
        return out;
    }

    /** true nếu là xu hướng mới thấy lần đầu. */
    private boolean upsert(TrendItem t, LocalDateTime now) {
        Optional<TrendItem> existing = repository.findBySourceAndItemKey(t.getSource(), t.getItemKey());
        TrendItem row = existing.orElse(t);
        if (existing.isPresent()) {
            row.setTitle(t.getTitle());
            row.setUrl(t.getUrl());
            row.setCategories(t.getCategories());
            row.setVolume(t.getVolume());
            row.setGrowthPct(t.getGrowthPct());
            row.setRankNo(t.getRankNo());
            row.setStartedAt(t.getStartedAt());
            row.setEndedAt(t.getEndedAt());
            row.setRelated(t.getRelated());
        } else {
            row.setFirstSeenAt(now);
            row.setAlerted(!GOOGLE.equals(row.getSource())); // chỉ xu hướng Google mới báo Telegram
        }
        row.setLastSeenAt(now);
        TrendItem saved = repository.save(row);
        if (existing.isEmpty()) t.setId(saved.getId());
        return existing.isEmpty();
    }

    private String get(String url) throws Exception {
        HttpRequest req = HttpRequest.newBuilder(URI.create(url))
                .timeout(Duration.ofSeconds(30))
                .header("User-Agent", UA)
                .header("Accept-Language", "vi-VN,vi;q=0.9")
                .GET().build();
        HttpResponse<String> res = http.send(req, HttpResponse.BodyHandlers.ofString());
        if (res.statusCode() != 200) throw new IllegalStateException("HTTP " + res.statusCode());
        return res.body();
    }

    private static final Pattern DS0 = Pattern.compile(
            "AF_initDataCallback\\(\\{key: 'ds:0', hash: '[^']*', data:(.*?), sideChannel: \\{\\}\\}\\);</script>", Pattern.DOTALL);

    /** Danh sách xu hướng Google nằm trong AF_initDataCallback ds:0: [null, [[từ khoá, _, "VN", [bắt đầu], [kết thúc], _, lượng tìm, _, %tăng, [liên quan], [chủ đề], …], …]]. */
    static List<TrendItem> parseGoogle(String html) throws Exception {
        List<TrendItem> out = new ArrayList<>();
        Matcher m = DS0.matcher(html);
        if (!m.find()) return out;
        JsonNode list = new ObjectMapper().readTree(m.group(1)).path(1);
        for (JsonNode it : list) {
            String title = it.path(0).asText("").trim();
            if (title.isEmpty()) continue;
            List<String> related = new ArrayList<>();
            for (JsonNode r : it.path(9)) {
                String s = r.asText("").trim();
                if (!s.isEmpty() && !s.equalsIgnoreCase(title) && related.size() < 8) related.add(s);
            }
            List<String> cats = new ArrayList<>();
            for (JsonNode c : it.path(10)) cats.add(String.valueOf(c.asInt()));
            out.add(TrendItem.builder()
                    .source(GOOGLE)
                    .itemKey(cut(normalize(title), 300))
                    .title(cut(title, 500))
                    .url("https://www.google.com/search?q=" + java.net.URLEncoder.encode(title, java.nio.charset.StandardCharsets.UTF_8))
                    .categories(String.join(",", cats))
                    .volume(it.path(6).isNumber() ? it.path(6).asLong() : null)
                    .growthPct(it.path(8).isNumber() ? it.path(8).asInt() : null)
                    .startedAt(epoch(it.path(3).path(0)))
                    .endedAt(epoch(it.path(4).path(0)))
                    .related(String.join("\n", related))
                    .alerted(false)
                    .build());
        }
        return out;
    }

    static List<TrendItem> parseMostRead(String html, NewsSite site) {
        List<TrendItem> out = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        Pattern tag = Pattern.compile("<h3 class=\"" + site.linkClass() + "\">\\s*(<a\\b[^>]*>)|(<a\\b[^>]*class=\"[^\"]*" + site.linkClass() + "[^\"]*\"[^>]*>)");
        Matcher m = tag.matcher(html);
        int rank = 0;
        while (m.find() && out.size() < 30) {
            String a = m.group(1) != null ? m.group(1) : m.group(2);
            Matcher h = Pattern.compile("href=\"([^\"]+)\"").matcher(a);
            Matcher t = Pattern.compile("title=\"([^\"]+)\"").matcher(a);
            if (!h.find() || !t.find()) continue;
            String url = h.group(1).startsWith("http") ? h.group(1) : site.base() + h.group(1);
            if (!seen.add(url)) continue;
            String title = unescape(unescape(t.group(1))).trim();
            if (title.length() < 15) continue;
            rank++;
            out.add(TrendItem.builder()
                    .source(site.code())
                    .itemKey(cut(url, 300))
                    .title(cut(title, 500))
                    .url(cut(url, 1000))
                    .rankNo(rank)
                    .alerted(true) // tin báo không báo Telegram
                    .build());
        }
        return out;
    }

    // ====================================================================== gắn tuyến

    record LaneProfile(Long id, String name, Set<Integer> categories, List<String> terms) {}

    /** Chủ đề Google gợi ý theo tên tuyến (khi người dùng chưa tự chọn). */
    static Set<Integer> guessCategories(String laneName) {
        String n = normalize(laneName);
        Set<Integer> s = new TreeSet<>();
        if (n.contains("giai tri") || n.contains("showbiz") || n.contains("phim") || n.contains("sao")) s.add(4);
        if (n.contains("suc khoe") || n.contains("y te")) s.add(7);
        if (n.contains("kinh te") || n.contains("tai chinh") || n.contains("kinh doanh")) s.add(3);
        if (n.contains("the thao") || n.contains("bong da")) s.add(17);
        if (n.contains("cong nghe") || n.contains(" ai") || n.endsWith("ai")) { s.add(18); s.add(15); }
        if (n.contains("the gioi")) s.add(14);
        if (n.contains("thu cung") || n.contains("cho meo") || n.contains("dong vat")) s.add(13);
        // Địa phương: chỉ thời tiết theo chủ đề; còn lại bắt theo tên tỉnh của nguồn trong tuyến
        if (n.contains("dia phuong")) s.add(20);
        if (n.contains("thoi trang") || n.contains("lam dep")) s.add(2);
        if (n.contains("an uong") || n.contains("am thuc")) s.add(5);
        if (n.contains("game")) s.add(6);
        if (n.contains("du lich")) s.add(19);
        return s;
    }

    Map<Long, Set<Integer>> laneCategories(List<ContentLane> lanes) {
        Map<Long, Set<Integer>> saved = new HashMap<>();
        try {
            String raw = settings.findById(KEY_LANE_CATEGORIES).map(AppSetting::getValue).orElse(null);
            if (raw != null && !raw.isBlank()) {
                Map<String, List<Integer>> m = mapper.readValue(raw, new TypeReference<>() {});
                m.forEach((k, v) -> saved.put(Long.valueOf(k), new TreeSet<>(v)));
            }
        } catch (Exception e) {
            log.warn("[Trends] Đọc chủ đề tuyến lỗi: {}", e.getMessage());
        }
        Map<Long, Set<Integer>> out = new LinkedHashMap<>();
        for (ContentLane l : lanes) out.put(l.getId(), saved.getOrDefault(l.getId(), guessCategories(l.getName())));
        return out;
    }

    public synchronized void saveLaneCategories(Long laneId, Collection<Integer> categories) throws Exception {
        Map<String, List<Integer>> m = new LinkedHashMap<>();
        String raw = settings.findById(KEY_LANE_CATEGORIES).map(AppSetting::getValue).orElse(null);
        if (raw != null && !raw.isBlank()) m.putAll(mapper.readValue(raw, new TypeReference<Map<String, List<Integer>>>() {}));
        m.put(String.valueOf(laneId), categories.stream().filter(CATEGORIES::containsKey).distinct().sorted().toList());
        settings.save(new AppSetting(KEY_LANE_CATEGORIES, mapper.writeValueAsString(m)));
    }

    private static final Pattern PROVINCE = Pattern.compile("Tỉnh:\\s*([^·]+?)\\s*(?:·\\s*cũ:\\s*(.+))?$");

    List<LaneProfile> laneProfiles() {
        List<ContentLane> lanes = laneRepository.findAll();
        lanes.sort(Comparator.comparing(l -> Optional.ofNullable(l.getSortOrder()).orElse(0)));
        Map<Long, Set<Integer>> cats = laneCategories(lanes);
        Map<Long, List<ViralSource>> sourcesByLane = sourceRepository.findAll().stream()
                .filter(s -> s.getLaneId() != null)
                .collect(Collectors.groupingBy(ViralSource::getLaneId));
        List<LaneProfile> out = new ArrayList<>();
        for (ContentLane l : lanes) {
            Set<String> terms = new LinkedHashSet<>();
            if (l.getKeywords() != null) {
                for (String k : l.getKeywords().split("[\\n,;]")) {
                    String n = normalize(k);
                    if (n.length() >= 4) terms.add(n);
                }
            }
            for (ViralSource s : sourcesByLane.getOrDefault(l.getId(), List.of())) {
                if (s.getDescription() == null) continue;
                Matcher m = PROVINCE.matcher(s.getDescription().trim());
                if (!m.find()) continue;
                provinceTerms(m.group(1), terms);
                if (m.group(2) != null) provinceTerms(m.group(2), terms);
            }
            out.add(new LaneProfile(l.getId(), l.getName(), cats.get(l.getId()), new ArrayList<>(terms)));
        }
        return out;
    }

    private static void provinceTerms(String raw, Set<String> terms) {
        for (String p : raw.split("[,/]")) {
            String n = normalize(p.replaceAll("(?i)^(tỉnh|thành phố|tp\\.?)\\s+", ""));
            if (n.length() >= 4) terms.add(n);
        }
    }

    static List<Long> matchLanes(TrendItem t, List<LaneProfile> lanes) {
        Set<Integer> cats = new HashSet<>();
        if (t.getCategories() != null) {
            for (String c : t.getCategories().split(",")) {
                try { cats.add(Integer.parseInt(c.trim())); } catch (NumberFormatException ignored) {}
            }
        }
        String hay = " " + normalize(t.getTitle() + " " + Optional.ofNullable(t.getRelated()).orElse("").replace('\n', ' ')) + " ";
        List<Long> out = new ArrayList<>();
        // Đội bóng mang tên tỉnh (Hoàng Anh Gia Lai, Thanh Hóa…), "vô địch thế giới"… → xu hướng thể thao
        // chỉ vào tuyến nhận chủ đề Thể thao, không bắt theo từ khoá/tên tỉnh.
        boolean sports = cats.contains(SPORTS);
        for (LaneProfile l : lanes) {
            boolean byCat = l.categories().stream().anyMatch(cats::contains);
            boolean byTerm = !sports && l.terms().stream().anyMatch(term -> hay.contains(" " + term + " "));
            if (byCat || byTerm) out.add(l.id());
        }
        return out;
    }

    // ====================================================================== báo Telegram

    private int markAlertedSilently(List<TrendItem> fresh) {
        for (TrendItem t : fresh) {
            repository.findById(t.getId()).ifPresent(r -> { r.setAlerted(true); repository.save(r); });
        }
        return 0;
    }

    private int alertNew(List<TrendItem> fresh) {
        if (fresh.isEmpty() || !alertEnabled()) return markAlertedSilently(fresh);
        long min = alertMinVolume();
        List<LaneProfile> lanes = laneProfiles();
        Map<Long, String> laneNames = lanes.stream().collect(Collectors.toMap(LaneProfile::id, LaneProfile::name));
        List<TrendAlertEvent.Line> lines = new ArrayList<>();
        for (TrendItem t : fresh) {
            if (!GOOGLE.equals(t.getSource()) || t.getEndedAt() != null) continue;
            if (t.getVolume() == null || t.getVolume() < min) continue;
            List<Long> ids = matchLanes(t, lanes);
            if (ids.isEmpty()) continue;
            String laneName = ids.stream().map(laneNames::get).collect(Collectors.joining(", "));
            List<String> rel = t.getRelated() == null || t.getRelated().isBlank() ? List.of()
                    : Arrays.stream(t.getRelated().split("\n")).limit(3).toList();
            lines.add(new TrendAlertEvent.Line(laneName, t.getTitle(), t.getVolume(),
                    Optional.ofNullable(t.getGrowthPct()).orElse(0), rel));
        }
        markAlertedSilently(fresh);
        if (lines.isEmpty()) return 0;
        lines.sort(Comparator.comparingLong(TrendAlertEvent.Line::volume).reversed());
        try {
            events.publishEvent(new TrendAlertEvent(lines.size() > 10 ? lines.subList(0, 10) : lines));
        } catch (Exception e) {
            log.warn("[Trends] Không gửi được báo xu hướng: {}", e.getMessage());
        }
        return Math.min(lines.size(), 10);
    }

    public boolean alertEnabled() {
        return !"false".equalsIgnoreCase(settings.findById(KEY_ALERT_ENABLED).map(AppSetting::getValue).orElse("true"));
    }

    public long alertMinVolume() {
        try {
            return Long.parseLong(settings.findById(KEY_ALERT_MIN_VOLUME).map(AppSetting::getValue).orElse(""));
        } catch (NumberFormatException e) {
            return DEFAULT_ALERT_MIN_VOLUME;
        }
    }

    public void saveAlertSettings(Boolean enabled, Long minVolume) {
        if (enabled != null) settings.save(new AppSetting(KEY_ALERT_ENABLED, String.valueOf(enabled)));
        if (minVolume != null && minVolume >= 0) settings.save(new AppSetting(KEY_ALERT_MIN_VOLUME, String.valueOf(minVolume)));
    }

    // ====================================================================== đọc

    static boolean isLottery(TrendItem t) {
        List<String> related = t.getRelated() == null || t.getRelated().isBlank() ? List.of() : List.of(t.getRelated().split("\n"));
        return LotteryFilter.isLotteryTrend(t.getTitle(), related);
    }

    public Map<String, Object> overview() {
        LocalDateTime now = LocalDateTime.now(VN);
        List<LaneProfile> lanes = laneProfiles();
        List<Map<String, Object>> items = new ArrayList<>();
        for (TrendItem t : repository.findByLastSeenAtAfterOrderByLastSeenAtDesc(now.minusHours(26))) {
            // tin báo chỉ lấy danh sách của lần làm mới gần nhất (danh sách xem nhiều thay liên tục)
            if (!GOOGLE.equals(t.getSource()) && lastRefreshAt != null && t.getLastSeenAt().isBefore(lastRefreshAt.minusMinutes(1))) continue;
            if (isLottery(t)) continue; // xu hướng xổ số đã lưu từ trước bộ lọc

            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", t.getId());
            m.put("source", t.getSource());
            m.put("title", t.getTitle());
            m.put("url", t.getUrl());
            m.put("categories", t.getCategories() == null || t.getCategories().isBlank() ? List.of()
                    : Arrays.stream(t.getCategories().split(",")).map(String::trim).map(Integer::valueOf).toList());
            m.put("volume", t.getVolume());
            m.put("growthPct", t.getGrowthPct());
            m.put("rank", t.getRankNo());
            m.put("startedAt", t.getStartedAt());
            m.put("endedAt", t.getEndedAt());
            m.put("active", GOOGLE.equals(t.getSource()) && t.getEndedAt() == null);
            m.put("related", t.getRelated() == null || t.getRelated().isBlank() ? List.of() : List.of(t.getRelated().split("\n")));
            m.put("firstSeenAt", t.getFirstSeenAt());
            m.put("isNew", t.getFirstSeenAt().isAfter(now.minusHours(2)));
            m.put("laneIds", matchLanes(t, lanes));
            items.add(m);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("updatedAt", lastRefreshAt);
        out.put("errors", lastErrors);
        out.put("items", items);
        out.put("lanes", lanes.stream().map(l -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", l.id());
            m.put("name", l.name());
            m.put("categories", l.categories());
            m.put("termCount", l.terms().size());
            return m;
        }).toList());
        out.put("categories", CATEGORIES);
        out.put("sources", NEWS_SITES.stream().collect(Collectors.toMap(NewsSite::code, NewsSite::name, (a, b) -> a, LinkedHashMap::new)));
        out.put("alertEnabled", alertEnabled());
        out.put("alertMinVolume", alertMinVolume());
        return out;
    }

    // ====================================================================== tiện ích

    static String normalize(String s) {
        if (s == null) return "";
        String n = Normalizer.normalize(s.toLowerCase(Locale.ROOT).replace('đ', 'd'), Normalizer.Form.NFD)
                .replaceAll("\\p{M}+", "");
        return n.replaceAll("[^a-z0-9]+", " ").trim();
    }

    private static LocalDateTime epoch(JsonNode n) {
        return n != null && n.isNumber() ? LocalDateTime.ofInstant(Instant.ofEpochSecond(n.asLong()), VN) : null;
    }

    private static String cut(String s, int max) {
        return s == null ? null : (s.length() > max ? s.substring(0, max) : s);
    }

    static String unescape(String s) {
        if (s == null) return null;
        Matcher m = Pattern.compile("&#(\\d+);").matcher(s);
        StringBuilder sb = new StringBuilder();
        while (m.find()) m.appendReplacement(sb, Matcher.quoteReplacement(new String(Character.toChars(Integer.parseInt(m.group(1))))));
        m.appendTail(sb);
        return sb.toString().replace("&quot;", "\"").replace("&apos;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&");
    }
}
