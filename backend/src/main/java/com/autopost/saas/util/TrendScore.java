package com.autopost.saas.util;

import java.time.Instant;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Điểm "đang lên" — bản Java của frontend/src/utils/trendScore.ts (giữ y công thức + ngưỡng, sửa bên này nhớ sửa bên kia).
 *
 * tốc độ = (thích + 2×bình luận + 3×chia sẻ + lượt xem/50) ÷ số giờ kể từ lúc đăng (tính tới lúc đo số liệu)
 * điểm   = tốc độ × hệ số độ mới
 */
public final class TrendScore {

    public enum Level { HOT, RISING, WARM, SLOW, OLD }

    public record Trend(Level level, String label, long score, double perHour, double ageHours, String detail) {
    }

    private static final double HOUR_MS = 3600_000d;
    private static final Pattern REL = Pattern.compile(
            "(\\d+)\\s*(phút|giờ|ngày|tuần|mins?|minutes?|hrs?|hours?|days?|weeks?|[mhdw])(?![a-z])");

    private TrendScore() {
    }

    public static String label(Level level) {
        return switch (level) {
            case HOT -> "Rất nóng";
            case RISING -> "Đang lên";
            case WARM -> "Ấm";
            case SLOW -> "Chậm";
            case OLD -> "Đã cũ";
        };
    }

    /** "2 giờ", "15 phút", "hôm qua", "3d", "5h" → số giờ; không hiểu → null. */
    public static Double parseRelativeAgeHours(String text) {
        String t = text == null ? "" : text.trim().toLowerCase(Locale.ROOT);
        if (t.isEmpty()) return null;
        if (t.matches(".*(vừa xong|vừa đăng|just now).*") || t.equals("now")) return 0.1;
        if (t.contains("hôm qua") || t.contains("yesterday")) return 24d;
        Matcher m = REL.matcher(t);
        if (!m.find()) return null;
        double n = Double.parseDouble(m.group(1));
        String u = m.group(2);
        if (u.matches("phút|m|mins?|minutes?")) return n / 60;
        if (u.matches("giờ|h|hrs?|hours?")) return n;
        if (u.matches("ngày|d|days?")) return n * 24;
        if (u.matches("tuần|w|weeks?")) return n * 24 * 7;
        return null;
    }

    static double freshness(double ageHours) {
        if (ageHours <= 12) return 1;
        if (ageHours <= 24) return 0.8;
        if (ageHours <= 48) return 0.5;
        if (ageHours <= 72) return 0.3;
        return 0.1;
    }

    static String fmtAge(double h) {
        if (h < 1) return Math.max(1, Math.round(h * 60)) + " phút";
        if (h < 48) return Math.round(h) + " giờ";
        return Math.round(h / 24) + " ngày";
    }

    /** Tính từ payload bài Hộp bài / bài cào. null khi thiếu số liệu (không có giờ đăng hoặc không có tương tác). */
    public static Trend compute(Map<String, Object> p, long nowMs) {
        if (p == null) return null;
        long engagement = Math.round(number(p.get("reactions")) + 2 * number(p.get("comments")) + 3 * number(p.get("shares")))
                + Math.round(number(p.get("views")) / 50);
        if (engagement <= 0) return null;

        Long statsMs = parseIso(p.get("statsAt"));
        long measuredAt = statsMs != null ? statsMs : nowMs;
        Double ageAtMeasure = null;
        Double ageNow = null;
        Long posted = postedMs(p);
        if (posted != null) {
            ageAtMeasure = (measuredAt - posted) / HOUR_MS;
            ageNow = (nowMs - posted) / HOUR_MS;
        } else {
            Double rel = parseRelativeAgeHours(firstText(p, "postedTimeLabel", "postedTime", "dateText"));
            if (rel != null) {
                ageAtMeasure = rel;
                ageNow = rel + Math.max(0, (nowMs - measuredAt) / HOUR_MS);
            }
        }
        if (ageAtMeasure == null || ageNow == null || ageAtMeasure < 0) return null;

        double perHour = engagement / Math.max(ageAtMeasure, 0.5);
        long score = Math.round(perHour * freshness(ageNow));
        Level level;
        if (ageNow > 72) level = Level.OLD;
        else if (perHour >= 300) level = Level.HOT;
        else if (perHour >= 60) level = Level.RISING;
        else if (perHour >= 10) level = Level.WARM;
        else level = Level.SLOW;
        String detail = String.format(Locale.forLanguageTag("vi-VN"), "%,d tương tác/giờ · đăng %s trước",
                Math.round(perHour), fmtAge(ageNow)).replace(',', '.');
        return new Trend(level, label(level), score, perHour, ageNow, detail);
    }

    // ---- đọc payload ----

    public static double number(Object o) {
        if (o instanceof Number n) return n.doubleValue();
        if (o == null) return 0;
        try {
            return Double.parseDouble(o.toString().trim());
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    private static String firstText(Map<String, Object> p, String... keys) {
        for (String k : keys) {
            if (p.get(k) instanceof String s && !s.isBlank()) return s;
        }
        return null;
    }

    static Long postedMs(Map<String, Object> p) {
        double utime = number(p.get("postedUtime"));
        if (utime > 0) return (long) (utime * 1000);
        for (String key : new String[]{"postedAt", "publishedAt"}) {
            Object raw = p.get(key);
            if (raw == null || "".equals(raw)) continue;
            if (raw instanceof Number || raw.toString().matches("^\\d{9,}$")) {
                double n = number(raw);
                if (n > 0) return (long) (n > 1e12 ? n : n * 1000); // mili-giây hoặc giây
                continue;
            }
            Long ms = parseIso(raw);
            if (ms != null && ms > 0) return ms;
        }
        return null;
    }

    static Long parseIso(Object raw) {
        if (!(raw instanceof String s) || s.isBlank()) return null;
        try {
            return Instant.parse(s).toEpochMilli();
        } catch (Exception ignored) {
            // thử dạng có offset / không có Z
        }
        try {
            return java.time.OffsetDateTime.parse(s).toInstant().toEpochMilli();
        } catch (Exception ignored) {
            // tiếp
        }
        try {
            return java.time.LocalDateTime.parse(s).atZone(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli();
        } catch (Exception e) {
            return null;
        }
    }
}
