package com.autopost.saas.service;

import java.util.List;

/** Xu hướng mới nổi khớp tuyến content → bot Telegram báo. */
public record TrendAlertEvent(List<Line> lines) {
    public record Line(String laneName, String keyword, long volume, int growthPct, List<String> related) {}
}
