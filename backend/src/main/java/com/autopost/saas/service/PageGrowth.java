package com.autopost.saas.service;

import com.autopost.saas.entity.PageDailyStat;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.function.Function;

/**
 * Phép tính tăng trưởng của trang Theo dõi Page — hàm thuần, không đụng CSDL hay mạng.
 *
 * Quy ước:
 * - Kỳ 7/30 ngày kết thúc ở NGÀY CÓ SỐ LIỆU MỚI NHẤT của page (Facebook trả chậm 1–2 ngày, token hỏng thì chậm hơn),
 *   không phải hôm nay — nếu không, ngày chưa có số bị cộng như 0 và page nào cũng trông như tụt.
 * - Thiếu số liệu là null, không bao giờ là 0.
 * - % chỉ tính khi mốc so sánh ≥ {@link #MIN_BASE}; page nhỏ vẫn có số tăng thêm nhưng không chiếm đầu bảng nhờ %.
 */
final class PageGrowth {

    static final long MIN_BASE = 1000;
    /** Lượt xem 7 ngày dưới 70% kỳ trước → báo tụt. */
    static final double DROP_RATIO = 0.7;
    static final int SILENT_DAYS = 3;
    /** Facebook thường trả chậm 1–2 ngày; quá 3 ngày là số cũ. */
    static final int STALE_DAYS = 3;

    private PageGrowth() {}

    /** Tổng một chỉ số trong kỳ và kỳ liền trước. days/previousDays = số ngày thật sự có số liệu. */
    record Delta(Long current, Long previous, Double pct, int days, int previousDays) {}

    /** Người theo dõi: gained = tăng ròng; follows/unfollows null nếu Facebook không trả. */
    record Followers(Integer now, Long start, Long gained, Long follows, Long unfollows, Double pct, int days) {}

    record Window(int length, LocalDate from, LocalDate to, Followers followers, Delta views, Delta engagements,
                  boolean enoughFollowers, boolean enoughViews) {}

    /**
     * Kỳ người dùng chọn. from/to null = {@code days} ngày gần nhất, kết thúc ở ngày có số liệu mới nhất của từng page;
     * có from/to = đúng các ngày đó theo lịch, page nào chưa có số thì báo thiếu chứ không lùi ngày.
     */
    record Range(int days, LocalDate from, LocalDate to) {
        static final int MAX_DAYS = 90;

        static Range of(int days, LocalDate from, LocalDate to) {
            if (from == null || to == null || from.isAfter(to)) return new Range(Math.max(1, Math.min(days, MAX_DAYS)), null, null);
            LocalDate start = from.isBefore(to.minusDays(MAX_DAYS - 1L)) ? to.minusDays(MAX_DAYS - 1L) : from;
            return new Range((int) ChronoUnit.DAYS.between(start, to) + 1, start, to);
        }

        boolean fixed() { return from != null; }

        /** Ngày sớm nhất cần đọc để có cả kỳ liền trước. */
        LocalDate loadFrom(LocalDate today) {
            return (fixed() ? from : today.minusDays(days + 5L)).minusDays(days + 1L);
        }
    }

    record Alert(String code, String level, String text) {}

    // ------------------------------------------------------------------ mốc kỳ

    /** Ngày cuối có lượt xem; page không có lượt xem thì ngày cuối có số người theo dõi. */
    static LocalDate dataEnd(List<PageDailyStat> rows) {
        LocalDate views = last(rows, PageDailyStat::getViews);
        return views != null ? views : last(rows, PageDailyStat::getFollowers);
    }

    private static LocalDate last(List<PageDailyStat> rows, Function<PageDailyStat, ?> f) {
        return rows.stream().filter(r -> f.apply(r) != null).map(PageDailyStat::getStatDate)
                .max(Comparator.naturalOrder()).orElse(null);
    }

    static Window window(List<PageDailyStat> rows, int length) {
        LocalDate end = dataEnd(rows);
        return end == null ? null : window(rows, end.minusDays(length - 1L), end);
    }

    static Window window(List<PageDailyStat> rows, Range r) {
        if (!r.fixed()) return window(rows, r.days());
        Window w = window(rows, r.from(), r.to());
        return w.views().current() == null && w.engagements().current() == null && w.followers().gained() == null ? null : w;
    }

    private static Window window(List<PageDailyStat> rows, LocalDate start, LocalDate end) {
        int length = (int) ChronoUnit.DAYS.between(start, end) + 1;
        Followers fo = followers(rows, start, end);
        Delta views = delta(rows, start, end, PageDailyStat::getViews);
        return new Window(length, start, end, fo, views, delta(rows, start, end, PageDailyStat::getEngagements),
                fo.gained() != null && enough(fo.days(), length), views.current() != null && enough(views.days(), length));
    }

    /** Có số liệu ít nhất nửa kỳ mới đem ra xếp hạng. */
    static boolean enough(int days, int length) {
        return days * 2 >= length;
    }

    // ------------------------------------------------------------------ lượt xem, tương tác

