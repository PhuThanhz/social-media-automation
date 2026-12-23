package com.autopost.saas.service;

import org.junit.jupiter.api.Test;
import java.time.LocalDateTime;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

class StaleFeedNoteTest {
    final LocalDateTime now = LocalDateTime.of(2026, 12, 23, 0, 40);

    static Map<String, Object> item(String at) {
        Map<String, Object> m = new HashMap<>();
        if (at != null) m.put("postedAt", at);
        return m;
    }

    @Test void flagsFeedFrozenForMonthsByItsNewestItem() {
        String note = ViralSourceScanService.staleFeedNote(List.of(item("2026-06-29T10:00:00"), item("2026-06-30T21:21:00")), now);
        assertNotNull(note);
        assertTrue(note.contains("30/06/2026"));
    }

    @Test void staysQuietForLiveUndatedOrEmptyFeeds() {
        assertNull(ViralSourceScanService.staleFeedNote(List.of(item("2026-06-30T21:21:00"), item("2026-12-20T08:00:00")), now));
        assertNull(ViralSourceScanService.staleFeedNote(List.of(item("2026-06-30T21:21:00"), item(null)), now));
        assertNull(ViralSourceScanService.staleFeedNote(List.of(), now));
        assertNull(ViralSourceScanService.staleFeedNote(List.of(item("2026-12-09T00:40:00")), now));
    }
}
