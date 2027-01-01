package com.autopost.saas.service;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.FileTime;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Stream;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.FileSystemResource;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.http.*;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.RestTemplate;

@Service
public class FacebookScheduleGateway {
    private static final String BASE = "https://graph.facebook.com/v24.0/";
    private static final String VIDEO_BASE = "https://graph-video.facebook.com/v24.0/";
    private static final long MAX_PHOTO_BYTES = 10L * 1024 * 1024;
    private static final long MAX_VIDEO_BYTES = 1024L * 1024 * 1024;
    private static final Duration KEEP_MEDIA = Duration.ofHours(2);
    private static final String BROWSER_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

    /** Ảnh/video đã nằm trên đĩa của máy chủ (không giữ trong bộ nhớ: video có thể tới 1 GB), sẵn sàng upload nhị phân lên Meta. */
    public record MediaFile(Path path, String fileName, boolean video) {}

    private final RestTemplate http;
    private final RestTemplate slow;
    private final Path mediaDir = Path.of(System.getProperty("java.io.tmpdir"), "phusocial-graph-media");
    private final Map<String, Object> locks = new ConcurrentHashMap<>();

    @Value("${server.port:8081}")
    private int serverPort;

    public FacebookScheduleGateway() {
        var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10))
                .followRedirects(HttpClient.Redirect.NORMAL).build();
        var factory = new JdkClientHttpRequestFactory(client);
        factory.setReadTimeout(Duration.ofSeconds(65));
        http = new RestTemplate(factory);
        var slowFactory = new JdkClientHttpRequestFactory(client);
        slowFactory.setReadTimeout(Duration.ofMinutes(5));
        slow = new RestTemplate(slowFactory);
    }

    private HttpHeaders headers(String token) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(token);
        headers.setContentType(MediaType.APPLICATION_FORM_URLENCODED);
        return headers;
    }

    private static String requireId(JsonNode result) {
        String id = result == null ? "" : result.path("id").asText("");
        if (!id.matches("[0-9]+(_[0-9]+)?")) throw new IllegalStateException("Missing Facebook ID");
        return id;
    }

    private String submit(String path, String token, LinkedMultiValueMap<String,String> fields) {
        fields.set("published", "false");
        return requireId(http.postForObject(BASE + path, new HttpEntity<>(fields, headers(token)), JsonNode.class));
    }

    private String upload(RestTemplate client, String url, String token, MediaFile file, LinkedMultiValueMap<String,Object> fields) {
        fields.set("source", new FileSystemResource(file.path()) {
            @Override
            public String getFilename() {
                return file.fileName();
            }
        });
        fields.set("published", "false");
        HttpHeaders h = new HttpHeaders();
        h.setBearerAuth(token);
        h.setContentType(MediaType.MULTIPART_FORM_DATA);
        return requireId(client.postForObject(url, new HttpEntity<>(fields, h), JsonNode.class));
    }

    /**
     * Lấy 1 ảnh/video ra đĩa. Nhận link http(s), link nội bộ dạng /uploads/... hoặc đường dẫn file trên máy.
     * Link CDN của Facebook/Instagram phải tải về rồi upload nhị phân vì Meta từ chối tự kéo link đó.
     * Cùng một link gửi cho nhiều Trang thì chỉ tải một lần.
     */
    public MediaFile download(String rawUrl, boolean video) {
        String url = rawUrl == null ? "" : rawUrl.strip();
        long limit = video ? MAX_VIDEO_BYTES : MAX_PHOTO_BYTES;
        Path file;
        try {
            file = localFile(url);
            if (file == null) {
                if (url.startsWith("/")) url = "http://localhost:" + serverPort + url;
                if (!url.matches("(?i)https?://\\S+")) throw new IllegalArgumentException("Link media không hợp lệ");
                file = fetch(url, limit, video);
            }
            long size = Files.size(file);
            if (size == 0) throw new IllegalArgumentException("File " + (video ? "video" : "ảnh") + " rỗng");
            if (size > limit) throw tooBig(video);
        } catch (IllegalArgumentException bad) {
            throw bad;
        } catch (Exception e) {
            throw new IllegalArgumentException("Không tải được " + (video ? "video" : "ảnh") + ": " + e.getMessage());
        }
        return new MediaFile(file, video ? "video.mp4" : "photo.jpg", video);
    }

    private static IllegalArgumentException tooBig(boolean video) {
        return new IllegalArgumentException((video ? "Video" : "Ảnh") + " quá lớn để gửi lên Meta");
    }

    /** File đã có sẵn trên máy thì gửi thẳng, không sao chép. */
    private static Path localFile(String url) {
        if (!url.startsWith("/")) return null;
        Path direct = Path.of(url);
        if (Files.isRegularFile(direct)) return direct;
        if (!url.startsWith("/uploads/") || url.contains("?") || url.contains("%")) return null;
        Path root = Path.of("uploads").toAbsolutePath().normalize();
        Path inUploads = root.resolve(url.substring("/uploads/".length())).normalize();
        return inUploads.startsWith(root) && Files.isRegularFile(inUploads) ? inUploads : null;
    }

    private Path fetch(String url, long limit, boolean video) throws Exception {
        String name = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(url.getBytes(StandardCharsets.UTF_8)));
        Path target = mediaDir.resolve(name);
        synchronized (locks.computeIfAbsent(name, k -> new Object())) {
            if (Files.isRegularFile(target)) {
                Files.setLastModifiedTime(target, FileTime.from(Instant.now())); // còn dùng thì chưa dọn
                return target;
            }
            Files.createDirectories(mediaDir);
            Path part = Files.createTempFile(mediaDir, name, ".part");
            try {
                slow.execute(URI.create(url), HttpMethod.GET, req -> {
                    req.getHeaders().set(HttpHeaders.USER_AGENT, BROWSER_UA);
                    req.getHeaders().set(HttpHeaders.ACCEPT, "*/*");
                }, res -> {
                    try (InputStream in = res.getBody(); OutputStream out = Files.newOutputStream(part)) {
                        byte[] chunk = new byte[64 * 1024];
                        long total = 0;
                        for (int n; (n = in.read(chunk)) > 0; ) {
                            if ((total += n) > limit) throw tooBig(video);
                            out.write(chunk, 0, n);
                        }
                    }
                    return null;
                });
                if (Files.size(part) == 0) throw new IllegalArgumentException("File " + (video ? "video" : "ảnh") + " rỗng");
                Files.move(part, target, StandardCopyOption.REPLACE_EXISTING);
                return target;
            } finally {
                Files.deleteIfExists(part);
            }
        }
    }

    /** Dọn file tải tạm không ai dùng quá 2 giờ, kể cả file sót lại từ lần chạy trước. */
    @Scheduled(fixedDelay = 1_800_000, initialDelay = 300_000)
    public void cleanMedia() {
        if (!Files.isDirectory(mediaDir)) return;
        Instant old = Instant.now().minus(KEEP_MEDIA);
        try (Stream<Path> files = Files.list(mediaDir)) {
            for (Path f : files.toList()) {
                try {
                    if (Files.getLastModifiedTime(f).toInstant().isBefore(old)) {
                        Files.deleteIfExists(f);
                        locks.remove(f.getFileName().toString());
                    }
                } catch (Exception ignored) { } // file đang được gửi thì để lượt sau
            }
        } catch (Exception ignored) { }
    }

    /**
     * Gửi 1 lịch lên Meta. Có video → tạo bài video hẹn giờ (chỉ 1 video).
     * Không có video → upload ảnh ở chế độ tạm (temporary) rồi gắn vào bài feed hẹn giờ.
     * Trả về ID của bài (feed) hoặc của video trên Meta.
     */
    public String schedule(String page, String token, String message, List<MediaFile> media, long at) {
        MediaFile video = media.stream().filter(MediaFile::video).findFirst().orElse(null);
        if (video != null) {
            var fields = new LinkedMultiValueMap<String,Object>();
            fields.set("description", message);
            fields.set("scheduled_publish_time", Long.toString(at));
            return upload(slow, VIDEO_BASE + page + "/videos", token, video, fields);
        }
        List<String> photoIds = new ArrayList<>();
        for (MediaFile photo : media) {
            var fields = new LinkedMultiValueMap<String,Object>();
            fields.set("temporary", "true");
            photoIds.add(upload(http, BASE + page + "/photos", token, photo, fields));
        }
        var fields = new LinkedMultiValueMap<String,String>();
        fields.set("message", message);
        fields.set("scheduled_publish_time", Long.toString(at));
        for (int i = 0; i < photoIds.size(); i++) {
            fields.set("attached_media[" + i + "]", "{\"media_fbid\":\"" + photoIds.get(i) + "\"}");
        }
        return submit(page + "/feed", token, fields);
    }

    /** Sửa bài còn chờ: chỉ gửi những gì thay đổi. Người gọi phải hỏi lại Facebook ({@link #check}) để chắc đã nhận giờ mới. */
    public void update(String id, String token, boolean video, String message, Long at) {
        var fields = new LinkedMultiValueMap<String,String>();
        if (message != null) fields.set(video ? "description" : "message", message);
        if (at != null) fields.set("scheduled_publish_time", Long.toString(at));
        http.postForObject(BASE + id, new HttpEntity<>(fields, headers(token)), JsonNode.class);
    }

    public void publishNow(String id, String token, boolean video) {
        var fields = new LinkedMultiValueMap<String,String>();
        fields.set(video ? "published" : "is_published", "true");
        http.postForObject(BASE + id, new HttpEntity<>(fields, headers(token)), JsonNode.class);
    }

    public void delete(String id, String token) {
        JsonNode r = http.exchange(BASE + id, HttpMethod.DELETE, new HttpEntity<>(headers(token)), JsonNode.class).getBody();
        if (r != null && r.path("success").isBoolean() && !r.path("success").asBoolean())
            throw new IllegalStateException("Facebook không xoá bài");
    }

    /** Nội dung bài đang nằm trên Facebook. */
    public record Content(String message, List<String> images, String video, String permalink) {}

    public Content read(String id, String token, boolean video) {
        String fields = video ? "description,permalink_url,source,picture"
                : "message,permalink_url,full_picture,attachments{media,subattachments.limit(20){media}}";
        JsonNode p = http.exchange(BASE + id + "?fields={fields}", HttpMethod.GET, new HttpEntity<>(headers(token)), JsonNode.class, fields).getBody();
        if (p == null) throw new IllegalStateException("Facebook không trả nội dung");
        String link = p.path("permalink_url").asText("");
        if (link.startsWith("/")) link = "https://www.facebook.com" + link;
        List<String> images = new ArrayList<>();
        if (video) {
            String source = p.path("source").asText("");
            if (source.isBlank() && !p.path("picture").asText("").isBlank()) images.add(p.path("picture").asText());
            return new Content(p.path("description").asText(""), images, source.isBlank() ? null : source, link.isBlank() ? null : link);
        }
        for (JsonNode a : p.path("attachments").path("data")) {
            JsonNode subs = a.path("subattachments").path("data");
            if (subs.isEmpty()) addImage(images, a);
            else subs.forEach(s -> addImage(images, s));
        }
        if (images.isEmpty() && !p.path("full_picture").asText("").isBlank()) images.add(p.path("full_picture").asText());
        return new Content(p.path("message").asText(""), images, null, link.isBlank() ? null : link);
    }

    private static void addImage(List<String> out, JsonNode attachment) {
        String src = attachment.path("media").path("image").path("src").asText("");
        if (!src.isBlank() && !out.contains(src)) out.add(src);
    }

    public String check(String id, String token, long at, boolean video) {
        if (video) {
            JsonNode v = http.exchange(BASE + id + "?fields=published,scheduled_publish_time",
                    HttpMethod.GET, new HttpEntity<>(headers(token)), JsonNode.class).getBody();
            if (v == null || !v.path("published").isBoolean()) return "UNKNOWN";
            if (v.get("published").asBoolean()) return "PUBLISHED";
            return epoch(v.path("scheduled_publish_time")) == at && at > java.time.Instant.now().getEpochSecond()
                    ? "CONFIRMED" : "UNKNOWN";
        }
        JsonNode post = http.exchange(BASE + id + "?fields=is_published,scheduled_publish_time",
                HttpMethod.GET, new HttpEntity<>(headers(token)), JsonNode.class).getBody();
        if (post == null || !post.path("is_published").isBoolean()) return "UNKNOWN";
        if (post.get("is_published").asBoolean()) return "PUBLISHED";
        return post.path("scheduled_publish_time").asLong() == at && at > java.time.Instant.now().getEpochSecond()
                ? "CONFIRMED" : "UNKNOWN";
    }

    /** Meta trả scheduled_publish_time dạng số giây hoặc chuỗi ISO tùy loại đối tượng. */
    private static long epoch(JsonNode node) {
        if (node == null || node.isMissingNode() || node.isNull()) return -1;
        if (node.isNumber()) return node.asLong();
        String s = node.asText("");
        if (s.matches("[0-9]+")) return Long.parseLong(s);
        try {
            return OffsetDateTime.parse(s.replaceFirst("([+-][0-9]{2})([0-9]{2})$", "$1:$2")).toEpochSecond();
        } catch (Exception e) {
            return -1;
        }
    }
}
