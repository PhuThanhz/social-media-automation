package com.autopost.saas.util;

import org.junit.jupiter.api.Test;

import java.awt.*;
import java.awt.image.BufferedImage;

import static org.assertj.core.api.Assertions.assertThat;

class ClipFrameTest {

    /** Cảnh thật giả lập: màu loang dần, mép không đồng màu. */
    private static BufferedImage scene(int w, int h) {
        BufferedImage im = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB);
        for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) im.setRGB(x, y, new Color(90 + 100 * x / w, 70 + 120 * y / h, 120 + 60 * (x + y) / (w + h)).getRGB());
        return im;
    }

    private static BufferedImage bars(Color c, int top, int bottom, int left) {
        BufferedImage im = scene(360, 640);
        Graphics2D g = im.createGraphics();
        g.setColor(c);
        g.fillRect(0, 0, 360, top);
        g.fillRect(0, 640 - bottom, 360, bottom);
        g.fillRect(0, 0, left, 640);
        g.setColor(Color.YELLOW); // hình 😂 nằm trong dải
        if (bottom > 100) g.fillOval(120, 640 - bottom + 20, 80, 80);
        g.dispose();
        return im;
    }

    @Test
    void findsBarsOnAnySide() {
        assertThat(ClipFrame.hasFrame(bars(Color.BLACK, 160, 180, 0))).isTrue();
        assertThat(ClipFrame.hasFrame(bars(Color.PINK, 0, 200, 0))).isTrue();
        assertThat(ClipFrame.hasFrame(bars(Color.WHITE, 0, 0, 50))).isTrue();
    }

    @Test
    void rawClipIsKept() {
        assertThat(ClipFrame.hasFrame(scene(360, 640))).isFalse();
        assertThat(ClipFrame.hasFrame(scene(640, 360))).isFalse();
        // Tối đen cả khung hình (quay đêm) không phải khung
        assertThat(ClipFrame.hasFrame(new BufferedImage(360, 640, BufferedImage.TYPE_INT_RGB))).isFalse();
    }

    @Test
    void aiOnlyCountsAsHashtag() {
        assertThat(ClipFrame.isAiTagged("Cute #AICats #fyp")).isTrue();
        assertThat(ClipFrame.isAiTagged("mèo #ai")).isTrue();
        assertThat(ClipFrame.isAiTagged("Nhà này ai mới là chủ? #aimalachu #cat")).isFalse();
    }
}
