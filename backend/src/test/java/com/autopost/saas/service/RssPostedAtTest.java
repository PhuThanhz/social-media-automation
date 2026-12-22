package com.autopost.saas.service;

import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;

class RssPostedAtTest {
    private static final LocalDateTime NOW = LocalDateTime.of(2026, 12, 22, 17, 40);

    @Test
    void rfcDateWithColonOffset() {
        assertThat(RssFeedService.postedAt("Tue, 22 Dec 2026 17:36:47 +07:00", "https://www.sggp.org.vn/rss/home.rss", NOW)).isEqualTo("2026-12-22T17:36:47");
        assertThat(RssFeedService.postedAt("Tue, 22 Dec 2026 17:36:47 +0700", "https://a.vn/rss", NOW)).isEqualTo("2026-12-22T17:36:47");
    }

    @Test
    void vietnamTimeLabeledUtcIsNotShifted() {
        assertThat(RssFeedService.postedAt("2026-12-22T17:24:00+00:00", "https://baothanhhoa.vn/feed", NOW)).isEqualTo("2026-12-22T17:24");
        assertThat(RssFeedService.postedAt("2026-12-21T07:50:50Z", "https://baosonla.vn/rss/x.rss", NOW)).isEqualTo("2026-12-21T07:50:50");
    }

    @Test
    void realUtcStillConverted() {
        assertThat(RssFeedService.postedAt("Tue, 22 Dec 2026 10:00:00 GMT", "https://vtv.vn/rss", NOW)).isEqualTo("2026-12-22T17:00");
        assertThat(RssFeedService.postedAt("2026-12-22T01:00:28-08:00", "https://www.tmz.com/rss.xml", NOW)).isEqualTo("2026-12-22T16:00:28");
    }

    @Test
    void futureTimeIsDropped() {
        assertThat(RssFeedService.postedAt("12/23/2026 4:45:00 AM", "https://tuoitre.vn/rss", NOW)).isNull();
    }
}
