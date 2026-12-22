package com.autopost.saas.service;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class LotteryFilterTest {

    @Test
    void catchesLotteryKeywordsSeenInGoogleTrends() {
        for (String k : List.of("vietlott", "xsmb hom nay", "xổ số miền nam ngày 15 tháng 12", "xshg", "vietlott power 6/55",
                "xổ số minh ngọc - miền bắc", "xổ số miền trung thứ 3", "xsmn 14/12/2026", "xsbt", "kqxs", "soi cầu mb",
                "kết quả xổ số", "sổ xô miên bắc hôm nay", "quay thử xổ số miền bắc", "xo so mb")) {
            assertThat(LotteryFilter.isLottery(k)).as(k).isTrue();
        }
    }

    @Test
    void keepsNormalKeywords() {
        for (String k : List.of("rotten tomatoes", "lạm phát", "iphone xs max", "yamaha xsr 155", "ca sĩ minh ngọc",
                "câu lạc bộ bóng đá arsenal", "15 tháng 12", "miền bắc (việt nam)", "Taxo Solutions")) {
            assertThat(LotteryFilter.isLottery(k)).as(k).isFalse();
        }
    }

    @Test
    void harmlessTitleWithLotteryRelatedTermsIsLottery() {
        assertThat(LotteryFilter.isLotteryTrend("miền bắc (việt nam)",
                List.of("xsmb hôm nay", "kết quả xổ số miền bắc hôm nay", "xsmb", "sổ xô miên bắc hôm nay"))).isTrue();
        assertThat(LotteryFilter.isLotteryTrend("15 tháng 12",
                List.of("xổ số ngày 14 tháng 12", "xshcm", "xổ số hồ chí minh", "xsbt"))).isTrue();
        assertThat(LotteryFilter.isLotteryTrend("lạm phát", List.of("giá vàng", "cpi"))).isFalse();
        assertThat(LotteryFilter.isLotteryTrend("thời tiết", List.of("mưa", "xổ số", "bão", "lạnh"))).isFalse();
    }

    @Test
    void horoscopeTrendsAreFilteredToo() {
        for (String k : List.of("tử vi hôm nay", "tu vi 12 con giap", "cung hoàng đạo", "12 con giáp", "con số may mắn hôm nay")) {
            assertThat(LotteryFilter.isLottery(k)).as(k).isTrue();
        }
        assertThat(LotteryFilter.isLotteryTrend("16 tháng 12", List.of(
                "Tử vi 12 con giáp hôm nay 16/12: Thân vượng phát, Thìn khởi sắc rực rỡ",
                "Con số may mắn hôm nay 16/12- số cát lành - số tài lộc 12 con giáp",
                "Tử vi ngày 16 tháng 12: Tuổi Thân có người nâng đỡ, tuổi Ngọ tránh hơn thua"))).isTrue();
        for (String k : List.of("tư vấn tuyển sinh", "vi phạm giao thông", "giáp tết")) {
            assertThat(LotteryFilter.isLottery(k)).as(k).isFalse();
        }
    }
}
