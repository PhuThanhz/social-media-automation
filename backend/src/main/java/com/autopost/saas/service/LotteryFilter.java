package com.autopost.saas.service;

import java.util.Collection;
import java.util.regex.Pattern;

/**
 * Nhận ra từ khoá / tin xổ số (kết quả xổ số, Vietlott, soi cầu, lô đề…) và tử vi (12 con giáp, cung hoàng đạo,
 * con số may mắn) — ngày nào cũng lên top tìm kiếm nhưng không đăng được cho tuyến nội dung nào,
 * nên bỏ khỏi Xu hướng và báo Telegram.
 */
public final class LotteryFilter {

    private LotteryFilter() {
    }

    private static final Pattern LOTTERY = Pattern.compile(
            "\\bx[oổôồ]\\s*s[oốổôồ]\\b|\\bs[oổ]\\s*x[oôố]\\b" // xổ số, xo so, "sổ xô" gõ ngược
                    + "|\\bxs(?!max)[a-z]{2,3}\\b|\\bkqxs\\b|\\bsxm[bnt]\\b" // xsmb, xsmn, xshcm, xspy, xsbt, kqxs… (không bắt "iPhone XS", "XSR")
                    + "|vietlott|\\bpower\\s*6\\s*/\\s*55\\b|\\bmega\\s*6\\s*/\\s*45\\b|\\b6\\s*/\\s*(55|45)\\b|\\bmax\\s*3d\\b|\\bkeno\\b"
                    + "|soi\\s*c[aầ]u|\\bl[oô]\\s*[dđ][eề]\\b|quay\\s*th[uử]\\s*x|d[uự]\\s*[dđ]o[aá]n\\s*x"
                    + "|k[eế]t\\s*qu[aả]\\s*(x|power|mega)"
                    // Tử vi / bói toán: cũng lên top mỗi ngày ("16 tháng 12" toàn bài tử vi 12 con giáp)
                    + "|\\bt[uử]\\s*vi\\b|\\bcon\\s*gi[aá]p\\b|ho[aà]ng\\s*[dđ][aạ]o|con\\s*s[oố]\\s*may\\s*m[aắ]n|horoscope|xem\\s*b[oó]i|\\bgieo\\s*qu[eẻ]\\b",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE | Pattern.UNICODE_CHARACTER_CLASS);

    public static boolean isLottery(String text) {
        return text != null && !text.isBlank() && LOTTERY.matcher(text).find();
    }

    /**
     * Xu hướng Google là xổ số khi tên khớp, hoặc tên trông vô hại ("15 tháng 12", "miền bắc (việt nam)")
     * nhưng từ nửa số từ liên quan trở lên là xổ số.
     */
    public static boolean isLotteryTrend(String title, Collection<String> related) {
        if (isLottery(title)) return true;
        if (related == null || related.isEmpty()) return false;
        long hits = related.stream().filter(LotteryFilter::isLottery).count();
        return hits * 2 >= related.size();
    }
}
