package com.autopost.saas.service;

import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Giãn nhịp quét tự động cho nguồn đang vắng bài hoặc hỏng lâu ngày. Chỉ nhớ trong bộ nhớ: khởi động lại thì
 * mọi nguồn về nhịp gốc. Quét bấm tay không hỏi lớp này nên luôn chạy đủ.
 */
class ScanBackoff {

    static final long MINUTE = 60_000L;
    /** Lỗi cố định lặp tới lần thứ mấy thì bắt đầu nghỉ dài. */
    private static final int ERRORS_BEFORE_REST = 3;
    private static final long[] ERROR_REST_MS = {60 * MINUTE, 6 * 60 * MINUTE, 24 * 60 * MINUTE};

    private record State(int empty, int errors, long at) {}

    private final Map<Long, State> states = new ConcurrentHashMap<>();

    /** Quét được: có bài mới thì về nhịp gốc, không thì cộng thêm 1 lượt trống. */
    void ok(Long id, int newCount, long now) {
        if (id == null) return;
        states.compute(id, (k, s) -> new State(newCount > 0 ? 0 : (s == null ? 0 : s.empty) + 1, 0, now));
    }

    /** Lỗi tạm (mạng, worker bận) không tính là trống và không gọi hàm này. */
    void permanentError(Long id, long now) {
        if (id == null) return;
        states.compute(id, (k, s) -> new State(s == null ? 0 : s.empty, (s == null ? 0 : s.errors) + 1, now));
    }

    void reset(Long id) {
        if (id != null) states.remove(id);
    }

    /** Page/group cào liên tục: trống 2 lượt → 30 phút, 4 lượt → 60 phút, 8 lượt → 120 phút. */
    long targetDelayMs(Long id, int baseMinutes) {
        State s = states.get(id);
        int empty = s == null ? 0 : s.empty;
        return Math.max(baseMinutes, empty >= 8 ? 120 : empty >= 4 ? 60 : empty >= 2 ? 30 : baseMinutes) * MINUTE;
    }

    boolean targetDue(Long id, int baseMinutes, long now) {
        return elapsed(id, targetDelayMs(id, baseMinutes), baseMinutes * MINUTE, now);
    }

    /** Tin theo từ khoá: trống 3 lượt → 30 phút. */
    boolean keywordDue(Long id, int baseMinutes, long now) {
        State s = states.get(id);
        return s == null || s.empty < 3 || elapsed(id, 30 * MINUTE, baseMinutes * MINUTE, now);
    }

    /** Kênh Threads (mỗi lượt mở một trình duyệt): trống 3 lượt → 3 giờ/lần, nới 10 phút cho khớp nhịp tuyến. */
    boolean threadsDue(Long id, long now) {
        State s = states.get(id);
        return s == null || s.empty < 3 || now - s.at >= 170 * MINUTE;
    }

    /** false = nguồn đang nghỉ vì lỗi cố định lặp lại. */
    boolean errorRestOver(Long id, long now) {
        State s = states.get(id);
        if (s == null || s.errors < ERRORS_BEFORE_REST) return true;
        return now - s.at >= ERROR_REST_MS[Math.min(s.errors - ERRORS_BEFORE_REST, ERROR_REST_MS.length - 1)];
    }

    /** Nới nửa nhịp: thứ tự nguồn trong mỗi vòng xê dịch vài phút, so đúng từng giây sẽ lỡ mất cả một vòng. */
    private boolean elapsed(Long id, long delay, long base, long now) {
        State s = states.get(id);
        return s == null || delay <= base || now - s.at >= delay - base / 2;
    }

    /** Lỗi quét lại ngay cũng vô ích: bị chặn, link chết, không phải RSS. */
    static boolean isPermanentMessage(String m) {
        if (m == null) return false;
        String x = m.toLowerCase(Locale.ROOT);
        return x.contains("http 403") || x.contains("http 404") || x.contains("http 410") || x.contains("không đọc được bài nào") || x.contains("không có hashtag");
    }
}
