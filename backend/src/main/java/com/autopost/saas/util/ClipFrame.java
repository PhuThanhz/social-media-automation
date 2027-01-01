package com.autopost.saas.util;

import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.util.Arrays;
import java.util.regex.Pattern;

/**
 * Nhận ra clip ghép khung (không phải clip thô) qua ảnh bìa: dải một màu ở mép trên/dưới/trái/phải, hai đầu dải
 * cùng màu, hết ở cùng một hàng và ranh giới gắt. Tường trơn, nền trời không bị tính vì màu loang dần.
 */
public final class ClipFrame {

    private static final int NEAR = 8;
    private static final int SHARP = 18;
    /** "#ai" chỉ tính khi là hashtag: "ai" trong câu tiếng Việt nghĩa là "người nào". */
    private static final Pattern AI_TAG = Pattern.compile("#(ai|ai_?(cats?|videos?|generated|art|animation|animals?|kitten|meo|mèo)\\w*|(mèo|meo|cat|cats)ai)(?![\\p{L}\\p{N}_])",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    private ClipFrame() {
    }

    public static boolean isAiTagged(Object caption) {
        return caption != null && AI_TAG.matcher(caption.toString()).find();
    }

    public static boolean hasFrame(BufferedImage src) {
        int w = 180;
        int h = src.getHeight() >= src.getWidth() ? 320 : 180;
        BufferedImage im = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = im.createGraphics();
        g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
        g.drawImage(src, 0, 0, w, h, null);
        g.dispose();
        int[] px = im.getRGB(0, 0, w, h, null, 0, w);
        return bar(h, w, (r, c) -> px[r * w + c]) || bar(h, w, (r, c) -> px[(h - 1 - r) * w + c])
                || bar(w, h, (r, c) -> px[c * w + r]) || bar(w, h, (r, c) -> px[c * w + (w - 1 - r)]);
    }

    private interface Pixels {
        int at(int row, int col);
    }

    /** Hàng 0 là mép đang xét. */
    private static boolean bar(int rows, int cols, Pixels p) {
        int m = Math.max(3, cols * 5 / 100);
        int[][] edge = new int[3][4 * m * 2];
        int k = 0;
        for (int r = 1; r < 5; r++) {
            for (int c = 0; c < m; c++) {
                for (int col : new int[]{c, cols - 1 - c}) {
                    int v = p.at(r, col);
                    for (int ch = 0; ch < 3; ch++) edge[ch][k] = (v >> (16 - 8 * ch)) & 255;
                    k++;
                }
            }
        }
        int[] base = new int[3];
        for (int ch = 0; ch < 3; ch++) {
            Arrays.sort(edge[ch]);
            base[ch] = edge[ch][edge[ch].length / 2];
        }
        int left = run(rows, m, (r, c) -> far(p.at(r, c), base));
        int right = run(rows, m, (r, c) -> far(p.at(r, cols - 1 - c), base));
        int n = Math.min(left, right);
        if (Math.abs(left - right) > 3 || n < rows * 0.06 || n > rows * 0.6) return false;
        long same = 0;
        for (int r = 0; r < n; r++) for (int c = 0; c < cols; c++) if (far(p.at(r, c), base) <= NEAR) same++;
        if (same < 0.4 * n * cols) return false;
        int after = Math.min(rows - 1, n + 3);
        int sharp = 0;
        for (int c = 0; c < cols; c++) if (far(p.at(after, c), base) > SHARP) sharp++;
        return sharp >= 0.6 * cols;
    }

    /** Số hàng liên tiếp từ mép mà phần lề vẫn đúng màu dải. */
    private static int run(int rows, int m, Pixels distance) {
        int n = 0;
        while (n < rows) {
            int near = 0;
            for (int c = 0; c < m; c++) if (distance.at(n, c) <= NEAR) near++;
            if (near < 0.8 * m) break;
            n++;
        }
        return n;
    }

    private static int far(int rgb, int[] base) {
        return Math.max(Math.abs(((rgb >> 16) & 255) - base[0]), Math.max(Math.abs(((rgb >> 8) & 255) - base[1]), Math.abs((rgb & 255) - base[2])));
    }
}