    static Delta delta(List<PageDailyStat> rows, LocalDate start, LocalDate end, Function<PageDailyStat, Long> f) {
        long length = ChronoUnit.DAYS.between(start, end) + 1;
        long[] cur = sum(rows, start, end, f);
        long[] prev = sum(rows, start.minusDays(length), start.minusDays(1), f);
        Long c = cur[1] > 0 ? cur[0] : null;
        Long p = prev[1] > 0 ? prev[0] : null;
        // Hai kỳ phải đủ ngày như nhau mới so được
        Double pct = c != null && p != null && prev[1] == cur[1] ? pct(c - p, p) : null;
        return new Delta(c, p, pct, (int) cur[1], (int) prev[1]);
    }

    /** [tổng, số ngày có số liệu]. */
    private static long[] sum(List<PageDailyStat> rows, LocalDate from, LocalDate to, Function<PageDailyStat, Long> f) {
        long total = 0, days = 0;
        for (PageDailyStat r : rows) {
            if (r.getStatDate().isBefore(from) || r.getStatDate().isAfter(to)) continue;
            Long v = f.apply(r);
            if (v == null) continue;
            total += v;
            days++;
        }
        return new long[]{total, days};
    }

    static Double pct(long change, long base) {
        return base >= MIN_BASE ? Math.round(change * 1000.0 / base) / 10.0 : null;
    }

    // ------------------------------------------------------------------ người theo dõi

    /**
     * Ưu tiên hiệu hai mốc chụp số người theo dõi (đầu kỳ, cuối kỳ); thiếu mốc đầu thì cộng theo dõi mới − bỏ theo dõi
     * từng ngày; không có cả hai thì lấy hiệu các mốc chụp đang có và ghi đúng số ngày phủ được.
     */
    static Followers followers(List<PageDailyStat> rows, LocalDate start, LocalDate end) {
        TreeMap<LocalDate, Integer> snaps = new TreeMap<>();
        for (PageDailyStat r : rows) if (r.getFollowers() != null) snaps.put(r.getStatDate(), r.getFollowers());
        Integer now = snaps.isEmpty() ? null : snaps.lastEntry().getValue();

        long[] in = sum(rows, start, end, r -> r.getNewFollows() == null ? null : r.getNewFollows().longValue());
        long[] out = sum(rows, start, end, r -> r.getUnfollows() == null ? null : r.getUnfollows().longValue());
        Long follows = in[1] > 0 ? in[0] : null;
        Long unfollows = out[1] > 0 ? out[0] : null;

        int length = (int) ChronoUnit.DAYS.between(start, end) + 1;
        Integer first = snaps.get(start.minusDays(1));
        Integer atEnd = snaps.get(end);
        if (first != null && atEnd != null) {
            long gained = (long) atEnd - first;
            return new Followers(now, (long) first, gained, follows, unfollows, pct(gained, first), length);
        }
        if (follows != null) {
            long gained = follows - (unfollows == null ? 0 : unfollows);
            Integer near = atEnd != null ? atEnd : now;
            Long base = near == null ? null : Math.max(0, near - gained);
            return new Followers(now, base, gained, follows, unfollows, base == null ? null : pct(gained, base), (int) in[1]);
        }
        NavigableMap<LocalDate, Integer> inside = snaps.subMap(start.minusDays(1), true, end, true);
        if (inside.size() >= 2) {
            long base = inside.firstEntry().getValue();
            long gained = inside.lastEntry().getValue() - base;
            int days = (int) ChronoUnit.DAYS.between(inside.firstKey(), inside.lastKey());
            return new Followers(now, base, gained, null, null, pct(gained, base), days);
        }
        return new Followers(now, null, null, null, null, null, 0);
    }

    // ------------------------------------------------------------------ cảnh báo

    /** Trạng thái kết nối và nhịp đăng cần để xét cảnh báo. cookieAlive: còn ít nhất 1 Via đăng được cho page. */
    record Health(boolean paused, boolean hasToken, String tokenStatus, boolean hasCookie, boolean cookieAlive,
                  boolean someCookieExpired, LocalDateTime lastPublishedAt) {}

