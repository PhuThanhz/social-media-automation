package com.autopost.saas.service;

import com.autopost.saas.entity.PageDailyStat;
import com.autopost.saas.entity.PostQueue;
import com.autopost.saas.entity.SocialAccount;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

class PageMonitorServiceTest {

    @Test
    void cookieConnectionsOfOnePageMergeAndAttachLinkedGraphToken() {
        List<PageMonitorService.PageEntry> entries = PageMonitorService.buildEntries(List.of(
                cookie(164L, "99900000000001", "Làm Phước Năm", "9990000000000002", true),
                cookie(180L, "99900000000001", "Làm Phước Năm", "9990000000000002", true),
                token(215L, "9990000000000002", "Làm Phước Năm (Graph API)")));
        assertThat(entries).hasSize(1);
        PageMonitorService.PageEntry e = entries.get(0);
        assertThat(e.connectionIds()).containsExactly(164L, 180L);
        assertThat(e.graphPageId()).isEqualTo("9990000000000002");
        assertThat(e.mode()).isEqualTo("GRAPH");
        assertThat(e.name()).isEqualTo("Làm Phước Năm");
    }

    @Test
    void sameNameTwoPagesAreAmbiguousAndGetNoGraphStats() {
        List<PageMonitorService.PageEntry> entries = PageMonitorService.buildEntries(List.of(
                cookie(111L, "99900000000010", "Làm Phước Hai", "9990000000000011", null),
                cookie(168L, "99900000000012", "Làm Phước Hai", "9990000000000011", null),
                token(216L, "9990000000000011", "Làm Phước Hai (Graph API)")));
        assertThat(entries).hasSize(3);
        assertThat(entries.subList(0, 2)).allSatisfy(e -> {
            assertThat(e.ambiguous()).isTrue();
            assertThat(e.graphPageId()).isNull();
        });
        assertThat(entries.get(2).mode()).isEqualTo("TOKEN_ONLY");
        assertThat(entries.get(2).ambiguous()).isTrue();
    }

    @Test
    void sameNameTokenGoesToTheOnlyPageStillRunning() {
        SocialAccount stopped = cookie(111L, "99900000000010", "Trang A", "9990000000000011", null);
        stopped.setPaused(true);
        List<PageMonitorService.PageEntry> entries = PageMonitorService.buildEntries(List.of(stopped,
                cookie(168L, "99900000000012", "Trang A", "9990000000000011", true),
                token(216L, "9990000000000011", "Trang A (Graph API)")));
        assertThat(entries).hasSize(2);
        assertThat(entries.get(0).graphPageId()).isNull();
        assertThat(entries.get(1).graphPageId()).isEqualTo("9990000000000011");
        assertThat(entries.get(1).ambiguous()).isFalse();
        assertThat(entries).filteredOn(PageMonitorService::hasLiveToken)
                .extracting(PageMonitorService.PageEntry::key).containsExactly("99900000000012");
    }

    @Test
    void expiredOrMissingTokenIsNotLive() {
        SocialAccount dead = token(1L, "9990000000000021", "Token chết");
        dead.setTokenStatus("EXPIRED");
        List<PageMonitorService.PageEntry> entries = PageMonitorService.buildEntries(List.of(dead,
                token(2L, "9990000000000022", "Token sống"), cookie(3L, "99900000000023", "Chỉ cookie", null, null)));
        assertThat(entries).filteredOn(PageMonitorService::hasLiveToken)
                .extracting(PageMonitorService.PageEntry::name).containsExactly("Token sống");
    }

    @Test
    void tokenOnlyPageAndCookieWithoutTokenBothListed() {
        List<PageMonitorService.PageEntry> entries = PageMonitorService.buildEntries(List.of(
                cookie(174L, "999000000000013", "Pet Island", null, null),
                token(217L, "9990000000000014", "Làm Phước Hai Nè")));
        assertThat(entries).extracting(PageMonitorService.PageEntry::mode).containsExactly("COOKIE", "TOKEN_ONLY");
        assertThat(entries.get(0).hasToken()).isFalse();
    }

    @Test
    void endTimeBelongsToPreviousDay() {
        assertThat(PageMonitorService.statDateOf("2026-12-13T08:00:00+0000")).isEqualTo(LocalDate.of(2026, 12, 12));
        assertThat(PageMonitorService.statDateOf("bad")).isNull();
    }

    @Test
    void fetchContinuesFromLastDayAndBackfillsShortHistoryOnce() {
        LocalDate today = LocalDate.of(2026, 12, 23);
        assertThat(PageMonitorService.daysToFetch(null, null, today, true)).isEqualTo(89);
        // lịch sử ngắn: lấy bù 1 lần, sau đó chỉ nối tiếp
        assertThat(PageMonitorService.daysToFetch(today.minusDays(30), today.minusDays(7), today, false)).isEqualTo(89);
        assertThat(PageMonitorService.daysToFetch(today.minusDays(30), today.minusDays(7), today, true)).isEqualTo(9);
        assertThat(PageMonitorService.daysToFetch(today.minusDays(80), today.minusDays(1), today, false)).isEqualTo(3);
        assertThat(PageMonitorService.daysToFetch(today.minusDays(88), today.minusDays(88), today, true)).isEqualTo(89);
    }

