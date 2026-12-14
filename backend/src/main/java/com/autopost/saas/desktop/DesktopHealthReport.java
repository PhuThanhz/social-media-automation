package com.autopost.saas.desktop;

import com.autopost.saas.util.LocalServices;
import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.*;
import java.util.regex.Pattern;

/**
 * Bản Desktop: tóm tắt "tình trạng máy khách" gửi kèm DesktopAccountSync lên license server,
 * để admin thấy khách đang lỗi gì mà không phải đợi khách nhắn.
 * Không gửi nội dung bài, cookie hay token — chỉ số đếm + câu lỗi đã che dữ liệu nhạy cảm.
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class DesktopHealthReport {

    /** Gửi tối đa 10 phút/lần (vòng đồng bộ tài khoản chạy mỗi phút). */
    static final long INTERVAL_MS = 10 * 60_000L;
    private static final int MAX_LOG_LINES = 15;
    private static final Pattern LOG_ERROR = Pattern.compile("ERROR|Exception|Error:|❌|FATAL|UnhandledPromiseRejection");

    private final EntityManager em;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    private long lastSentAt = 0;

    /** Trả về báo cáo nếu đã tới lượt gửi, ngược lại null. */
    public Map<String, Object> dueReport() {
        long now = System.currentTimeMillis();
        if (now - lastSentAt < INTERVAL_MS) return null;
        lastSentAt = now;
        try {
            return build();
        } catch (Exception e) {
            log.debug("[Health] Không lập được báo cáo: {}", e.getMessage());
            return Map.of("error", redact(String.valueOf(e.getMessage())));
        }
    }

    /** Dùng cho nút "Kiểm tra hệ thống" trong app (cũng chạy được ở bản web/dev). */
    public Map<String, Object> build() {
        LocalDateTime since = LocalDateTime.now().minusHours(24);
        Map<String, Object> h = new LinkedHashMap<>();
        h.put("appVersion", Optional.ofNullable(System.getenv("APP_VERSION")).orElse("?"));
        h.put("os", System.getProperty("os.name") + " " + System.getProperty("os.version") + " " + System.getProperty("os.arch"));
        h.put("workerOk", workerAlive());

        Map<String, Long> byStatus = new LinkedHashMap<>();
        for (Object[] row : em.createQuery(
                        "select p.status, count(p) from PostQueue p where p.updatedAt >= :since group by p.status", Object[].class)
                .setParameter("since", since).getResultList()) {
            byStatus.put(String.valueOf(row[0]), ((Number) row[1]).longValue());
        }
        h.put("posts24h", byStatus);

        List<String> errors = em.createQuery(
                        "select p.errorMessage from PostQueue p where p.status = 'FAILED' and p.updatedAt >= :since order by p.updatedAt desc",
                        String.class)
                .setParameter("since", since).setMaxResults(300).getResultList();
        h.put("topErrors", topErrors(errors, 8));

        h.put("expiredAccounts", em.createQuery(
                        "select count(a) from SocialAccount a where a.tokenStatus = 'EXPIRED'", Long.class)
                .getSingleResult());
        h.put("pendingDue", em.createQuery(
                        "select count(p) from PostQueue p where p.status = 'PENDING' and p.scheduledAt < :late", Long.class)
                .setParameter("late", LocalDateTime.now().minusMinutes(30)).getSingleResult());

        Map<String, List<String>> logs = new LinkedHashMap<>();
        logs.put("backend", logErrors("backend.log"));
        logs.put("worker", logErrors("worker.log"));
        h.put("logErrors", logs);
        return h;
    }

    /** Gom lỗi giống nhau (bỏ số, id) → [{message, count}] nhiều nhất trước. */
    static List<Map<String, Object>> topErrors(List<String> messages, int limit) {
        Map<String, Integer> counts = new HashMap<>();
        Map<String, String> sample = new HashMap<>();
        for (String m : messages) {
            String msg = m == null || m.isBlank() ? "(không có thông báo lỗi)" : redact(m.strip());
            String key = msg.replaceAll("\\d+", "#");
            key = key.substring(0, Math.min(key.length(), 120));
            counts.merge(key, 1, Integer::sum);
            sample.putIfAbsent(key, msg.substring(0, Math.min(msg.length(), 240)));
        }
        return counts.entrySet().stream()
                .sorted(Map.Entry.<String, Integer>comparingByValue().reversed())
                .limit(limit)
                .map(e -> {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("message", sample.get(e.getKey()));
                    m.put("count", e.getValue());
                    return m;
                })
                .toList();
    }

    /** Che cookie, token, mật khẩu trước khi gửi ra khỏi máy khách. */
    static String redact(String s) {
        if (s == null) return null;
        return s
                .replaceAll("(?i)\\b(c_user|xs|fr|datr|sb|sessionid|ds_user_id|csrftoken)=[^;\\s\"']+", "$1=***")
                .replaceAll("\\bEAA[A-Za-z0-9]{20,}", "EAA***")
                .replaceAll("(?i)(access_token|token|password|pass|secret)([\"']?\\s*[:=]\\s*[\"']?)[^\\s\"'&,}]+", "$1$2***")
                .replaceAll("eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{5,}", "jwt***");
    }

    private boolean workerAlive() {
        try {
            HttpResponse<Void> r = http.send(HttpRequest.newBuilder(URI.create(LocalServices.WORKER_BASE + "/api/health"))
                    .timeout(Duration.ofSeconds(5)).GET().build(), HttpResponse.BodyHandlers.discarding());
            return r.statusCode() < 500;
        } catch (Exception e) {
            return false;
        }
    }

    private static List<String> logErrors(String file) {
        String dir = System.getenv("APP_DATA_DIR");
        if (dir == null) return List.of();
        Path p = Path.of(dir, "logs", file);
        try {
            if (!Files.isRegularFile(p)) return List.of();
            long size = Files.size(p);
            byte[] tail;
            try (var ch = Files.newByteChannel(p)) {
                long start = Math.max(0, size - 256 * 1024);
                ch.position(start);
                var buf = java.nio.ByteBuffer.allocate((int) (size - start));
                while (buf.hasRemaining() && ch.read(buf) > 0) { /* đọc hết đuôi file */ }
                tail = buf.array();
            }
            List<String> hits = new ArrayList<>();
            for (String line : new String(tail, StandardCharsets.UTF_8).split("\\R")) {
                if (LOG_ERROR.matcher(line).find()) hits.add(redact(line.length() > 240 ? line.substring(0, 240) : line));
            }
            return hits.subList(Math.max(0, hits.size() - MAX_LOG_LINES), hits.size());
        } catch (Exception e) {
            return List.of("(không đọc được " + file + ": " + e.getClass().getSimpleName() + ")");
        }
    }
}
