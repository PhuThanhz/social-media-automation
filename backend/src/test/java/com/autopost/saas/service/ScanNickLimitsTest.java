package com.autopost.saas.service;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class ScanNickLimitsTest {
    private static final long H = 3_600_000L;
    private final ScanNickLimits limits = new ScanNickLimits();

    @Test
    void deadCookieRestsLongerEachTimeUntilItWorks() {
        assertThat(limits.loggedOut("c", 0)).isEqualTo(1);
        assertThat(limits.resting("c", H - 1)).isTrue();
        assertThat(limits.resting("c", H)).isFalse();
        assertThat(limits.suspect("c")).as("hết giờ nghỉ nhưng chưa cào lại được").isTrue();
        assertThat(limits.loggedOut("c", H)).isEqualTo(6);
        assertThat(limits.loggedOut("c", 7 * H)).isEqualTo(24);
        assertThat(limits.loggedOut("c", 31 * H)).isEqualTo(24);
        assertThat(limits.resting("cookie mới", 31 * H)).isFalse();
        limits.worked("c");
        assertThat(limits.suspect("c")).isFalse();
        assertThat(limits.loggedOut("c", 60 * H)).isEqualTo(1);
    }

    @Test
    void hourlyLimitSlidesAndIsPerNick() {
        for (int i = 0; i < ScanNickLimits.MAX_OPENS_PER_HOUR; i++) limits.opened("1", i);
        assertThat(limits.spent("1", 1000)).isTrue();
        assertThat(limits.spent("2", 1000)).isFalse();
        assertThat(limits.spent("1", H)).as("lượt đầu tiên đã qua 60 phút").isFalse();
    }
}
