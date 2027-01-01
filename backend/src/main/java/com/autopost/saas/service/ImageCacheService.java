package com.autopost.saas.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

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
import java.time.Instant;
import java.util.HexFormat;
import java.util.stream.Stream;

/**
 * Lưu ảnh bài cào về máy chủ (uploads/viral/) ngay lúc quét — link ảnh Facebook/Threads (scontent, oe=…) hết hạn sau
 * vài ngày nên hộp bài cũ sẽ mất ảnh. Trả về đường dẫn tương đối "/uploads/viral/…" (frontend tự ghép origin backend).
 */
@Service
@Slf4j
public class ImageCacheService {

    public static final String PUBLIC_PREFIX = "/uploads/viral/";
    private static final long MAX_BYTES = 8L * 1024 * 1024;
    private final Path dir = Paths.get("uploads", "viral").toAbsolutePath().normalize();
    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(8))
            .followRedirects(HttpClient.Redirect.NORMAL)
            .build();

    /** Ảnh cần lưu: CDN có hạn dùng (Facebook, Instagram/Threads). Ảnh báo/YouTube để nguyên, link bền. */
    public static boolean needsCache(String url) {
        if (url == null || !url.startsWith("http")) return false;
        String u = url.toLowerCase();
        return u.contains("fbcdn.net") || u.contains("cdninstagram.com") || u.contains("scontent") || u.contains("oe=")
                || u.contains("tiktokcdn") || u.contains("x-expires=") || u.contains("telesco.pe");
    }

    /** Tải ảnh về (nếu chưa có) — lỗi thì trả lại link gốc. */
    public String cache(String url) {
        if (!needsCache(url)) return url;
        try {
            String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-1").digest(stripVolatile(url).getBytes(StandardCharsets.UTF_8)));
            Files.createDirectories(dir);
            try (Stream<Path> existing = Files.list(dir).filter(p -> p.getFileName().toString().startsWith(hash + "."))) {
                Path found = existing.findFirst().orElse(null);
                if (found != null) return PUBLIC_PREFIX + found.getFileName();
            }
            HttpRequest req = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(15))
                    .header("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/124 Safari/537.36")
                    .GET().build();
            HttpResponse<byte[]> res = http.send(req, HttpResponse.BodyHandlers.ofByteArray());
            byte[] body = res.body();
            String type = res.headers().firstValue("content-type").orElse("");
            if (res.statusCode() >= 400 || body.length == 0 || body.length > MAX_BYTES || !type.startsWith("image/")) return url;
            String ext = type.contains("png") ? "png" : type.contains("webp") ? "webp" : type.contains("gif") ? "gif" : "jpg";
            Path tmp = dir.resolve(hash + ".tmp");
            Files.write(tmp, body);
            Files.move(tmp, dir.resolve(hash + "." + ext), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            return PUBLIC_PREFIX + hash + "." + ext;
        } catch (Exception e) {
            log.debug("[ImageCache] Không lưu được {}: {}", url, e.getMessage());
            return url;
        }
    }

    /** Link FB đổi chữ ký mỗi lần cào → bỏ query khi băm để cùng 1 ảnh không lưu 2 lần. */
    private static String stripVolatile(String url) {
        int q = url.indexOf('?');
        return q > 0 ? url.substring(0, q) : url;
    }

    /** Đặt lại giờ sửa của ảnh đã lưu (đường dẫn /uploads/viral/…) để lượt dọn ảnh cũ bỏ qua. Trả true nếu có file. */
    public boolean touch(String publicPath) {
        if (publicPath == null || !publicPath.startsWith(PUBLIC_PREFIX)) return false;
        String name = publicPath.substring(PUBLIC_PREFIX.length());
        if (name.isEmpty() || name.contains("/") || name.contains("..")) return false;
        try {
            Path f = dir.resolve(name);
            if (!Files.isRegularFile(f)) return false;
            Files.setLastModifiedTime(f, java.nio.file.attribute.FileTime.from(Instant.now()));
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /** Ảnh bìa đã lưu có phải của clip ghép khung không. Không đọc được ảnh thì coi như không. */
    public boolean hasFrame(String publicPath) {
        if (publicPath == null || !publicPath.startsWith(PUBLIC_PREFIX)) return false;
        String name = publicPath.substring(PUBLIC_PREFIX.length());
        if (name.isEmpty() || name.contains("/") || name.contains("..")) return false;
        try {
            java.awt.image.BufferedImage im = javax.imageio.ImageIO.read(dir.resolve(name).toFile());
            return im != null && com.autopost.saas.util.ClipFrame.hasFrame(im);
        } catch (Exception e) {
            return false;
        }
    }

    /** Dọn ảnh cũ hơn N ngày (hộp bài chỉ giữ 14 ngày). */
    public int pruneOlderThanDays(int days) {
        if (!Files.isDirectory(dir)) return 0;
        Instant cutoff = Instant.now().minus(Duration.ofDays(days));
        int n = 0;
        try (Stream<Path> files = Files.list(dir)) {
            for (Path p : (Iterable<Path>) files::iterator) {
                try {
                    if (Files.getLastModifiedTime(p).toInstant().isBefore(cutoff)) {
                        Files.deleteIfExists(p);
                        n++;
                    }
                } catch (Exception ignored) {
                }
            }
        } catch (Exception e) {
            log.warn("[ImageCache] Lỗi dọn ảnh: {}", e.getMessage());
        }
        return n;
    }
}
