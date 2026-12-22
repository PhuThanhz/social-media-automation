package com.autopost.saas.util;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class RepostDetectorTest {

    private static final String IMG_A = "https://scontent.fhan4-1.fna.fbcdn.net/v/t39.99422-6/937097270_9990000000000017_9990000000000000018_n.png?oh=1";
    private static final String IMG_A_OTHER_HOST = "https://scontent.fsgn5-3.fna.fbcdn.net/v/t39.99422-6/937097270_9990000000000017_9990000000000000018_n.png?oh=2";
    private static final String IMG_B = "https://scontent.fsgn5-3.fna.fbcdn.net/v/t39.99422-6/972103483_9990000000000027_9990000000000000028_n.png";

    @Test
    void sameImageFromDifferentLinkIsRepostEvenWithEmojiCaption() {
        assertThat(RepostDetector.isSamePost("😱😱😱", IMG_A, "😱", IMG_A_OTHER_HOST)).isTrue();
    }

    @Test
    void sameVideoFromDifferentHostIsRepost() {
        String token = "AQNvideoTokenGiaDeTest_0123456789abcdefghijklmnopqrstuvwxyz";
        assertThat(RepostDetector.isSamePost("a", "https://x.fhan4-3.fna.fbcdn.net/o1/v/t2/f2/m366/" + token + ".mp4?_nc=1",
                "b", "https://y.fsgn5-10.fna.fbcdn.net/o1/v/t2/f2/m366/" + token + ".mp4?_nc=2")).isTrue();
    }

    @Test
    void shortCreditCaptionWithDifferentImagesIsNotRepost() {
        assertThat(RepostDetector.isSamePost("  Cre: Susi Axcel", IMG_A, "  Cre: Susi Axcel", IMG_B)).isFalse();
        assertThat(RepostDetector.isSamePost("👍👍👍", IMG_A, "👍👍👍", IMG_B)).isFalse();
    }

    @Test
    void longIdenticalCaptionIsRepostEvenWhenMediaWasReencoded() {
        String c = "Mỗi ngày bé mèo này đều bận rộn với đám gối ghiền của mình";
        assertThat(RepostDetector.isSamePost(c, IMG_A, c + " …", IMG_B)).isTrue();
        assertThat(RepostDetector.isSamePost(c, null, "Khác hẳn", null)).isFalse();
    }
}
