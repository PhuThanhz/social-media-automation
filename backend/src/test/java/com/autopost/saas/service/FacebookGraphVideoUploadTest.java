package com.autopost.saas.service;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class FacebookGraphVideoUploadTest {

    @Test
    void metaCdnAndLocalVideosAreUploadedAsFile() {
        assertTrue(FacebookGraphApiService.needsBinaryVideoUpload(
                "https://instagram.fsgn5-22.fna.fbcdn.net/o1/v/t16/f2/m84/AQOX.mp4?oe=6B2712D5&_nc_sid=1"));
        assertTrue(FacebookGraphApiService.needsBinaryVideoUpload("https://scontent.cdninstagram.com/v/t50/abc.mp4"));
        assertTrue(FacebookGraphApiService.needsBinaryVideoUpload("http://localhost:8081/uploads/a.mp4"));
        assertTrue(FacebookGraphApiService.needsBinaryVideoUpload("/Users/x/uploads/a.mp4"));
    }

    @Test
    void otherLinksStayFileUrl() {
        assertFalse(FacebookGraphApiService.needsBinaryVideoUpload("https://example.com/video.mp4"));
        assertFalse(FacebookGraphApiService.needsBinaryVideoUpload("https://evil.com/fbcdn.net/x.mp4"));
        assertFalse(FacebookGraphApiService.needsBinaryVideoUpload(null));
    }

    @Test
    void normalizesRelativeGraphPermalinksForHistoryLinks() {
        assertEquals("https://www.facebook.com/reel/9990000000000007/",
                FacebookGraphApiService.normalizeFacebookPermalink("/reel/9990000000000007/"));
        assertEquals("https://www.facebook.com/watch/abc",
                FacebookGraphApiService.normalizeFacebookPermalink("//www.facebook.com/watch/abc"));
        assertEquals("https://www.facebook.com/example/posts/123",
                FacebookGraphApiService.normalizeFacebookPermalink("https://www.facebook.com/example/posts/123"));
        assertNull(FacebookGraphApiService.normalizeFacebookPermalink("  "));
    }
}
