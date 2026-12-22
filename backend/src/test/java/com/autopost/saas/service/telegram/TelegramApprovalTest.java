package com.autopost.saas.service.telegram;

import com.autopost.saas.entity.PostQueue;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class TelegramApprovalTest {

    private static PostQueue post(String target, LocalDateTime created, LocalDateTime scheduled) {
        PostQueue p = new PostQueue();
        p.setTargetFanpageId(target);
        p.setCreatedAt(created);
        p.setScheduledAt(scheduled);
        return p;
    }

    private static TelegramConfigService.ApprovalSettings settings(String mode, List<Long> pages) {
        return new TelegramConfigService.ApprovalSettings(mode, pages, 30, false, "HOT", 6).normalized();
    }

    @Test
    void holdsQueuedPostsOnSelectedPagesOnly() {
        LocalDateTime t = LocalDateTime.of(2026, 12, 16, 10, 0);
        PostQueue queued = post("123:PERSONAL_COOKIE:110", t, t.plusMinutes(40));
        assertTrue(TelegramApprovalService.needsApproval(queued, settings("ALL", List.of())));
        assertTrue(TelegramApprovalService.needsApproval(queued, settings("PAGES", List.of(110L))));
        assertFalse(TelegramApprovalService.needsApproval(queued, settings("PAGES", List.of(111L))));
        assertFalse(TelegramApprovalService.needsApproval(queued, settings("OFF", List.of())));
    }

    @Test
    void postNowIsNotHeld() {
        LocalDateTime t = LocalDateTime.of(2026, 12, 16, 10, 0);
        assertFalse(TelegramApprovalService.needsApproval(post("1:PERSONAL_COOKIE:5", t, t.plusSeconds(10)), settings("ALL", List.of())));
        // bài cũ bị đưa lại hàng đợi (thử lại) thì vẫn phải duyệt
        assertTrue(TelegramApprovalService.needsApproval(post("1:PERSONAL_COOKIE:5", t.minusDays(1), t), settings("ALL", List.of())));
    }

    @Test
    void settingsNormalize() {
        TelegramConfigService.ApprovalSettings s = new TelegramConfigService.ApprovalSettings("weird", null, 0, true, "x", 999).normalized();
        assertEquals("OFF", s.queueMode());
        assertEquals(30, s.leadMinutes());
        assertEquals("HOT", s.hotLevel());
        assertEquals(30, s.hotMaxPerHour());
        assertFalse(settings("PAGES", List.of()).queueOn(), "PAGES mà chưa chọn Trang = tắt");
    }

    @Test
    void firstImageSkipsVideo() {
        assertEquals("https://a/b.jpg", TelegramApprovalService.firstImage("https://a/v.mp4, https://a/b.jpg"));
        assertEquals("https://a/b.jpg", TelegramApprovalService.firstImage("[\"https://a/b.jpg\"]"));
        assertNull(TelegramApprovalService.firstImage(""));
    }
}
