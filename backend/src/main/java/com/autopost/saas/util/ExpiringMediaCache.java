package com.autopost.saas.util;

import lombok.extern.slf4j.Slf4j;

import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.HexFormat;
import java.util.Locale;

/**
 * Link CDN của Instagram/Threads/Facebook/TikTok là link ký tên, hết hạn sau vài ngày (403 "URL signature expired").
 * Story xếp lịch chỉ lưu đúng link này, không còn bài gốc để cào lại → tới giờ đăng là chết. Tải file về uploads/
 * ngay lúc xếp lịch và lưu link nội bộ thay thế; tải lỗi thì giữ link cũ như trước.
 */
@Slf4j
public final class ExpiringMediaCache {

    private static final long MAX_BYTES = 300L * 1024 * 1024;
    private static final Path UPLOAD_DIR = Paths.get("uploads").toAbsolutePath().normalize();
    private static final HttpClient HTTP = HttpClient.newBuilder()
            .followRedirects(HttpClient.Redirect.NORMAL)
            .connectTimeout(Duration.ofSeconds(15))
            .build();

    private ExpiringMediaCache() {
    }

    public static boolean isExpiringCdnUrl(String url) {
        if (url == null) return false;
        String host;
        try {
            host = URI.create(url.trim()).getHost();
        } catch (Exception e) {
            return false;
        }
        if (host == null) return false;
        host = host.toLowerCase(Locale.ROOT);
        return host.endsWith("fbcdn.net") || host.endsWith("cdninstagram.com")
                || host.contains("tiktokcdn") || host.endsWith("tiktokv.com") || host.endsWith("byteimg.com")
                || host.endsWith("douyinvod.com") || host.endsWith("googlevideo.com");
    }

    /** Trả link /uploads/... (theo uploadsBaseUrl) nếu là link CDN sắp hết hạn và tải được; ngược lại trả nguyên url. */
    public static String persistIfExpiring(String url, String uploadsBaseUrl) {
        if (!isExpiringCdnUrl(url) || uploadsBaseUrl == null) return url;
        try {
            Files.createDirectories(UPLOAD_DIR);
            String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(stripQuery(url).getBytes(StandardCharsets.UTF_8))).substring(0, 20);
            HttpRequest req = HttpRequest.newBuilder(URI.create(url.trim()))
                    .timeout(Duration.ofMinutes(3))
                    .header("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36")
                    .GET().build();
            HttpResponse<InputStream> resp = HTTP.send(req, HttpResponse.BodyHandlers.ofInputStream());
            if (resp.statusCode() / 100 != 2) {
                resp.body().close();
                log.warn("⚠️ Không tải được media để lưu cho Story (HTTP {}): {}", resp.statusCode(), shorten(url));
                return url;
            }
            String ext = extensionFor(resp.headers().firstValue("Content-Type").orElse(""), url);
            Path target = UPLOAD_DIR.resolve("story_" + hash + ext);
            if (!Files.exists(target) || Files.size(target) == 0) {
                Path tmp = Files.createTempFile(UPLOAD_DIR, "story_", ".part");
                try (InputStream in = resp.body()) {
                    long copied = Files.copy(in, tmp, StandardCopyOption.REPLACE_EXISTING);
                    if (copied == 0 || copied > MAX_BYTES) {
                        Files.deleteIfExists(tmp);
                        log.warn("⚠️ Media Story rỗng hoặc quá lớn ({} bytes), giữ link gốc: {}", copied, shorten(url));
                        return url;
                    }
                }
                Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            } else {
                resp.body().close();
            }
            String base = uploadsBaseUrl.endsWith("/") ? uploadsBaseUrl : uploadsBaseUrl + "/";
            String local = base + target.getFileName();
            log.info("💾 Đã lưu media Story về máy ({} bytes): {} → {}", Files.size(target), shorten(url), local);
            return local;
        } catch (Exception e) {
            log.warn("⚠️ Lỗi lưu media Story về máy, giữ link gốc: {} ({})", shorten(url), e.getMessage());
            return url;
        }
    }

    static String extensionFor(String contentType, String url) {
        String ct = contentType == null ? "" : contentType.toLowerCase(Locale.ROOT);
        if (ct.contains("mp4") || ct.startsWith("video/")) return ".mp4";
        if (ct.contains("png")) return ".png";
        if (ct.contains("webp")) return ".webp";
        if (ct.contains("jpeg") || ct.contains("jpg")) return ".jpg";
        String path = stripQuery(url).toLowerCase(Locale.ROOT);
        for (String e : new String[]{".mp4", ".mov", ".webm", ".png", ".webp", ".jpeg", ".jpg"}) {
            if (path.endsWith(e)) return e.equals(".jpeg") ? ".jpg" : e;
        }
        return ct.startsWith("image/") ? ".jpg" : ".mp4";
    }

    private static String stripQuery(String url) {
        int q = url.indexOf('?');
        return (q >= 0 ? url.substring(0, q) : url).trim();
    }

    private static String shorten(String url) {
        return url.length() > 90 ? url.substring(0, 90) + "…" : url;
    }
}
