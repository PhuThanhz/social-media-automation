package com.autopost.saas.service;

import com.autopost.saas.entity.PageDailyStat;
import com.autopost.saas.service.PageGrowth.*;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.*;

import static org.assertj.core.api.Assertions.assertThat;

class PageGrowthTest {

    private static final LocalDate END = LocalDate.of(2026, 12, 16);
    private static final LocalDateTime NOW = LocalDateTime.of(2026, 12, 18, 9, 0);

    private static PageDailyStat day(int daysBeforeEnd, Long views, Integer follows, Integer unfollows, Integer followers) {
        return PageDailyStat.builder().graphPageId("g").statDate(END.minusDays(daysBeforeEnd)).views(views)
                .engagements(views == null ? null : views / 10).newFollows(follows).unfollows(unfollows).followers(followers).build();
    }

    private static List<PageDailyStat> flat(int days, long recentViews, long olderViews) {
        List<PageDailyStat> rows = new ArrayList<>();
        for (int i = 0; i < days; i++) rows.add(day(i, i < 7 ? recentViews : olderViews, 10, 2, null));
        return rows;
    }

    @Test
    void chosenDatesAreExactAndNeverSlideBack() {
        List<PageDailyStat> rows = flat(14, 1000, 500);
        Window one = PageGrowth.window(rows, PageGrowth.Range.of(7, END, END));
        assertThat(one.length()).isEqualTo(1);
        assertThat(one.views().current()).isEqualTo(1000);
        assertThat(one.views().previous()).isEqualTo(1000);
        Window w = PageGrowth.window(rows, PageGrowth.Range.of(7, END.minusDays(8), END.minusDays(5)));
        assertThat(w.views().current()).isEqualTo(3000); // 2 ngày 1000, 2 ngày 500
        assertThat(PageGrowth.window(rows, PageGrowth.Range.of(7, END.plusDays(1), END.plusDays(1)))).isNull();
        assertThat(PageGrowth.window(rows, PageGrowth.Range.of(7, null, null))).isEqualTo(PageGrowth.window(rows, 7));
    }

    @Test
    void rangeIsClampedAndLoadsThePreviousPeriodToo() {
        assertThat(PageGrowth.Range.of(500, null, null).days()).isEqualTo(90);
        assertThat(PageGrowth.Range.of(7, END, END.minusDays(1)).fixed()).isFalse(); // ngày ngược
        assertThat(PageGrowth.Range.of(7, END.minusDays(400), END).days()).isEqualTo(90);
        assertThat(PageGrowth.Range.of(7, END.minusDays(9), END).loadFrom(END)).isBeforeOrEqualTo(END.minusDays(19));
    }

    @Test
    void windowEndsAtLatestDataDayNotToday() {
        List<PageDailyStat> rows = flat(14, 1000, 500);
        rows.add(day(-2, null, null, null, 5000)); // hôm nay mới chỉ có số người theo dõi
        Window w = PageGrowth.window(rows, 7);
        assertThat(w.to()).isEqualTo(END);
        assertThat(w.from()).isEqualTo(END.minusDays(6));
        assertThat(w.views().current()).isEqualTo(7000);
        assertThat(w.views().previous()).isEqualTo(3500);
        assertThat(w.views().pct()).isEqualTo(100.0);
    }

    @Test
    void percentNeedsFullPreviousPeriodAndLargeEnoughBase() {
        assertThat(PageGrowth.window(flat(10, 1000, 500), 7).views().pct()).isNull(); // kỳ trước chỉ 3 ngày
        Window small = PageGrowth.window(flat(14, 100, 10), 7); // mốc 70 lượt xem
        assertThat(small.views().pct()).isNull();
        assertThat(small.views().current()).isEqualTo(700);
        assertThat(PageGrowth.pct(500, 999)).isNull();
        assertThat(PageGrowth.pct(500, 1000)).isEqualTo(50.0);
    }

    @Test
    void missingDaysAreNotCountedAsZero() {
        List<PageDailyStat> rows = flat(14, 1000, 1000);
        rows.removeIf(r -> r.getStatDate().equals(END.minusDays(3)));
        Delta v = PageGrowth.window(rows, 7).views();
        assertThat(v.days()).isEqualTo(6);
        assertThat(v.current()).isEqualTo(6000);
        assertThat(v.pct()).isNull(); // 6 ngày so với 7 ngày → không so
    }

    @Test
    void followersPreferSnapshotDifference() {
        List<PageDailyStat> rows = flat(14, 1000, 1000);
        rows.get(7).setFollowers(10_000); // ngay trước kỳ
        rows.get(0).setFollowers(9_500);
        Followers f = PageGrowth.window(rows, 7).followers();
        assertThat(f.gained()).isEqualTo(-500);
        assertThat(f.start()).isEqualTo(10_000);
        assertThat(f.pct()).isEqualTo(-5.0);
        assertThat(f.follows()).isEqualTo(70);
        assertThat(f.unfollows()).isEqualTo(14);
    }

    @Test
    void followersFallBackToDailyFlow() {
        List<PageDailyStat> rows = flat(26, 1000, 1000);
        rows.get(0).setFollowers(5_208);
        Followers f = PageGrowth.window(rows, 30).followers();
        assertThat(f.gained()).isEqualTo(26 * 8);
        assertThat(f.start()).isEqualTo(5_000);
        assertThat(f.days()).isEqualTo(26); // ghi đúng là mới có 26/30 ngày
        assertThat(PageGrowth.window(rows, 30).enoughFollowers()).isTrue();
    }

