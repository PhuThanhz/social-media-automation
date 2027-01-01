package com.autopost.saas.service;

import com.autopost.saas.entity.PageDailyStat;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class PageEarningsTest {

    private static final LocalDate D = LocalDate.of(2026, 12, 30);

    private static PageEarnings.Money parse(String json) throws Exception {
        return PageEarnings.parse(new ObjectMapper().readTree(json));
    }

    private static PageDailyStat day(int back, Long micros, String currency) {
        return PageDailyStat.builder().graphPageId("1").statDate(D.minusDays(back)).earningsMicros(micros).earningsCurrency(currency).build();
    }

    @Test
    void readsEveryShapeAndNeverGuessesCurrency() throws Exception {
        assertThat(parse("12.34")).isEqualTo(new PageEarnings.Money(12_340_000, null));
        assertThat(parse("0")).isEqualTo(new PageEarnings.Money(0, null));
        assertThat(parse("{\"currency\":\"USD\",\"microAmount\":2500000}")).isEqualTo(new PageEarnings.Money(2_500_000, "USD"));
        assertThat(parse("{\"reels\":1.5,\"photos\":0.25}")).isEqualTo(new PageEarnings.Money(1_750_000, null));
        assertThat(parse("{}")).isNull();
        assertThat(parse("\"abc\"")).isNull();
        assertThat(parse("null")).isNull();
    }

    @Test
    void periodEndsAtLastDayWithMoneyAndMissingIsNotZero() {
        assertThat(PageEarnings.period(List.of(day(0, null, null)), 7)).isNull();
        PageEarnings.Period p = PageEarnings.period(List.of(day(0, null, null), day(1, 300_000_000L, "USD"),
                day(3, 100_000_000L, "USD"), day(8, 200_000_000L, "USD"), day(9, 200_000_000L, "USD")), 7);
        assertThat(p.amount()).isEqualTo(4.0);
        assertThat(p.to()).isEqualTo(D.minusDays(1));
        assertThat(p.days()).isEqualTo(2);
        assertThat(p.previous()).isEqualTo(4.0);
        assertThat(p.pct()).isEqualTo(0.0);
    }

    @Test
    void chosenDatesWithoutMoneyAreNullNotZero() {
        List<PageDailyStat> rows = List.of(day(1, 300_000_000L, "USD"), day(2, 100_000_000L, "USD"));
        assertThat(PageEarnings.period(rows, PageGrowth.Range.of(7, D.minusDays(1), D.minusDays(1))).amount()).isEqualTo(3.0);
        assertThat(PageEarnings.period(rows, PageGrowth.Range.of(7, D, D))).isNull();
    }

    @Test
    void facebookSendsCentsNotDollars() {
        assertThat(PageEarnings.amount(274_000_000L, "USD")).isEqualTo(2.74);
        assertThat(PageEarnings.amount(5_000_000_000L, "VND")).isEqualTo(5000.0);
        assertThat(PageEarnings.amount(12_340_000L, null)).isEqualTo(12.34);
        assertThat(PageEarnings.amount(null, "USD")).isNull();
    }

    @Test
    void totalSkipsPagesWithoutMoneyAndRefusesMixedCurrency() {
        PageEarnings.Period usd = PageEarnings.period(List.of(day(0, 150_000_000L, "USD")), 7);
        PageEarnings.Period vnd = PageEarnings.period(List.of(day(0, 9_000_000L, "VND")), 7);
        assertThat(PageEarnings.total(Arrays.asList(usd, null, usd))).containsEntry("amount", 3.0).containsEntry("pages", 2);
        assertThat(PageEarnings.total(List.of(usd, vnd))).isNull();
        assertThat(PageEarnings.total(Arrays.asList((PageEarnings.Period) null))).isNull();
    }

    @Test
    void missingPermissionIsExplainedInPlainWords() {
        assertThat(PageMonitorService.postsError(10, "(#10) requires the 'pages_read_user_content' permission")).contains("tạo lại token");
        assertThat(PageMonitorService.postsError(190, "x")).isEqualTo("Token Graph hết hiệu lực");
    }
}