    static List<Alert> alerts(Health h, Window w7, boolean hasViews, LocalDateTime now) {
        List<Alert> out = new ArrayList<>();
        if (h.paused()) return out; // tạm dừng là chủ ý → lọc riêng, không báo động
        boolean tokenDead = h.hasToken() && "EXPIRED".equalsIgnoreCase(h.tokenStatus());
        boolean cookieDead = h.hasCookie() && !h.cookieAlive();
        if (cookieDead) {
            out.add(new Alert("COOKIE", h.hasToken() && !tokenDead ? "warn" : "error", "Cookie hết hạn"));
        } else if (h.someCookieExpired()) {
            out.add(new Alert("COOKIE", "warn", "Có Via hết cookie"));
        }
        if (tokenDead) out.add(new Alert("TOKEN", h.hasCookie() && !cookieDead ? "warn" : "error", "Token Graph hết hiệu lực"));

        LocalDate today = now.toLocalDate();
        if (w7 != null && h.hasToken() && !tokenDead && w7.to().isBefore(today.minusDays(STALE_DAYS))) {
            out.add(new Alert("STALE", "warn", "Số liệu dừng ở " + dm(w7.to())));
        }
        if (h.hasToken() && !tokenDead && !hasViews) {
            out.add(new Alert("NO_INSIGHTS", "warn", "Facebook không trả lượt xem"));
        }
        if (w7 != null && w7.views().pct() != null && w7.views().current() < w7.views().previous() * DROP_RATIO) {
            out.add(new Alert("DROP", "error", "Lượt xem giảm " + Math.round(-w7.views().pct()) + "%"));
        }
        if (w7 != null && w7.enoughFollowers() && w7.followers().gained() <= -50
                && w7.followers().pct() != null && w7.followers().pct() <= -1) {
            out.add(new Alert("UNFOLLOW", "error", "Mất " + -w7.followers().gained() + " người theo dõi"));
        }
        if (h.lastPublishedAt() != null) {
            long days = ChronoUnit.DAYS.between(h.lastPublishedAt(), now);
            if (days >= SILENT_DAYS) out.add(new Alert("SILENT", "warn", days + " ngày chưa đăng"));
        }
        return out;
    }

    private static String dm(LocalDate d) {
        return String.format("%02d/%02d", d.getDayOfMonth(), d.getMonthValue());
    }

    // ------------------------------------------------------------------ toàn bộ page

    /** Tổng của mọi page trong kỳ; % chỉ so trên các page có đủ cả hai kỳ để page mới thêm không thổi phồng. */
    static Map<String, Object> total(Collection<Window> windows) {
        Long views = null, engagements = null, gained = null;
        long[] v = new long[2], e = new long[2];
        int withViews = 0, withFollowers = 0, compared = 0;
        for (Window w : windows) {
            if (w == null) continue;
            if (w.views().current() != null) {
                views = (views == null ? 0 : views) + w.views().current();
                withViews++;
            }
            if (w.engagements().current() != null) engagements = (engagements == null ? 0 : engagements) + w.engagements().current();
            if (w.followers().gained() != null) {
                gained = (gained == null ? 0 : gained) + w.followers().gained();
                withFollowers++;
            }
            if (comparable(w.views())) {
                v[0] += w.views().current();
                v[1] += w.views().previous();
                compared++;
            }
            if (comparable(w.engagements())) {
                e[0] += w.engagements().current();
                e[1] += w.engagements().previous();
            }
        }
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("views", views);
        m.put("viewsPct", pct(v[0] - v[1], v[1]));
        m.put("engagements", engagements);
        m.put("engagementsPct", pct(e[0] - e[1], e[1]));
        m.put("gained", gained);
        m.put("pagesWithViews", withViews);
        m.put("pagesWithFollowers", withFollowers);
        m.put("pagesCompared", compared);
        return m;
    }

    private static boolean comparable(Delta d) {
        return d.current() != null && d.previous() != null && d.days() == d.previousDays();
    }

    /**
     * Tổng theo ngày của mọi page. Bỏ các ngày cuối mới có dưới 80% số page trả số liệu — vẽ vào sẽ thành cú rơi giả.
     */
    static List<Map<String, Object>> dailyTotals(Collection<List<PageDailyStat>> pages) {
        TreeMap<LocalDate, Long[]> by = new TreeMap<>(); // xem, tương tác, theo dõi ròng, số page
        for (List<PageDailyStat> rows : pages) {
            for (PageDailyStat r : rows) {
                if (r.getViews() == null) continue;
                Long[] a = by.computeIfAbsent(r.getStatDate(), d -> new Long[]{0L, null, null, 0L});
                a[0] += r.getViews();
                if (r.getEngagements() != null) a[1] = (a[1] == null ? 0 : a[1]) + r.getEngagements();
                if (r.getNewFollows() != null) {
                    a[2] = (a[2] == null ? 0 : a[2]) + r.getNewFollows() - (r.getUnfollows() == null ? 0 : r.getUnfollows());
                }
                a[3]++;
            }
        }
        long most = by.values().stream().mapToLong(a -> a[3]).max().orElse(0);
        while (!by.isEmpty() && by.lastEntry().getValue()[3] * 5 < most * 4) by.pollLastEntry();
        List<Map<String, Object>> out = new ArrayList<>();
        by.forEach((d, a) -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("date", d);
            m.put("views", a[0]);
            m.put("engagements", a[1]);
            m.put("netFollows", a[2]);
            m.put("pages", a[3]);
            out.add(m);
        });
        return out;
    }

    /** Lượt xem từng ngày của {@code length} ngày cuối kỳ, ngày thiếu là null — cho biểu đồ nhỏ trong bảng. */
    static List<Long> spark(List<PageDailyStat> rows, int length) {
        LocalDate end = last(rows, PageDailyStat::getViews);
        if (end == null) return List.of();
        Map<LocalDate, Long> by = new HashMap<>();
        rows.forEach(r -> by.put(r.getStatDate(), r.getViews()));
        List<Long> out = new ArrayList<>();
        for (int i = length - 1; i >= 0; i--) out.add(by.get(end.minusDays(i)));
        return out;
    }
}