    @Test
    void postingMergesEveryViaOfThePageAndTakesLatestTime() {
        LocalDateTime t = LocalDateTime.of(2026, 12, 20, 9, 0);
        Map<String, PageMonitorService.Posting> by = PageMonitorService.postingByPage(List.of(
                new Object[]{"999:PERSONAL_COOKIE:1", java.sql.Date.valueOf("2026-12-20"), 3L, t},
                new Object[]{"999:PERSONAL_COOKIE:2", LocalDate.of(2026, 12, 20), 2L, t.plusHours(5)},
                new Object[]{"888", LocalDate.of(2026, 12, 19), 7L, t.minusDays(1)}));
        PageMonitorService.Posting p = by.get("999");
        assertThat(p.byDay()).containsExactly(Map.entry(LocalDate.of(2026, 12, 20), 5));
        assertThat(p.lastAt()).isEqualTo(t.plusHours(5));
        assertThat(p.targets()).hasSize(2);
    }

    @Test
    void pageWithoutTokenHasNullMetricsNotZero() {
        Map<String, Object> out = PageMonitorService.buildOverview(PageMonitorService.buildEntries(List.of(
                cookie(1L, "111", "Chưa có token", null, null))), List.of(), List.of(), List.of(), PageGrowth.Range.of(7, null, null), LocalDateTime.of(2026, 12, 22, 9, 0));
        Map<?, ?> page = (Map<?, ?>) ((List<?>) out.get("pages")).get(0);
        assertThat(page.get("followers")).isNull();
        assertThat(page.get("dataEnd")).isNull();
        assertThat(((Map<?, ?>) page.get("growth")).get("d7")).isNull();
        assertThat((List<?>) page.get("spark")).isEmpty();
        Map<?, ?> total = (Map<?, ?>) out.get("total");
        assertThat(total.get("followers")).isNull();
        assertThat(((Map<?, ?>) total.get("d7")).get("views")).isNull();
    }

    @Test
    void queueTodayCountsOnlyThisPagesPosts() {
        LocalDateTime now = LocalDateTime.of(2026, 12, 14, 10, 0);
        List<PostQueue> posts = List.of(
                post("99900000000001:PERSONAL_COOKIE:164", "PUBLISHED", now.minusHours(2), now.minusHours(2)),
                post("99900000000001:PERSONAL_COOKIE:180", "PENDING", now.plusHours(1), null),
                post("99900000000001:PERSONAL_COOKIE:180", "PENDING", now.plusDays(1), null),
                post("99900000000004:PERSONAL_COOKIE:166", "PUBLISHED", now.minusHours(1), now.minusHours(1)));
        Map<String, Object> q = PageMonitorService.queueToday(posts, Set.of("99900000000001"), now);
        assertThat(q.get("publishedToday")).isEqualTo(1);
        assertThat(q.get("pendingToday")).isEqualTo(1);
        assertThat(q.get("nextAt")).isEqualTo(now.plusHours(1));
    }

    @Test
    void goldenHoursRankByAverageViewsAndNeedTwoPosts() {
        List<Map<String, Object>> posts = List.of(
                Map.of("createdTime", "2026-12-13T12:07:03+0000", "views", 1000L), // 19h VN
                Map.of("createdTime", "2026-12-12T12:30:00+0000", "views", 3000L), // 19h VN
                Map.of("createdTime", "2026-12-13T01:00:00+0000", "views", 500L),  // 8h VN
                Map.of("createdTime", "2026-12-12T01:10:00+0000", "views", 700L),  // 8h VN
                Map.of("createdTime", "2026-12-12T05:00:00+0000", "views", 9000L)); // 12h, 1 bài → bỏ
        List<Map<String, Object>> hours = PageMonitorService.goldenHours(posts);
        assertThat(hours).extracting(m -> m.get("hour")).containsExactly(19, 8);
        assertThat(hours.get(0).get("avgViews")).isEqualTo(2000L);
    }

    private static SocialAccount cookie(Long id, String pid, String name, String graphId, Boolean graphPosting) {
        return SocialAccount.builder().id(id).platform("FACEBOOK_PAGE").accountType("PERSONAL_COOKIE")
                .platformAccountId(pid).pageName(name).graphPageId(graphId).graphPosting(graphPosting)
                .tokenStatus("OK").build();
    }

    private static SocialAccount token(Long id, String pid, String name) {
        return SocialAccount.builder().id(id).platform("FACEBOOK_PAGE").accountType("PAGE_TOKEN")
                .platformAccountId(pid).pageName(name).accessToken("t").tokenStatus("OK").build();
    }

    private static PostQueue post(String target, String status, LocalDateTime scheduled, LocalDateTime published) {
        return PostQueue.builder().targetFanpageId(target).status(status).scheduledAt(scheduled).publishedAt(published).build();
    }
}
