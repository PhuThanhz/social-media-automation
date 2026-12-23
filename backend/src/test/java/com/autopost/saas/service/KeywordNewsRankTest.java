package com.autopost.saas.service;

import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;

class KeywordNewsRankTest {

    private static final LocalDateTime NOW = LocalDateTime.of(2026, 12, 23, 10, 0);

    private static Map<String, Object> bai(String url, String title, String author, String at) {
        return Map.of("url", url, "title", title, "author", author, "postedAt", at);
    }

    private static List<String> urls(List<Map<String, Object>> l) {
        return l.stream().map(m -> m.get("url").toString()).toList();
    }

    @Test
    void boBaiQuaCuVaBaiTrung() {
        var out = KeywordWebHuntService.rankNews(List.of(
                bai("a", "Lãi suất tăng", "VnEconomy", "2026-12-22T08:00:00"),
                bai("b", "Lãi suất 2024", "Vietnamnet", "2024-01-25T08:00:00"),
                bai("c", "LÃI SUẤT TĂNG!", "Báo Mới", "2026-12-22T09:00:00"),
                bai("a", "Tiêu đề khác", "VnEconomy", "2026-12-22T08:00:00"),
                Map.of("url", "d", "title", "Không rõ ngày", "author", "Tuổi Trẻ")), 10, NOW);
        assertEquals(List.of("a", "d"), urls(out));
    }

    @Test
    void trangGiatTitXepSauVaCatDungSoBai() {
        var in = List.of(
                bai("low", "Một", "Tin tức 24h", "2026-12-23T08:00:00"),
                bai("x", "Hai", "Tuổi Trẻ", "2026-12-22T08:00:00"),
                bai("y", "Ba", "Báo Tiền Phong", "2026-12-21T08:00:00"));
        assertEquals(List.of("x", "y", "low"), urls(KeywordWebHuntService.rankNews(in, 10, NOW)));
        assertEquals(List.of("x", "y"), urls(KeywordWebHuntService.rankNews(in, 2, NOW)));
    }
}
