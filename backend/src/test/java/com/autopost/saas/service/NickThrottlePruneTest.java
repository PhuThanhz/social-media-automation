package com.autopost.saas.service;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class NickThrottlePruneTest {

    @Test
    void oldStartsExpireEvenWhenRestoredOutOfOrder() {
        NickThrottleService service = new NickThrottleService();
        long now = 100_000_000L;
        service.recordStart("nick", now);                // bài mới nhất được nạp trước
        service.recordStart("nick", now - 50 * 60_000L); // bài cũ hơn nạp sau
        assertThat(service.startsInLastHour("nick", now)).isEqualTo(2);
        assertThat(service.startsInLastHour("nick", now + 20 * 60_000L)).isEqualTo(1);
        assertThat(service.startsInLastHour("nick", now + 60 * 60_000L)).isZero();
    }
}
