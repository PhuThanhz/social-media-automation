package com.autopost.saas.controller;

import com.autopost.saas.entity.FacebookSchedule;
import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.repository.*;
import com.autopost.saas.service.FacebookScheduleGateway;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.server.ResponseStatusException;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.Instant;
import java.util.*;

@RestController
@RequestMapping("/api/facebook-schedules")
@RequiredArgsConstructor
public class FacebookScheduleController {
    private final UserRepository users;
    private final SocialAccountRepository accounts;
    private final FacebookScheduleRepository receipts;
    private final FacebookScheduleGateway graph;

    /** kind: "video" hoặc "image"; để trống thì đoán theo đuôi link. */
    public record MediaRef(String url, String kind) {}

    /** key: mã của bài đang soạn. Mỗi Trang chỉ nhận một mã đúng một lần, kể cả khi gửi lại ở giờ khác. */
    public record Request(Long accountId, long publishAt, String message, String photo, List<MediaRef> media, String key) {
        public Request(Long accountId, long publishAt, String message, String photo, List<MediaRef> media) {
            this(accountId, publishAt, message, photo, media, null);
        }

        public Request(Long accountId, long publishAt, String message, String photo) {
            this(accountId, publishAt, message, photo, null, null);
        }
    }

    private static final int MAX_PHOTOS = 10;
    /** Khoá theo mã bài bắt đầu bằng "k" (mã hex không có chữ này) để phân biệt với khoá theo nội dung. */
    private static final String ITEM_LOCK = "k";

    private static String sha256(String value) throws NoSuchAlgorithmException {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
    }

    private static boolean looksLikeVideo(String url) {
        String lower = url.toLowerCase(Locale.ROOT);
        return lower.contains(".mp4") || lower.contains(".mov") || lower.contains(".webm")
                || lower.contains("/video/") || lower.contains("/v/t16/") || lower.contains("/o1/v/");
    }

    /** Gom ảnh/video hợp lệ. Có video thì chỉ giữ video đầu tiên (Meta hẹn giờ mỗi bài 1 video). */
    private static List<MediaRef> normalizeMedia(Request req, String photo) {
        List<MediaRef> all = new ArrayList<>();
        if (!photo.isEmpty()) all.add(new MediaRef(photo, "image"));
        if (req.media() != null) {
            for (MediaRef m : req.media()) {
                String url = m == null ? "" : Objects.toString(m.url(), "").strip();
                if (url.isEmpty()) continue;
                if (url.length() > 4096 || !(url.matches("(?i)https?://\\S+") || url.matches("/[^\\s]+")))
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Link media không hợp lệ");
                String kind = Objects.toString(m.kind(), "").strip().toLowerCase(Locale.ROOT);
                boolean video = kind.isEmpty() ? looksLikeVideo(url) : kind.equals("video");
                all.add(new MediaRef(url, video ? "video" : "image"));
            }
        }
        Optional<MediaRef> video = all.stream().filter(m -> "video".equals(m.kind())).findFirst();
        if (video.isPresent()) return List.of(video.get());
        if (all.size() > MAX_PHOTOS) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Tối đa " + MAX_PHOTOS + " ảnh mỗi bài");
        return all;
    }

    private static String metaError(HttpClientErrorException e) {
        String msg = e.getStatusText();
        try {
            var node = new com.fasterxml.jackson.databind.ObjectMapper().readTree(e.getResponseBodyAsString());
            String fromMeta = node.path("error").path("error_user_msg").asText("");
            if (fromMeta.isBlank()) fromMeta = node.path("error").path("message").asText("");
            if (!fromMeta.isBlank()) msg = fromMeta;
        } catch (Exception ignored) {}
        msg = Objects.toString(msg, "");
        return msg.length() > 480 ? msg.substring(0, 480) : msg;
    }

    /** Trả lý do lỗi về giao diện (mặc định Spring Boot giấu message của ResponseStatusException). */
    @ExceptionHandler(ResponseStatusException.class)
    public org.springframework.http.ResponseEntity<Map<String, Object>> rejected(ResponseStatusException e) {
        Map<String, Object> body = new HashMap<>();
        body.put("message", e.getReason() == null ? "" : e.getReason());
        return org.springframework.http.ResponseEntity.status(e.getStatusCode()).body(body);
    }

