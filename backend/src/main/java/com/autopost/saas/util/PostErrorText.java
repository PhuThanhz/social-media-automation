package com.autopost.saas.util;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Đổi lỗi kỹ thuật lúc đăng bài thành câu nói rõ NGUYÊN NHÂN và CÁCH XỬ LÝ, hiện thẳng trong hàng đợi.
 * Câu về ảnh tránh chữ "hết hạn"/"cookie": giao diện dựa vào các chữ đó để gợi ý cập nhật cookie.
 */
public final class PostErrorText {

    private static final Pattern WORKER_ERROR = Pattern.compile("\"error\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)");
    private static final Pattern MEDIA_COUNT = Pattern.compile("(?iu)chỉ tải được (\\d+)/(\\d+) media");
    private static final Pattern IDENTITY = Pattern.compile("(?iu)(?:Trang|Tài khoản|Fanpage)\\s+\"([^\"]+)\"");

    private PostErrorText() {
    }

    /** Phần lỗi thật nằm trong JSON worker trả về; không có thì trả nguyên văn bỏ tiền tố. */
    static String core(String raw) {
        Matcher m = WORKER_ERROR.matcher(raw);
        String text = m.find() ? m.group(1).replace("\\n", " ").replace("\\\"", "\"")
                : raw.replaceFirst("(?i)^Lỗi Playwright Worker:\\s*", "");
        return text.replaceAll("\\s*\\(xem debug_[^)]*\\)", "").replaceAll("\\s*Xem debug_\\S+", "").trim();
    }

    public static String explain(String raw) {
        if (raw == null || raw.isBlank()) return "Lỗi không xác định khi đăng bài.";
        String lower = raw.toLowerCase();

        Matcher media = MEDIA_COUNT.matcher(raw);
        if (media.find()) {
            return "Không lấy được ảnh/video của bài (tải được " + media.group(1) + "/" + media.group(2)
                    + "). Link ảnh đã lưu không còn dùng được, lấy lại từ bài gốc cũng không được: bài gốc có thể đã bị xoá hoặc chuyển sang riêng tư."
                    + " Cách xử lý: mở bài gốc kiểm tra, nếu không còn thì thay ảnh khác hoặc xoá bài này.";
        }
        if (lower.contains("connection refused")) {
            return "Máy đăng bài (worker) đang tắt nên chưa gửi được gì lên Facebook. Cách xử lý: bật lại app rồi bấm Đăng lại.";
        }
        if (lower.contains("c_user") || lower.contains("i_user") || lower.contains("session expired") || lower.contains("checkpoint") || lower.contains("invalid token") || lower.contains("hết hạn")) {
            return "Phiên đăng nhập Facebook (Cookie/Token) đã hết hạn hoặc bị gỡ. Vui lòng kết nối lại tài khoản.";
        }
        if (lower.contains("spam") || lower.contains("giới hạn tần suất") || lower.contains("để bảo vệ cộng đồng")) {
            return "Facebook đang tạm chặn đăng bài do giới hạn tần suất (Spam Limit): \"Để bảo vệ cộng đồng khỏi spam, chúng tôi giới hạn tần suất bạn đăng bài...\". Hệ thống đã tự dời lịch đăng lại sau.";
        }
        if (lower.contains("xác nhận danh tính") || lower.contains("confirm your identity") || lower.contains("verify your identity")) {
            return "Lỗi danh tính Facebook: cần xác nhận danh tính trước khi có thể đăng dưới tên Page này.";
        }
        if (lower.contains("chưa gia nhập") || lower.contains("không tìm thấy ô đăng") || lower.contains("not member") || lower.contains("thành viên")) {
            Matcher identity = IDENTITY.matcher(raw.replace("\\\"", "\""));
            return identity.find()
                    ? "Lỗi danh tính Page \"" + identity.group(1).trim() + "\": chưa tham gia hoặc chưa được duyệt trong Nhóm này."
                    : "Lỗi danh tính: Page hoặc nick cá nhân chưa tham gia hoặc chưa được duyệt trong Nhóm này.";
        }
        if (lower.contains("fb_modal_stuck") || lower.contains("vẫn còn mở sau khi bấm đăng")) {
            return "Đã bấm Đăng nhưng Facebook không nhận, khung soạn bài vẫn mở (bài CHƯA lên). Facebook báo: "
                    + shorten(core(raw).replaceFirst("(?iu)^FB_MODAL_STUCK:\\s*", ""), 220)
                    + " Cách xử lý: thử đăng lại sau ít phút; nếu vẫn lỗi thì mở Facebook đăng tay một bài để xem nick có bị hạn chế không.";
        }
        if (lower.contains("không mở được modal") || lower.contains("không thể mở modal")) {
            return "Không mở được khung soạn bài trên Facebook sau nhiều lần thử (bài CHƯA lên). Thường do Facebook tải chậm, hiện thông báo che màn hình hoặc nick bị hạn chế."
                    + " Cách xử lý: bấm Đăng lại; nếu vẫn lỗi thì mở Facebook bằng nick này xem có thông báo gì không.";
        }
        if (lower.contains("không thể tải file") || lower.contains("cdn") || lower.contains("hỏng media")) {
            return "Không tải được file ảnh/video của bài, đường dẫn gốc có thể đã hỏng. Cách xử lý: thay ảnh/video rồi đăng lại.";
        }
        if (lower.contains("nodename nor servname") || lower.contains("unknownhost") || lower.matches("(?s).*i/o error on .*graph\\.facebook\\.com.*")) {
            return "Máy không kết nối được tới Facebook (mất mạng). Cách xử lý: kiểm tra mạng rồi bấm Đăng lại.";
        }
        if (lower.contains("timeout") || lower.contains("waiting for locator") || lower.contains("waiting for selector")) {
            return "Facebook phản hồi chậm hoặc đổi giao diện, chờ nút bấm quá lâu. Chi tiết: " + shorten(core(raw), 220);
        }
        return core(raw);
    }

    private static String shorten(String text, int max) {
        String t = text.replaceAll("\\s+", " ").trim();
        return t.length() > max ? t.substring(0, max) + "…" : t;
    }
}
