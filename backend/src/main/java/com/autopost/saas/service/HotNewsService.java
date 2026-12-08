package com.autopost.saas.service;

import java.net.URI;
import java.time.*;
import java.util.*;
import java.util.regex.Pattern;

/**
 * Gộp tin hot (học theo AIHOT, github.com/KKKKhazix/AIHOT):
 * <ul>
 *   <li>Bài nói cùng một sự việc (tiêu đề giống nhau theo cụm 2 âm tiết, có trọng số IDF) gộp thành 1 "sự kiện".</li>
 *   <li>Độ hot tính theo sự kiện: mỗi nguồn độc lập (tờ báo / tài khoản) chỉ tính 1 lần trong 48 giờ,
 *       giảm một nửa sau mỗi 24 giờ. Một báo đăng 10 bài vẫn chỉ tính 1; fanpage/nick của mình không tính.</li>
 *   <li>Cần ít nhất 2 nguồn độc lập mới thành tin hot. So với 6 giờ trước để gắn nhãn "mới" / "đang lên".</li>
 * </ul>
 * Không gọi AI, không lưu bảng riêng — tính lại từ hộp bài mỗi lần gọi (vài nghìn bài, vài chục ms).
 */
public final class HotNewsService {

    public static final int WINDOW_HOURS = 48;
    private static final double HALF_LIFE_HOURS = 24;
    private static final int MIN_PARTICIPANTS = 2;
    private static final int TREND_HOURS = 6;
    /** Ngưỡng giống nhau (trọng số cụm chung / trung bình trọng số 2 tiêu đề). Thử trên ~2.700 bài thật: 0.55 tách được sự kiện cùng nhân vật. */
    private static final double SIM_OTHER = 0.55;
    private static final double SIM_SAME = 0.70;

    private static final Set<String> STOP = Set.of(("và của là có cho với trong được người không này các những một đã sẽ khi tại từ về ra vào "
            + "lên thì mà như sau trước năm ngày đến bị do để nhiều hơn rất cũng vẫn đang còn nào gì sao thế nên hay hoặc vì nếu theo "
            + "trên dưới giữa qua lại mới chỉ đi làm nói phải bao").split(" "));
    private static final Pattern NON_WORD = Pattern.compile("[^\\p{L}\\p{N}\\s%]");
    private static final Pattern JUNK = Pattern.compile("(?i)^(không có mô tả|no photo description|photo|video|ảnh)\\b.*");

    private HotNewsService() {
    }

    private record Item(Map<String, Object> raw, String title, Set<String> feats, String participant, String participantName,
                        String participantUrl, boolean own, Instant at) {
    }

