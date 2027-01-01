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

    private static String link(long expiresAt) {
        return "https://scontent.fsgn5-9.fna.fbcdn.net/v/t39/a_n.jpg?x=1&oe=" + Long.toHexString(expiresAt).toUpperCase() + "&_nc_sid=1";
    }

    @Test
    void knowsWhenSignedLinkDies() {
        long now = System.currentTimeMillis() / 1000;
        java.time.Duration twoDays = java.time.Duration.ofHours(48);
        assertThat(ExpiringMediaCache.expiresWithin(link(now + 3600), twoDays)).isTrue();
        assertThat(ExpiringMediaCache.expiresWithin(link(now + 5 * 86400), twoDays)).isFalse();
        assertThat(ExpiringMediaCache.expiresWithin(link(now - 60), twoDays)).isFalse();
        assertThat(ExpiringMediaCache.expiresWithin("https://i.imgur.com/a.jpg", twoDays)).isFalse();
    }

    @Test
    void usesSavedCopyOnlyAfterLinkDies(@org.junit.jupiter.api.io.TempDir java.nio.file.Path dir) throws Exception {
        long now = System.currentTimeMillis() / 1000;
        String dead = link(now - 60), alive = link(now + 3600);
        assertThat(ExpiringMediaCache.localCopyIfExpired(dir, dead, 8081)).isEqualTo(dead);
        java.nio.file.Files.write(dir.resolve(ExpiringMediaCache.hashOf(dead) + ".jpg"), new byte[]{1});
        assertThat(ExpiringMediaCache.localCopyIfExpired(dir, dead, 8081))
                .isEqualTo("http://localhost:8081/uploads/queue/" + ExpiringMediaCache.hashOf(dead) + ".jpg");
        assertThat(ExpiringMediaCache.localCopyIfExpired(dir, alive, 8081)).isEqualTo(alive);
    }

    @Test
    void pruneKeepsWaitingPosts(@org.junit.jupiter.api.io.TempDir java.nio.file.Path dir) throws Exception {
        String waiting = link(1);
        java.nio.file.Path keep = dir.resolve(ExpiringMediaCache.hashOf(waiting) + ".jpg"), old = dir.resolve("abc.jpg");
        for (java.nio.file.Path p : new java.nio.file.Path[]{keep, old}) {
            java.nio.file.Files.write(p, new byte[]{1});
            java.nio.file.Files.setLastModifiedTime(p, java.nio.file.attribute.FileTime.fromMillis(0));
        }
        assertThat(ExpiringMediaCache.pruneQueue(dir, java.util.List.of(waiting), 3)).isEqualTo(1);
        assertThat(keep).exists();
        assertThat(old).doesNotExist();
    }
}
