package com.autopost.saas.service;

import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class InboxStatsRefreshTest {

    @Test
    void freshStatsReplaceOldAndStampTime() {
        Map<String, Object> old = new HashMap<>(Map.of("reactions", 10, "comments", 1, "shares", 0, "postedAt", "2026-12-15T06:00:00Z"));
        Map<String, Object> fresh = Map.of("reactions", 500, "comments", 40, "shares", 12, "viralScore", 616, "statsAt", "2026-12-16T01:00:00Z");
        assertTrue(ViralSourceScanService.mergeFreshStats(old, fresh));
        assertEquals(500, old.get("reactions"));
        assertEquals(616, old.get("viralScore"));
        assertEquals("2026-12-16T01:00:00Z", old.get("statsAt"));
        assertEquals("2026-12-15T06:00:00Z", old.get("postedAt"));
    }

    @Test
    void zeroStatsNeverOverwriteRealOnes() {
        Map<String, Object> old = new HashMap<>(Map.of("reactions", 300));
        assertFalse(ViralSourceScanService.mergeFreshStats(old, Map.of("reactions", 0, "comments", 0)));
        assertEquals(300, old.get("reactions"));
        assertFalse(old.containsKey("statsAt"));
    }
}
