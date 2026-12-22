package com.autopost.saas.util;

import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Nhận ra cùng 1 bài gốc khi link khác dạng (share/p/… và posts/pfbid…): so file ảnh/video gốc của Facebook/Instagram,
 * hoặc caption đủ dài giống hệt. Caption ngắn kiểu "👍👍👍", "Cre: A" không đủ để kết luận trùng.
 */
public final class RepostDetector {

    private static final int MIN_CAPTION_LETTERS = 25;
    /** Tên file ảnh fbcdn: 937097270_2344526872992719_3779365945447325260_n.png — giữ nguyên dù host / chữ ký đổi. */
    private static final Pattern FB_IMAGE = Pattern.compile("/(\\d{6,}_\\d{6,}_\\d{6,}_[a-z])\\.(?:jpe?g|png|webp|gif)", Pattern.CASE_INSENSITIVE);
    /** Video fbcdn: /o1/v/…/<mã dài>.mp4 */
    private static final Pattern FB_VIDEO = Pattern.compile("/o1/v/[^?,\\s]*/([A-Za-z0-9_-]{40,})(?:\\.mp4)?");

    private RepostDetector() {
    }

    public static Set<String> mediaKeys(String mediaUrls) {
        Set<String> keys = new LinkedHashSet<>();
        if (mediaUrls == null) return keys;
        for (Pattern p : new Pattern[]{FB_IMAGE, FB_VIDEO}) {
            Matcher m = p.matcher(mediaUrls);
            while (m.find()) keys.add(m.group(1));
        }
        return keys;
    }

    static String normalizeCaption(String caption) {
        return caption == null ? "" : caption.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+", " ").trim();
    }

    public static boolean isSamePost(String captionA, String mediaA, String captionB, String mediaB) {
        Set<String> a = mediaKeys(mediaA);
        a.retainAll(mediaKeys(mediaB));
        if (!a.isEmpty()) return true;
        String caption = normalizeCaption(captionA);
        return caption.replace(" ", "").length() >= MIN_CAPTION_LETTERS && caption.equals(normalizeCaption(captionB));
    }
}