    @Test
    void onlyTwoSnapshotsAreReportedButNotRanked() {
        Window w = PageGrowth.window(List.of(day(1, null, null, null, 72_659), day(0, null, null, null, 89_847)), 7);
        assertThat(w.followers().gained()).isEqualTo(17_188);
        assertThat(w.followers().days()).isEqualTo(1);
        assertThat(w.enoughFollowers()).isFalse();
        assertThat(w.views().current()).isNull();
        assertThat(w.enoughViews()).isFalse();
    }

    @Test
    void noDataGivesNullEverywhere() {
        assertThat(PageGrowth.window(List.of(), 7)).isNull();
        assertThat(PageGrowth.spark(List.of(), 30)).isEmpty();
        Map<String, Object> t = PageGrowth.total(Arrays.asList(null, null));
        assertThat(t.get("views")).isNull();
        assertThat(t.get("gained")).isNull();
        assertThat(t.get("viewsPct")).isNull();
    }

    @Test
    void tinyPageWithHugePercentDoesNotGetPercent() {
        // 20 → 120 người theo dõi là +500%, nhưng mốc dưới 1.000
        List<PageDailyStat> rows = flat(14, 1000, 1000);
        rows.get(7).setFollowers(20);
        rows.get(0).setFollowers(120);
        Followers f = PageGrowth.window(rows, 7).followers();
        assertThat(f.gained()).isEqualTo(100);
        assertThat(f.pct()).isNull();
    }

    @Test
    void totalComparesOnlyPagesWithBothPeriods() {
        Window old = PageGrowth.window(flat(14, 1000, 500), 7);
        Window fresh = PageGrowth.window(flat(7, 100_000, 0), 7);
        Map<String, Object> t = PageGrowth.total(List.of(old, fresh));
        assertThat(t.get("views")).isEqualTo(707_000L);
        assertThat(t.get("viewsPct")).isEqualTo(100.0); // page mới không thổi phồng %
        assertThat(t.get("pagesCompared")).isEqualTo(1);
    }

    @Test
    void dailyTotalsDropTrailingDaysReportedByFewPages() {
        List<List<PageDailyStat>> pages = new ArrayList<>();
        for (int i = 0; i < 5; i++) pages.add(new ArrayList<>(flat(5, 100, 100)));
        pages.get(0).add(day(-1, 100L, 0, 0, null)); // chỉ 1/5 page có ngày mới
        List<Map<String, Object>> d = PageGrowth.dailyTotals(pages);
        assertThat(d).hasSize(5);
        assertThat(d.get(4).get("date")).isEqualTo(END);
        assertThat(d.get(4).get("views")).isEqualTo(500L);
    }

    @Test
    void sparkKeepsGapsAsNull() {
        assertThat(PageGrowth.spark(List.of(day(0, 5L, 0, 0, null), day(2, 7L, 0, 0, null)), 4))
                .containsExactly(null, 7L, null, 5L);
    }

    // ------------------------------------------------------------------ cảnh báo

    private static List<String> codes(Health h, Window w, boolean views) {
        return PageGrowth.alerts(h, w, views, NOW).stream().map(Alert::code).toList();
    }

    private static Health ok(LocalDateTime last) {
        return new Health(false, true, "OK", true, true, false, last);
    }

    @Test
    void healthyPageHasNoAlert() {
        assertThat(codes(ok(NOW.minusHours(5)), PageGrowth.window(flat(14, 1000, 900), 7), true)).isEmpty();
    }

    @Test
    void dropAndSilenceAreReported() {
        Window w = PageGrowth.window(flat(14, 600, 1000), 7);
        assertThat(codes(ok(NOW.minusDays(4)), w, true)).containsExactly("DROP", "SILENT");
        assertThat(codes(ok(null), w, true)).containsExactly("DROP"); // chưa từng đăng qua tool ≠ ngừng đăng
    }

    @Test
    void smallPagesDoNotTriggerDrop() {
        assertThat(codes(ok(NOW), PageGrowth.window(flat(14, 1, 100), 7), true)).isEmpty();
    }

    @Test
    void deadTokenHidesStaleAndCookieDecidesSeverity() {
        Window w = PageGrowth.window(flat(14, 1000, 1000), 7);
        LocalDateTime later = NOW.plusDays(5);
        List<Alert> backed = PageGrowth.alerts(new Health(false, true, "EXPIRED", true, true, false, later), w, true, later);
        assertThat(backed).containsExactly(new Alert("TOKEN", "warn", "Token Graph hết hiệu lực"));
        List<Alert> alone = PageGrowth.alerts(new Health(false, true, "EXPIRED", true, false, true, later), w, true, later);
        assertThat(alone).extracting(Alert::level).containsExactly("error", "error");
        assertThat(PageGrowth.alerts(ok(later), w, true, later)).extracting(Alert::code).containsExactly("STALE");
    }

    @Test
    void followerLossIsReportedAndPausedPagesStayQuiet() {
        List<PageDailyStat> rows = flat(14, 1000, 1000);
        rows.get(7).setFollowers(11_521);
        rows.get(0).setFollowers(10_125);
        Window w = PageGrowth.window(rows, 7);
        assertThat(codes(ok(NOW), w, true)).containsExactly("UNFOLLOW");
        assertThat(codes(new Health(true, true, "EXPIRED", true, false, true, null), w, true)).isEmpty();
    }
}