    private Long owner(Principal principal) {
        if (principal == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        return users.findByEmail(principal.getName()).orElseThrow(
                () -> new ResponseStatusException(HttpStatus.FORBIDDEN)).getId();
    }

    private SocialAccount page(Long accountId, Long ownerId) {
        return accounts.findByIdAndUserId(accountId, ownerId)
                .filter(a -> "FACEBOOK_PAGE".equals(a.getPlatform()) && "PAGE_TOKEN".equals(a.getAccountType()))
                .filter(a -> a.getPlatformAccountId() != null && a.getPlatformAccountId().matches("[0-9]+"))
                .filter(a -> a.getAccessToken() != null && !a.getAccessToken().isBlank()
                        && !"EXPIRED".equals(a.getTokenStatus()))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.FORBIDDEN));
    }

    @GetMapping
    public List<FacebookSchedule> history(Principal principal) {
        Long user = owner(principal);
        // Bài còn chờ và bài 3 ngày gần đây phải trả đủ (tránh trùng giờ, đếm theo ngày cho nhiều Trang); cũ hơn thì lấy 500 lịch gần nhất
        Map<Long, FacebookSchedule> rows = new LinkedHashMap<>();
        receipts.findByOwnerIdAndPublishAtGreaterThan(user, Instant.now().getEpochSecond() - 3 * 86400).forEach(r -> rows.put(r.getId(), r));
        receipts.findTop500ByOwnerIdOrderByIdDesc(user).forEach(r -> rows.putIfAbsent(r.getId(), r));
        return new ArrayList<>(rows.values());
    }

    @PostMapping
    public FacebookSchedule schedule(@RequestBody Request req, Principal principal) throws NoSuchAlgorithmException {
        Long user = owner(principal);
        long delay = req.publishAt() - Instant.now().getEpochSecond();
        String text = Objects.toString(req.message(), "").strip();
        String photo = Objects.toString(req.photo(), "").strip();
        if (req.accountId() == null || delay < 600 || delay > 75L * 86400
                || text.length() > 63206 || photo.length() > 4096 || (!photo.isEmpty() && !photo.matches("https://[^\\s]+")))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        List<MediaRef> media = normalizeMedia(req, photo);
        if (text.isEmpty() && media.isEmpty()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        SocialAccount account = page(req.accountId(), user);
        if (Boolean.TRUE.equals(account.getPaused())) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        FacebookSchedule row = new FacebookSchedule();
        row.setOwnerId(user);
        row.setAccountId(account.getId());
        row.setPageId(account.getPlatformAccountId());
        row.setPageName(account.getPageName());
        row.setPublishAt(req.publishAt());
        String preview = text.isEmpty() ? ("video".equals(media.get(0).kind()) ? "[Video]" : "[" + media.size() + " ảnh]") : text;
        row.setPreview(preview.substring(0, preview.offsetByCodePoints(0, Math.min(100, preview.codePointCount(0, preview.length())))));
        row.setState("UNKNOWN");
        row.setMediaCount(media.size());
        row.setMessage(text);
        row.setMediaUrls(String.join("\n", media.stream().map(MediaRef::url).toList()));
        row.setCreatedAt(Instant.now().getEpochSecond());
        if (!media.isEmpty() && "video".equals(media.get(0).kind())) row.setKind("VIDEO");
        StringBuilder mediaKey = new StringBuilder();
        for (MediaRef m : media) mediaKey.append(m.url().length()).append(':').append(m.url()).append('|');
        String key = user + "|" + row.getPageId() + "|" + req.publishAt() + "|" + mediaKey + text;
        String itemKey = Objects.toString(req.key(), "").strip();
        if (itemKey.length() > 100) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        String fingerprint = itemKey.isEmpty() ? sha256(key) : ITEM_LOCK + sha256(user + "|" + row.getPageId() + "|" + itemKey).substring(1);
        if (!itemKey.isEmpty() && receipts.existsByFingerprint(fingerprint))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Trang này đã nhận bài này rồi");
        // Tải media TRƯỚC khi giữ chỗ: link hỏng là lỗi chắc chắn, không được để lại biên nhận "Cần kiểm tra".
        List<FacebookScheduleGateway.MediaFile> files = new ArrayList<>();
        for (MediaRef m : media) {
            try {
                files.add(graph.download(m.url(), "video".equals(m.kind())));
            } catch (IllegalArgumentException bad) {
                throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, bad.getMessage());
            }
        }
        row.setFingerprint(fingerprint);
        // Commit the unique reservation before POST. A lost response must never trigger a second post.
        try {
            row = receipts.saveAndFlush(row);
        } catch (DataIntegrityViolationException duplicate) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Lịch này đã gửi trước đó");
        }
        try {
            row.setRemoteId(graph.schedule(row.getPageId(), account.getAccessToken(), text, files, req.publishAt()));
        } catch (HttpClientErrorException rejected) {
            row.setState("REJECTED");
            row.setDetail(metaError(rejected));
            row.setFingerprint(null);
            return receipts.save(row);
        } catch (RuntimeException uncertain) {
            return row;
        }
        row = receipts.saveAndFlush(row);
        return verify(row, account);
    }

    @PostMapping("/{id}/check")
    public FacebookSchedule check(@PathVariable Long id, Principal principal) {
        Long user = owner(principal);
        FacebookSchedule row = receipts.findByIdAndOwnerId(id, user)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        if (row.getRemoteId() == null) return row;
        SocialAccount account;
        try {
            account = page(row.getAccountId(), user);
        } catch (ResponseStatusException e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Token của page đã hết hạn hoặc bị gỡ, dán token mới rồi kiểm tra lại");
        }
        if (!row.getPageId().equals(account.getPlatformAccountId())) throw new ResponseStatusException(HttpStatus.CONFLICT);
        try {
            row.setState(graph.check(row.getRemoteId(), account.getAccessToken(), row.getPublishAt(), "VIDEO".equals(row.getKind())));
        } catch (HttpClientErrorException e) {
            // Không hỏi được Meta thì giữ nguyên trạng thái cũ và nói rõ lý do
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Meta trả lời: " + metaError(e));
        } catch (RuntimeException e) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Không kết nối được tới Meta");
        }
        return receipts.save(row);
    }

    private FacebookSchedule mine(Long id, Principal principal) {
        return receipts.findByIdAndOwnerId(id, owner(principal))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Không tìm thấy lịch này, tải lại danh sách"));
    }

    private SocialAccount tokenOf(FacebookSchedule row) {
        try {
            SocialAccount account = page(row.getAccountId(), row.getOwnerId());
            if (row.getPageId().equals(account.getPlatformAccountId())) return account;
        } catch (ResponseStatusException ignored) { }
        throw new ResponseStatusException(HttpStatus.CONFLICT, "Token của Trang đã hết hạn hoặc bị gỡ, kết nối lại Graph API rồi thử lại");
    }

    private interface Call<T> { T run(); }

    private static <T> T ask(Call<T> call) {
        try {
            return call.run();
        } catch (HttpClientErrorException e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Facebook trả lời: " + metaError(e));
        } catch (RuntimeException e) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Không kết nối được tới Facebook");
        }
    }

    /** Lịch còn sửa/xoá được trên Facebook: đã có mã bài và chưa tới giờ. Hỏi lại Facebook để không đụng vào bài đã lên. */
    private SocialAccount stillWaiting(FacebookSchedule row) {
        if (row.getRemoteId() == null || "PUBLISHED".equals(row.getState()) || "REJECTED".equals(row.getState()))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Chỉ sửa được bài còn chờ đăng");
        if (row.getPublishAt() - Instant.now().getEpochSecond() < 60)
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Bài đã tới giờ đăng, không thay đổi được nữa");
        SocialAccount account = tokenOf(row);
        String now = ask(() -> graph.check(row.getRemoteId(), account.getAccessToken(), row.getPublishAt(), "VIDEO".equals(row.getKind())));
        if ("PUBLISHED".equals(now)) {
            row.setState(now);
            receipts.save(row);
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Bài này đã lên Facebook rồi");
        }
        return account;
    }

    /** Nội dung đầy đủ để xem và sửa. Không hỏi được Facebook thì trả bản đã lưu, kèm lý do. */
    @GetMapping("/{id}/detail")
    public Map<String, Object> detail(@PathVariable Long id, Principal principal) {
        FacebookSchedule row = mine(id, principal);
        Map<String, Object> out = new HashMap<>();
        out.put("message", row.getMessage());
        out.put("media", row.getMediaUrls() == null || row.getMediaUrls().isBlank() ? List.of() : List.of(row.getMediaUrls().split("\n")));
        if (row.getRemoteId() == null) return out;
        try {
            SocialAccount account = tokenOf(row);
            FacebookScheduleGateway.Content c = ask(() -> graph.read(row.getRemoteId(), account.getAccessToken(), "VIDEO".equals(row.getKind())));
            out.put("message", c.message());
            if (c.video() != null) out.put("media", List.of(c.video()));
            else if (!c.images().isEmpty()) out.put("media", c.images());
            out.put("permalink", c.permalink());
        } catch (ResponseStatusException e) {
            out.put("warning", e.getReason());
        }
        return out;
    }

    public record Edit(String message, Long publishAt) {}

    /** Sửa nội dung và/hoặc giờ của bài còn chờ. Chỉ lưu giờ mới khi Facebook xác nhận đúng giờ đó. */
    @PatchMapping("/{id}")
    public FacebookSchedule edit(@PathVariable Long id, @RequestBody Edit req, Principal principal) {
        FacebookSchedule row = mine(id, principal);
        String text = req.message() == null ? null : req.message().strip();
        Long at = req.publishAt() == null || req.publishAt() == row.getPublishAt() ? null : req.publishAt();
        if (text == null && at == null) return row;
        if (text != null && (text.length() > 63206 || (text.isEmpty() && Objects.requireNonNullElse(row.getMediaCount(), 0) == 0)))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Nội dung trống hoặc quá dài");
        if (at != null) {
            long delay = at - Instant.now().getEpochSecond();
            if (delay < 600 || delay > 75L * 86400)
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Giờ đăng phải cách hiện tại từ 10 phút đến 75 ngày");
        }
        SocialAccount account = stillWaiting(row);
        boolean video = "VIDEO".equals(row.getKind());
        ask(() -> { graph.update(row.getRemoteId(), account.getAccessToken(), video, text, at); return null; });
        if (text != null) {
            row.setMessage(text);
            String preview = text.isEmpty() ? (video ? "[Video]" : "[" + row.getMediaCount() + " ảnh]") : text;
            row.setPreview(preview.substring(0, preview.offsetByCodePoints(0, Math.min(100, preview.codePointCount(0, preview.length())))));
        }
        // Khoá theo nội dung và giờ không còn đúng sau khi sửa; khoá theo mã bài thì vẫn phải giữ
        if (row.getFingerprint() != null && !row.getFingerprint().startsWith(ITEM_LOCK)) row.setFingerprint(null);
        receipts.save(row);
        if (at == null) return row;
        String state;
        try {
            state = graph.check(row.getRemoteId(), account.getAccessToken(), at, video);
        } catch (RuntimeException unavailable) {
            row.setPublishAt(at);
            row.setState("UNKNOWN");
            return receipts.save(row);
        }
        if (!"CONFIRMED".equals(state))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Facebook chưa nhận giờ mới, lịch vẫn giữ giờ cũ");
        row.setPublishAt(at);
        row.setState(state);
        return receipts.save(row);
    }

    @PostMapping("/{id}/publish-now")
    public FacebookSchedule publishNow(@PathVariable Long id, Principal principal) {
        FacebookSchedule row = mine(id, principal);
        SocialAccount account = stillWaiting(row);
        boolean video = "VIDEO".equals(row.getKind());
        ask(() -> { graph.publishNow(row.getRemoteId(), account.getAccessToken(), video); return null; });
        String state = ask(() -> graph.check(row.getRemoteId(), account.getAccessToken(), row.getPublishAt(), video));
        if (!"PUBLISHED".equals(state))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Facebook chưa đăng ngay bài này, lịch vẫn giữ giờ cũ");
        row.setPublishAt(Instant.now().getEpochSecond());
        row.setState(state);
        return receipts.save(row);
    }

    /**
     * Bài còn chờ: xoá trên Facebook trước rồi mới xoá ở đây. Bài đã qua giờ, bị từ chối hoặc không có mã:
     * chỉ bỏ khỏi danh sách, không bao giờ xoá bài đã lên Facebook. onlyList = người dùng chọn chỉ bỏ khỏi danh sách.
     */
    @DeleteMapping("/{id}")
    public Map<String, Object> delete(@PathVariable Long id, @RequestParam(defaultValue = "false") boolean onlyList, Principal principal) {
        FacebookSchedule row = mine(id, principal);
        boolean waiting = row.getRemoteId() != null && row.getPublishAt() > Instant.now().getEpochSecond()
                && !"PUBLISHED".equals(row.getState()) && !"REJECTED".equals(row.getState());
        boolean remote = waiting && !onlyList;
        if (remote) {
            SocialAccount account = stillWaiting(row);
            ask(() -> { graph.delete(row.getRemoteId(), account.getAccessToken()); return null; });
        }
        receipts.delete(row);
        return Map.of("remote", remote);
    }

    private FacebookSchedule verify(FacebookSchedule row, SocialAccount account) {
        try {
            row.setState(graph.check(row.getRemoteId(), account.getAccessToken(), row.getPublishAt(), "VIDEO".equals(row.getKind())));
        } catch (RuntimeException unavailable) {
            row.setState("UNKNOWN");
        }
        return receipts.save(row);
    }
}
