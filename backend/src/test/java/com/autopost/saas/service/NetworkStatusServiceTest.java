package com.autopost.saas.service;

import org.junit.jupiter.api.Test;

import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;

class NetworkStatusServiceTest {

    @Test
    void remembersResultBrieflyAndNoticesNetworkComingBack() {
        AtomicBoolean up = new AtomicBoolean(false);
        AtomicInteger calls = new AtomicInteger();
        AtomicLong now = new AtomicLong(1_000_000);
        NetworkStatusService s = new NetworkStatusService(h -> { calls.incrementAndGet(); return up.get(); }, now::get);

        assertThat(s.isOnline()).isFalse();
        assertThat(calls.get()).isEqualTo(3);
        assertThat(s.isOnline()).isFalse();
        assertThat(calls.get()).isEqualTo(3);

        up.set(true);
        now.addAndGet(NetworkStatusService.OFFLINE_CACHE_MS);
        assertThat(s.isOnline()).isTrue();
    }

    @Test
    void oneReachableHostIsEnough() {
        assertThat(new NetworkStatusService(h -> h.equals("1.1.1.1"), () -> 0L).isOnline()).isTrue();
    }
}