    /**
     * @param items    bài hộp (đã có inboxId, url, title/caption, kind, author, sourceGroup, postedAt, foundAt, status, laneId)
     * @param ownNames tên fanpage/nick của mình (chữ thường) — không tính là nguồn độc lập
     */
    public static List<Map<String, Object>> compute(List<Map<String, Object>> items, Set<String> ownNames, Instant now) {
        Instant from = now.minus(Duration.ofHours(WINDOW_HOURS));
        List<Item> list = new ArrayList<>();
        for (Map<String, Object> m : items) {
            String title = titleOf(m);
            if (title == null || JUNK.matcher(title).matches()) continue;
            List<String> toks = tokens(title);
            if (toks.size() < 4) continue;
            Instant at = timeOf(m);
            if (at == null || at.isBefore(from) || at.isAfter(now.plus(Duration.ofHours(2)))) continue;
            String kind = str(m.get("kind"));
            String url = str(m.get("url"));
            String host = hostOf(url);
            boolean news = "NEWS".equals(kind) || "YOUTUBE".equals(kind);
            String who = firstNonBlank(str(m.get("author")), str(m.get("sourceGroup")), host);
            String participant = news ? ("YOUTUBE".equals(kind) ? "yt:" + who.toLowerCase() : host)
                    : (kind == null ? "FACEBOOK" : kind) + ":" + who.toLowerCase();
            String participantName = news && !"YOUTUBE".equals(kind) ? outletName(host, str(m.get("author"))) : who;
            boolean own = ownNames.contains(who.trim().toLowerCase());
            list.add(new Item(m, title, features(toks), participant, participantName, url, own, at));
        }
        int n = list.size();
        if (n == 0) return List.of();

        // IDF trên chính cửa sổ 48h: cụm hiếm (tên riêng, sự việc) nặng hơn cụm phổ biến ("giá vàng", "hôm nay")
        Map<String, Integer> df = new HashMap<>();
        for (Item it : list) for (String f : it.feats()) df.merge(f, 1, Integer::sum);
        Map<String, Double> idf = new HashMap<>();
        df.forEach((f, c) -> idf.put(f, Math.log((double) n / (1 + c))));
        double[] weight = new double[n];
        for (int i = 0; i < n; i++) weight[i] = sum(list.get(i).feats(), idf);
        int dfCap = Math.max(40, n / 50);
        Map<String, List<Integer>> inv = new HashMap<>();
        for (int i = 0; i < n; i++) for (String f : list.get(i).feats()) inv.computeIfAbsent(f, k -> new ArrayList<>()).add(i);

        int[] parent = new int[n];
        for (int i = 0; i < n; i++) parent[i] = i;
        for (int i = 0; i < n; i++) {
            Item a = list.get(i);
            Map<Integer, Integer> cand = new HashMap<>();
            for (String f : a.feats()) {
                if (df.get(f) > dfCap) continue;
                for (int j : inv.get(f)) if (j > i) cand.merge(j, 1, Integer::sum);
            }
            for (Map.Entry<Integer, Integer> e : cand.entrySet()) {
                if (e.getValue() < 2) continue;
                Item b = list.get(e.getKey());
                Set<String> shared = new HashSet<>(a.feats());
                shared.retainAll(b.feats());
                double sim = sum(shared, idf) / Math.max(1e-9, (weight[i] + weight[e.getKey()]) / 2);
                double need = a.participant().equals(b.participant()) ? SIM_SAME : SIM_OTHER;
                if (sim >= need) union(parent, i, e.getKey());
            }
        }

        Map<Integer, List<Item>> groups = new HashMap<>();
        for (int i = 0; i < n; i++) groups.computeIfAbsent(find(parent, i), k -> new ArrayList<>()).add(list.get(i));

        Instant prevNow = now.minus(Duration.ofHours(TREND_HOURS));
        List<Map<String, Object>> out = new ArrayList<>();
        for (List<Item> g : groups.values()) {
            // Mỗi nguồn độc lập 1 lần, lấy lần xuất hiện mới nhất của nguồn đó
            Map<String, Item> latestBy = new LinkedHashMap<>();
            Map<String, Item> latestPrevBy = new HashMap<>();
            g.sort(Comparator.comparing(Item::at));
            for (Item it : g) {
                if (it.own()) continue;
                latestBy.put(it.participant(), it);
                if (!it.at().isAfter(prevNow)) latestPrevBy.put(it.participant(), it);
            }
            if (latestBy.size() < MIN_PARTICIPANTS) continue;
            if (g.stream().noneMatch(it -> "NEW".equals(str(it.raw().get("status"))))) continue;

            double heat = heat(latestBy.values(), now);
            double heatPrev = latestPrevBy.size() >= 1 ? heat(latestPrevBy.values(), prevNow) : 0;
            Instant first = g.get(0).at();
            Instant latest = g.get(g.size() - 1).at();
            long recent = latestBy.values().stream().filter(it -> it.at().isAfter(prevNow)).count();
            List<String> badges = new ArrayList<>();
            if (first.isAfter(prevNow)) badges.add("NEW");
            else if (recent >= 2 || (heatPrev > 0 && heat >= heatPrev * 1.5)) badges.add("RISING");

            Item rep = representative(g);
            Map<String, Object> ev = new LinkedHashMap<>();
            ev.put("key", g.stream().map(it -> num(it.raw().get("inboxId"))).min(Long::compare).orElse(0L));
            ev.put("title", rep.title());
            ev.put("cover", rep.raw().get("previewCover"));
            ev.put("heat", Math.round(heat * 100) / 100.0);
            ev.put("heatPrev", Math.round(heatPrev * 100) / 100.0);
            ev.put("participantCount", latestBy.size());
            ev.put("itemCount", g.size());
            ev.put("firstAt", first.toString());
            ev.put("latestAt", latest.toString());
            ev.put("badges", badges);
            List<Map<String, Object>> parts = new ArrayList<>();
            for (Item it : latestBy.values()) {
                Map<String, Object> p = new LinkedHashMap<>();
                p.put("name", it.participantName());
                p.put("url", it.participantUrl());
                p.put("kind", it.raw().get("kind"));
                p.put("sourceId", it.raw().get("sourceId"));
                parts.add(p);
            }
            ev.put("participants", parts);
            Set<Object> lanes = new LinkedHashSet<>();
            List<Map<String, Object>> its = new ArrayList<>();
            for (int k = g.size() - 1; k >= 0; k--) {
                Item it = g.get(k);
                if (it.raw().get("laneId") != null) lanes.add(it.raw().get("laneId"));
                its.add(it.raw());
            }
            ev.put("laneIds", lanes);
            ev.put("items", its);
            out.add(ev);
        }
        out.sort((x, y) -> Double.compare((double) y.get("heat"), (double) x.get("heat")));
        return out;
    }

