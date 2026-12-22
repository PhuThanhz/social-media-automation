package com.autopost.saas.util;

import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.HashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class TrendScoreTest {

    private static final long NOW = Instant.parse("2026-12-16T12:00:00Z").toEpochMilli();
    private static final long HOUR = 3600_000L;

    private static Map<String, Object> post(Object reactions, Object comments, Object shares, long postedMs) {
        Map<String, Object> p = new HashMap<>();
        p.put("reactions", reactions);
        p.put("comments", comments);
        p.put("shares", shares);
        p.put("postedAt", postedMs);
        p.put("statsAt", Instant.ofEpochMilli(NOW).toString());
        return p;
    }

    @Test
    void hotWhenFastEngagementOnFreshPost() {
        // 2 giờ, 1000 like + 100 cmt + 20 share = 1260 → 630/giờ
        TrendScore.Trend t = TrendScore.compute(post(1000, 100, 20, NOW - 2 * HOUR), NOW);
        assertNotNull(t);
        assertEquals(TrendScore.Level.HOT, t.level());
        assertEquals(630, Math.round(t.perHour()));
        assertEquals(630, t.score());
        assertEquals("Rất nóng", t.label());
        assertTrue(t.detail().contains("630 tương tác/giờ"), t.detail());
    }

    @Test
    void risingAndFreshnessPenalty() {
        // 20 giờ, 2000 like → 100/giờ (RISING), độ mới 0.8 → điểm 80
        TrendScore.Trend t = TrendScore.compute(post("2000", "0", "0", NOW - 20 * HOUR), NOW);
        assertNotNull(t);
        assertEquals(TrendScore.Level.RISING, t.level());
        assertEquals(80, t.score());
    }

    @Test
    void oldPostAndMissingData() {
        assertEquals(TrendScore.Level.OLD, TrendScore.compute(post(99999, 0, 0, NOW - 80 * HOUR), NOW).level());
        assertNull(TrendScore.compute(post(0, 0, 0, NOW - HOUR), NOW), "không có tương tác");
        Map<String, Object> noTime = post(500, 0, 0, 0);
        noTime.remove("postedAt");
        assertNull(TrendScore.compute(noTime, NOW), "không có giờ đăng");
    }

    @Test
    void relativeLabelAndSecondsTimestamp() {
        Map<String, Object> p = post(600, 0, 0, 0);
        p.remove("postedAt");
        p.put("postedTime", "2 giờ");
        TrendScore.Trend t = TrendScore.compute(p, NOW);
        assertNotNull(t);
        assertEquals(300, Math.round(t.perHour()));
        assertEquals(TrendScore.Level.HOT, t.level());

        Map<String, Object> secs = post(120, 0, 0, 0);
        secs.put("postedAt", (NOW - HOUR) / 1000); // giây
        assertEquals(120, Math.round(TrendScore.compute(secs, NOW).perHour()));
    }

    @Test
    void parseRelative() {
        assertEquals(0.25, TrendScore.parseRelativeAgeHours("15 phút"));
        assertEquals(5.0, TrendScore.parseRelativeAgeHours("5h"));
        assertEquals(72.0, TrendScore.parseRelativeAgeHours("3d"));
        assertEquals(24.0, TrendScore.parseRelativeAgeHours("hôm qua"));
        assertNull(TrendScore.parseRelativeAgeHours("abc"));
    }
}
