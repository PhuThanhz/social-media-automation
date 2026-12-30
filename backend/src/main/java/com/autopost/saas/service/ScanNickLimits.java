package com.autopost.saas.service;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Giữ nick Facebook an toàn khi cào nhiều nguồn: cookie bị đăng xuất thì nghỉ lâu dần, mỗi nick chỉ mở một số nguồn
 * nhất định mỗi giờ. Chỉ nhớ trong bộ nhớ, không đụng tokenStatus nên không ảnh hưởng đăng bài.
 */
public class ScanNickLimits {

    /** Mức khởi đầu, chỉnh theo thực tế: 60 nguồn mỗi 30 phút cần khoảng 4 nick. */
    public static final int MAX_OPENS_PER_HOUR = 30;
    private static final long HOUR = 3_600_000L;
    private static final long[] REST_MS = {HOUR, 6 * HOUR, 24 * HOUR};
    private static final long FORGET_AFTER_MS = 72 * HOUR;

    private record Strike(int count, long until) {}

    /**
     * Nhớ theo nguyên chuỗi cookie chứ không theo nick: nick vừa có cookie mới (đăng nhập lại, gia hạn sau khi đăng)
     * là cào lại ngay, không phải chờ hết giờ nghỉ của cookie cũ.
     */
    private final Map<String, Strike> strikes = new ConcurrentHashMap<>();
    private final Map<String, Deque<Long>> opens = new ConcurrentHashMap<>();

    /** Facebook đăng xuất cookie này khi cào: nghỉ 1 giờ → 6 giờ → 24 giờ. Trả số giờ nghỉ. */
    public long loggedOut(String cookie, long now) {
        strikes.values().removeIf(s -> now - s.until > FORGET_AFTER_MS);
        Strike next = strikes.compute(cookie.trim(), (k, s) -> {
            int n = s == null ? 1 : s.count + 1;
            return new Strike(n, now + REST_MS[Math.min(n, REST_MS.length) - 1]);
        });
        return REST_MS[Math.min(next.count, REST_MS.length) - 1] / HOUR;
    }

    /** Cào được bình thường → xoá án cũ. */
    public void worked(String cookie) {
        if (cookie != null) strikes.remove(cookie.trim());
    }

    public boolean resting(String cookie, long now) {
        Strike s = strikes.get(cookie.trim());
        return s != null && s.until > now;
    }

    /** Từng bị đăng xuất và chưa lần nào cào lại được (kể cả khi đã hết giờ nghỉ). */
    public boolean suspect(String cookie) {
        return strikes.containsKey(cookie.trim());
    }

    public void opened(String cUser, long now) {
        if (cUser == null) return;
        Deque<Long> q = opens.computeIfAbsent(cUser, k -> new ArrayDeque<>());
        synchronized (q) {
            q.addLast(now);
        }
    }

    /** Nick đã mở đủ số nguồn cho phép trong 60 phút gần nhất. */
    public boolean spent(String cUser, long now) {
        Deque<Long> q = cUser == null ? null : opens.get(cUser);
        if (q == null) return false;
        synchronized (q) {
            while (!q.isEmpty() && now - q.peekFirst() >= HOUR) q.removeFirst();
            return q.size() >= MAX_OPENS_PER_HOUR;
        }
    }
}
