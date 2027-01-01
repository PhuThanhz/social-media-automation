package com.autopost.saas.util;

import java.text.Normalizer;
import java.util.regex.Pattern;

/** Caption tiếng Việt hay tiếng Anh, để tuyến chỉ nhận bài đúng thứ tiếng. */
public final class CaptionLang {

    public static final String VI = "VI";
    public static final String EN = "EN";

    private static final Pattern VIET = Pattern.compile("[ăđơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉĩịọỏốồổỗộớờởỡợụủũứừửữựỳỵỷỹ]", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    private static final Pattern FOREIGN = Pattern.compile("[\\p{L}&&[^\\p{IsLatin}]]|[ñ¿¡ßçşğøåæœ]", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    private CaptionLang() {
    }

    /** Kênh, page người dùng tự chọn cho tuyến: chỉ bỏ bài viết rõ ràng bằng tiếng khác, bài không chữ vẫn nhận. */
    public static boolean clashes(String lang, Object caption) {
        if (lang == null || caption == null) return false;
        String t = Normalizer.normalize(caption.toString(), Normalizer.Form.NFC);
        boolean viet = VIET.matcher(t).find();
        return VI.equals(lang) ? !viet && FOREIGN.matcher(t).find() : viet || FOREIGN.matcher(t).find();
    }

    /** lang null = nhận mọi tiếng. region: nước của người đăng (TikTok có, chỗ khác null), dùng khi caption chỉ có hashtag. */
    public static boolean matches(String lang, Object caption, Object region) {
        if (lang == null) return true;
        String t = caption == null ? "" : Normalizer.normalize(caption.toString(), Normalizer.Form.NFC);
        boolean viet = VIET.matcher(t).find();
        boolean fromVn = "VN".equals(region);
        if (viet) return VI.equals(lang);
        if (FOREIGN.matcher(t).find()) return false;
        // Bỏ hashtag, @tên rồi mà không còn chữ nào → xem người đăng ở đâu
        boolean onlyTags = t.replaceAll("[#@][\\p{L}\\p{N}_.]+", "").chars().noneMatch(Character::isLetter);
        return VI.equals(lang) == (fromVn && onlyTags);
    }
}
