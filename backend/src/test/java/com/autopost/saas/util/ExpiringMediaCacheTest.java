package com.autopost.saas.util;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class ExpiringMediaCacheTest {

    @Test
    void detectsSignedCdnHosts() {
        assertThat(ExpiringMediaCache.isExpiringCdnUrl("https://instagram.fsgn5-18.fna.fbcdn.net/o1/v/t16/f2/m84/AQ.mp4?oe=1")).isTrue();
        assertThat(ExpiringMediaCache.isExpiringCdnUrl("https://scontent.cdninstagram.com/v/a.jpg")).isTrue();
        assertThat(ExpiringMediaCache.isExpiringCdnUrl("https://v16-webapp.tiktokcdn.com/x/video.mp4")).isTrue();
        assertThat(ExpiringMediaCache.isExpiringCdnUrl("http://localhost:8081/uploads/a.mp4")).isFalse();
        assertThat(ExpiringMediaCache.isExpiringCdnUrl("https://i.imgur.com/a.jpg")).isFalse();
        assertThat(ExpiringMediaCache.isExpiringCdnUrl("not a url")).isFalse();
    }

    @Test
    void keepsNonCdnUrlsUntouched() {
        String u = "https://i.imgur.com/a.jpg";
        assertThat(ExpiringMediaCache.persistIfExpiring(u, "http://localhost:8081/uploads/")).isSameAs(u);
    }

    @Test
    void picksExtensionFromContentTypeOrPath() {
        assertThat(ExpiringMediaCache.extensionFor("video/mp4", "https://x/o1/v/AQ")).isEqualTo(".mp4");
        assertThat(ExpiringMediaCache.extensionFor("image/jpeg", "https://x/a")).isEqualTo(".jpg");
        assertThat(ExpiringMediaCache.extensionFor("", "https://x/a.webp?x=1")).isEqualTo(".webp");
        assertThat(ExpiringMediaCache.extensionFor("application/octet-stream", "https://x/AQ")).isEqualTo(".mp4");
    }
}