    private static double heat(Collection<Item> parts, Instant at) {
        double h = 0;
        for (Item it : parts) {
            double age = Math.max(0, Duration.between(it.at(), at).toMinutes() / 60.0);
            h += Math.pow(0.5, age / HALF_LIFE_HOURS);
        }
        return h;
    }

    /** Bài đại diện: ưu tiên bài báo có ảnh, tiêu đề đầy đủ nhất. */
    private static Item representative(List<Item> g) {
        return g.stream().max(Comparator
                        .comparingInt((Item it) -> "NEWS".equals(str(it.raw().get("kind"))) ? 1 : 0)
                        .thenComparingInt(it -> str(it.raw().get("previewCover")) != null ? 1 : 0)
                        .thenComparingInt(it -> "NEW".equals(str(it.raw().get("status"))) ? 1 : 0)
                        .thenComparingInt(it -> Math.min(it.title().length(), 140)))
                .orElse(g.get(0));
    }

    static List<String> tokens(String s) {
        String t = NON_WORD.matcher(s.toLowerCase(Locale.ROOT)).replaceAll(" ");
        List<String> out = new ArrayList<>();
        for (String w : t.split("\\s+")) if (!w.isBlank()) out.add(w);
        return out;
    }

    /** Cụm 2 âm tiết liền nhau (từ tiếng Việt phần lớn 2 âm tiết) + số có ≥2 chữ số. */
    static Set<String> features(List<String> t) {
        Set<String> f = new HashSet<>();
        for (int i = 0; i + 1 < t.size(); i++) {
            String a = t.get(i), b = t.get(i + 1);
            if (STOP.contains(a) && STOP.contains(b)) continue;
            f.add(a + " " + b);
        }
        for (String w : t) if (w.length() >= 2 && w.chars().allMatch(Character::isDigit)) f.add("#" + w);
        return f;
    }

    private static String titleOf(Map<String, Object> m) {
        String t = str(m.get("title"));
        if (t == null) {
            String cap = str(m.get("caption"));
            if (cap == null) return null;
            t = cap.strip().split("\n", 2)[0];
        }
        t = t.strip();
        return t.length() > 180 ? t.substring(0, 180) : t;
    }

    static Instant timeOf(Map<String, Object> m) {
        Instant at = parseTime(m.get("postedAt"));
        return at != null ? at : parseTime(m.get("foundAt"));
    }

