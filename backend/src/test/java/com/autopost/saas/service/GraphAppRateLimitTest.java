package com.autopost.saas.service;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class GraphAppRateLimitTest {

    @AfterEach
    void reset() {
        FacebookGraphApiService.clearAppRateLimitForTest();
    }

    @Test
    void cooldownTurnsOnAfterAppLimit() {
        assertThat(FacebookGraphApiService.isAppRateLimited()).isFalse();
        FacebookGraphApiService.markAppRateLimited();
        assertThat(FacebookGraphApiService.isAppRateLimited()).isTrue();
    }
}
