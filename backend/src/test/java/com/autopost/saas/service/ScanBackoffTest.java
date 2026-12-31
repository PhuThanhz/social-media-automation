package com.autopost.saas.service;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class ScanBackoffTest {
    private static final long M = ScanBackoff.MINUTE;
    private final ScanBackoff b = new ScanBackoff();

    @Test
    void quietTargetSlowsDownAndRecovers() {
        assertThat(b.targetDue(1L, 15, 0)).isTrue();
        b.ok(1L, 0, 0);
        assertThat(b.targetDue(1L, 15, 14 * M)).isTrue();
        b.ok(1L, 0, 0);
        assertThat(b.targetDue(1L, 15, 15 * M)).isFalse();
        assertThat(b.targetDue(1L, 15, 29 * M)).isTrue();
        b.ok(1L, 0, 0);
        b.ok(1L, 0, 0);
        assertThat(b.targetDue(1L, 15, 45 * M)).isFalse();
        assertThat(b.targetDue(1L, 15, 59 * M)).isTrue();
        b.ok(1L, 3, 0);
        assertThat(b.targetDue(1L, 15, 13 * M)).isTrue();
    }

    @Test
    void neverFasterThanChosenInterval() {
        for (int i = 0; i < 6; i++) b.ok(1L, 0, 0);
        assertThat(b.targetDelayMs(1L, 120)).isEqualTo(120 * M);
        assertThat(b.targetDue(1L, 120, 119 * M)).isTrue();
    }

    @Test
    void keywordSearchSlowsAfterThreeEmpty() {
        b.ok(1L, 0, 0);
        b.ok(1L, 0, 0);
        assertThat(b.keywordDue(1L, 10, 10 * M)).isTrue();
        b.ok(1L, 0, 0);
        assertThat(b.keywordDue(1L, 10, 20 * M)).isFalse();
        assertThat(b.keywordDue(1L, 10, 30 * M)).isTrue();
    }

    @Test
    void quietThreadsChannelIsReadEveryThreeHours() {
        assertThat(b.threadsDue(1L, 0)).isTrue();
        b.ok(1L, 0, 0);
        b.ok(1L, 0, 0);
        assertThat(b.threadsDue(1L, 60 * M)).isTrue();
        b.ok(1L, 0, 0);
        assertThat(b.threadsDue(1L, 120 * M)).isFalse();
        assertThat(b.threadsDue(1L, 180 * M)).isTrue();
        b.ok(1L, 2, 180 * M);
        assertThat(b.threadsDue(1L, 181 * M)).isTrue();
    }

    @Test
    void permanentErrorsRestLongerEachTime() {
        b.permanentError(1L, 0);
        b.permanentError(1L, 0);
        assertThat(b.errorRestOver(1L, 1)).isTrue();
        b.permanentError(1L, 0);
        assertThat(b.errorRestOver(1L, 59 * M)).isFalse();
        assertThat(b.errorRestOver(1L, 60 * M)).isTrue();
        b.permanentError(1L, 0);
        assertThat(b.errorRestOver(1L, 5 * 60 * M)).isFalse();
        b.permanentError(1L, 0);
        b.permanentError(1L, 0);
        assertThat(b.errorRestOver(1L, 23 * 60 * M)).isFalse();
        assertThat(b.errorRestOver(1L, 24 * 60 * M)).isTrue();
        b.reset(1L);
        assertThat(b.errorRestOver(1L, 1)).isTrue();
    }

    @Test
    void onlyHopelessErrorsArePermanent() {
        assertThat(ScanBackoff.isPermanentMessage("Reddit chặn đọc qua cookie (HTTP 403)")).isTrue();
        assertThat(ScanBackoff.isPermanentMessage("Không đọc được bài nào — link có phải RSS không?")).isTrue();
        assertThat(ScanBackoff.isPermanentMessage("Báo trả lỗi HTTP 502")).isFalse();
        assertThat(ScanBackoff.isPermanentMessage(null)).isFalse();
    }

    @Test
    void longQuietTargetIsReadEveryTwoHours() {
        for (int i = 0; i < 7; i++) b.ok(1L, 0, 0);
        assertThat(b.targetDelayMs(1L, 15)).isEqualTo(60 * M);
        b.ok(1L, 0, 0);
        assertThat(b.targetDelayMs(1L, 15)).isEqualTo(120 * M);
        b.ok(1L, 1, 0);
        assertThat(b.targetDelayMs(1L, 15)).isEqualTo(15 * M);
    }
}