    private static Instant parseTime(Object v) {
        if (v == null) return null;
        if (v instanceof Number num) {
            long x = num.longValue();
            return x > 100_000_000_000L ? Instant.ofEpochMilli(x) : Instant.ofEpochSecond(x);
        }
        String s = v.toString().trim();
        if (s.isEmpty()) return null;
        try {
            return OffsetDateTime.parse(s).toInstant();
        } catch (Exception ignored) {
        }
        try {
            return Instant.parse(s);
        } catch (Exception ignored) {
        }
        try {
            return LocalDateTime.parse(s).atZone(ZoneId.systemDefault()).toInstant();
        } catch (Exception ignored) {
        }
        if (s.matches("\\d{9,13}")) return parseTime(Long.parseLong(s));
        return null;
    }

    private static String hostOf(String url) {
        try {
            String h = URI.create(url).getHost();
            if (h == null) return "";
            h = h.toLowerCase().replaceFirst("^(www|m)\\.", "");
            if (h.endsWith(".suckhoedoisong.vn")) return "suckhoedoisong.vn";
            if (h.endsWith(".baoxaydung.vn")) return "baoxaydung.vn";
            return h;
        } catch (Exception e) {
            return "";
        }
    }

    private static final Map<String, String> OUTLETS = Map.ofEntries(
            Map.entry("vnexpress.net", "VnExpress"), Map.entry("tuoitre.vn", "Tuổi Trẻ"), Map.entry("thanhnien.vn", "Thanh Niên"),
            Map.entry("dantri.com.vn", "Dân trí"), Map.entry("24h.com.vn", "24h"), Map.entry("vietnamnet.vn", "VietnamNet"),
            Map.entry("vneconomy.vn", "VnEconomy"), Map.entry("cafef.vn", "CafeF"), Map.entry("cafebiz.vn", "CafeBiz"),
            Map.entry("vov.vn", "VOV"), Map.entry("kenh14.vn", "Kenh14"), Map.entry("soha.vn", "Soha"),
            Map.entry("suckhoedoisong.vn", "Sức khoẻ & Đời sống"), Map.entry("afamily.vn", "Afamily"), Map.entry("eva.vn", "Eva"),
            Map.entry("2sao.vn", "2Sao"), Map.entry("kinhtedothi.vn", "Kinh tế & Đô thị"), Map.entry("baolamdong.vn", "Báo Lâm Đồng"),
            Map.entry("nld.com.vn", "Người Lao Động"), Map.entry("baogiaothong.vn", "Báo Giao thông"), Map.entry("genk.vn", "Genk"),
            Map.entry("baoxaydung.vn", "Báo Xây dựng"), Map.entry("infonet.vietnamnet.vn", "Infonet"), Map.entry("phunuvietnam.vn", "Phụ nữ Việt Nam"));

    private static String outletName(String host, String author) {
        String known = OUTLETS.get(host);
        if (known != null) return known;
        return firstNonBlank(author, host);
    }

    private static double sum(Set<String> f, Map<String, Double> idf) {
        double s = 0;
        for (String x : f) s += idf.getOrDefault(x, 0.0);
        return s;
    }

    private static int find(int[] p, int i) {
        while (p[i] != i) {
            p[i] = p[p[i]];
            i = p[i];
        }
        return i;
    }

    private static void union(int[] p, int a, int b) {
        p[find(p, a)] = find(p, b);
    }

    private static String str(Object o) {
        if (o == null) return null;
        String s = o.toString();
        return s.isBlank() ? null : s;
    }

    private static long num(Object o) {
        try {
            return Long.parseLong(String.valueOf(o));
        } catch (Exception e) {
            return Long.MAX_VALUE;
        }
    }

    private static String firstNonBlank(String... xs) {
        for (String x : xs) if (x != null && !x.isBlank()) return x;
        return "";
    }
}
