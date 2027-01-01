package com.autopost.saas.controller;

import com.autopost.saas.util.LocalServices;
import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.entity.User;
import com.autopost.saas.dto.FacebookPageAccessDto;
import com.autopost.saas.dto.FacebookPageScanRequestDto;
import com.autopost.saas.dto.FacebookPageScanResponseDto;
import com.autopost.saas.repository.UserRepository;
import com.autopost.saas.service.FacebookPageAuditService;
import com.autopost.saas.service.SocialAccountService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.client.RestTemplate;
import com.autopost.saas.util.PooledRestTemplateFactory;

import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;


@RestController
@RequestMapping("/api/connections")
@RequiredArgsConstructor
@CrossOrigin(originPatterns = "*")
@Slf4j
public class SocialAccountController {

    static final int MAX_AUTO_IMPORT_PAGES = 30;

    private final SocialAccountService socialAccountService;
    private final FacebookPageAuditService facebookPageAuditService;
    private final com.autopost.saas.service.GroupHealthService groupHealthService;
    private final com.autopost.saas.service.PlaywrightHealthCheckService playwrightHealthCheckService;
    private final UserRepository userRepository;
    private final com.autopost.saas.service.GraphPageImportService graphPageImportService;
    private final com.autopost.saas.service.PageAccessProofService pageAccessProofService;
    private final RestTemplate workerRestTemplate = PooledRestTemplateFactory.create(10000, 30000);
    /** Kết quả đã lưu của từng phiên đăng nhập Facebook — các lượt poll sau SUCCESS không lưu lại DB lần nữa. */
    private final Map<String, Map<String, Object>> fbLoginResults = new java.util.concurrent.ConcurrentHashMap<>();

    private User resolveUser(Authentication authentication) {
        if (authentication != null && authentication.getName() != null) {
            return userRepository.findByEmail(authentication.getName())
                    .orElseGet(() -> userRepository.findFirstByOrderByIdAsc().orElseThrow());
        }
        return userRepository.findByEmail("admin@gmail.com")
                .orElseGet(() -> userRepository.findFirstByOrderByIdAsc().orElseThrow());
    }

    @GetMapping
    public ResponseEntity<List<SocialAccount>> getConnections(Authentication authentication) {
        User user = resolveUser(authentication);
        return ResponseEntity.ok(socialAccountService.getAccountsByUserId(user.getId()));
    }

    /**
     * Bằng chứng quyền của từng kết nối Trang (cookie): SCAN = worker quét thấy Via quản lý Trang,
     * POSTED = đã đăng thành công qua kết nối này, UNVERIFIED = chỉ tự khai báo, NO_ACCESS = đã gỡ quyền.
     */
    @GetMapping("/page-access-proof")
    public ResponseEntity<Map<Long, String>> pageAccessProof(Authentication authentication) {
        User user = resolveUser(authentication);
        Map<Long, String> out = new java.util.HashMap<>();
        pageAccessProofService.proofs(user.getId(), socialAccountService.getAccountsByUserId(user.getId()))
                .forEach((id, proof) -> out.put(id, proof.name()));
        return ResponseEntity.ok(out);
    }

    @PostMapping
    public ResponseEntity<SocialAccount> addConnection(@RequestBody SocialAccount request, Authentication authentication) {
        User user = resolveUser(authentication);
        request.setUser(user);
        return ResponseEntity.ok(socialAccountService.saveAccount(request));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<?> deleteConnection(@PathVariable Long id) {
        try {
            socialAccountService.deleteAccount(id);
            return ResponseEntity.ok().build();
        } catch (Exception e) {
            log.error("Lỗi khi xóa kết nối/group ID {}: {}", id, e.getMessage(), e);
            return ResponseEntity.status(org.springframework.http.HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("message", "Không thể xóa: " + e.getMessage()));
        }
    }

    public static String extractCUser(String cookieStr) {
        if (cookieStr == null || cookieStr.isBlank()) return null;
        java.util.regex.Matcher matcher = java.util.regex.Pattern.compile("(?:^|;\\s*)c_user=([^;\\s]+)", java.util.regex.Pattern.CASE_INSENSITIVE).matcher(cookieStr);
        if (matcher.find()) {
            String val = matcher.group(1).trim();
            if (val.startsWith("\"") && val.endsWith("\"") && val.length() > 1) {
                val = val.substring(1, val.length() - 1);
            }
            return val;
        }
        return null;
    }

    public static String sanitizeCookie(String raw) {
        if (raw == null || raw.isBlank()) return null;
        StringBuilder sb = new StringBuilder();
        for (String part : raw.split(";")) {
            String trimmed = part.trim();
            int eq = trimmed.indexOf('=');
            if (eq > 0) {
                String name = trimmed.substring(0, eq).trim();
                String val = trimmed.substring(eq + 1).trim();
                if (name.matches("^[a-zA-Z0-9_\\-\\.]+$")
                        && !name.equalsIgnoreCase("class")
                        && !name.equalsIgnoreCase("style")
                        && !name.startsWith("data-")
                        && !val.contains("<")
                        && !val.contains(">")
                        && val.length() < 4096) {
                    if (sb.length() > 0) sb.append("; ");
                    sb.append(name).append("=").append(val);
                }
            }
        }
        return sb.length() > 0 ? sb.toString() : raw.trim();
    }

    @PostMapping("/sync-via-cookie")
    public ResponseEntity<Map<String, Object>> syncViaCookie(@RequestBody Map<String, String> request, Authentication authentication) {
        User user = resolveUser(authentication);
        String cookie = request.get("cookie");
        String viaUid = request.get("uid");
        if (cookie == null || cookie.isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "Cookie không được để trống!"));
        }
        String cUser = viaUid != null && !viaUid.isBlank() ? viaUid.trim() : extractCUser(cookie);
        if (cUser == null || cUser.isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "Không tìm thấy c_user (UID) trong Cookie!"));
        }

        List<String> updatedNames = socialAccountService.applyCookieToSameCUser(user.getId(), cUser, cookie);

        return ResponseEntity.ok(Map.of(
                "success", true,
                "count", updatedNames.size(),
                "cUser", cUser,
                "updatedNames", updatedNames
        ));
    }

    /**
     * Mở cửa sổ Chrome thật (headed) trên máy chạy worker để người dùng TỰ đăng nhập Facebook.
     * Body: {accountId?} — có accountId thì là đăng nhập lại đúng nick (c_user) của kết nối đó.
     */
    @PostMapping("/fb-login/start")
    public ResponseEntity<Map<String, Object>> startFacebookLogin(@RequestBody(required = false) Map<String, Object> body, Authentication authentication) {
        User user = resolveUser(authentication);
        Object rawId = body != null ? body.get("accountId") : null;
        String cUser = "";
        if (rawId != null && !String.valueOf(rawId).isBlank()) {
            Long accountId = Long.valueOf(String.valueOf(rawId));
            SocialAccount acc = socialAccountService.getAccountsByUserId(user.getId()).stream()
                    .filter(a -> accountId.equals(a.getId())).findFirst().orElse(null);
            if (acc == null) {
                return ResponseEntity.status(404).body(Map.of("success", false, "message", "Không tìm thấy kết nối này"));
            }
            String fromCookie = extractCUser(acc.getAccessToken());
            cUser = fromCookie != null ? fromCookie : String.valueOf(acc.getPlatformAccountId());
        }
        try {
            Map<?, ?> resp = workerRestTemplate.postForObject(LocalServices.WORKER_BASE + "/api/fb-login/start", Map.of("cUser", cUser), Map.class);
            return ResponseEntity.ok(Map.of("success", true, "sessionId", String.valueOf(resp != null ? resp.get("sessionId") : "")));
        } catch (org.springframework.web.client.HttpClientErrorException e) {
            return ResponseEntity.status(e.getStatusCode()).body(Map.of("success", false, "message", "Đang có 1 cửa sổ đăng nhập Facebook mở sẵn — hoàn tất hoặc đóng nó trước."));
        } catch (Exception e) {
            return ResponseEntity.status(502).body(Map.of("success", false, "message", "Không gọi được Playwright Worker: " + e.getMessage()));
        }
    }

    /** Theo dõi phiên đăng nhập; khi thành công thì cập nhật cookie cho mọi kết nối cùng c_user, chưa có Via thì tạo mới. */
    @GetMapping("/fb-login/{sessionId}")
    public ResponseEntity<Map<String, Object>> facebookLoginStatus(@PathVariable String sessionId, Authentication authentication) {
        Map<String, Object> done = fbLoginResults.get(sessionId);
        if (done != null) return ResponseEntity.ok(done);
        Map<?, ?> resp;
        try {
            resp = workerRestTemplate.getForObject(LocalServices.WORKER_BASE + "/api/fb-login/" + sessionId, Map.class);
        } catch (Exception e) {
            return ResponseEntity.status(502).body(Map.of("success", false, "message", "Không lấy được trạng thái đăng nhập: " + e.getMessage()));
        }
        if (resp == null) {
            return ResponseEntity.status(502).body(Map.of("success", false, "message", "Worker không trả dữ liệu"));
        }
        Map<String, Object> result = new java.util.LinkedHashMap<>();
        result.put("success", true);
        result.put("status", resp.get("status"));
        result.put("message", resp.get("message"));
        if (!"SUCCESS".equals(resp.get("status")) || !(resp.get("cookieString") instanceof String cookie)) {
            return ResponseEntity.ok(result);
        }
        synchronized (fbLoginResults) {
            done = fbLoginResults.get(sessionId);
            if (done != null) return ResponseEntity.ok(done);
            User user = resolveUser(authentication);
            String cUser = extractCUser(cookie);
            String name = resp.get("name") instanceof String n && !n.isBlank() ? n.trim() : null;
            List<String> updatedNames = socialAccountService.applyCookieToSameCUser(user.getId(), cUser, cookie);
            SocialAccount via = socialAccountService.getAccountsByUserId(user.getId()).stream()
                    .filter(a -> "FACEBOOK_PROFILE".equals(a.getPlatform()) && cUser.equals(a.getPlatformAccountId()))
                    .findFirst().orElse(null);
            boolean created = false;
            if (via == null) {
                SocialAccount fresh = new SocialAccount();
                fresh.setUser(user);
                fresh.setPlatform("FACEBOOK_PROFILE");
                fresh.setPlatformAccountId(cUser);
                fresh.setPageName(name); // null → saveAccount tự hỏi worker tên thật của nick
                fresh.setAccountType("PERSONAL_PROFILE_COOKIE");
                fresh.setAccessToken(cookie);
                fresh.setTokenStatus("OK");
                fresh.setTokenCheckedAt(java.time.LocalDateTime.now());
                via = socialAccountService.saveAccount(fresh);
                created = true;
            }
            result.put("cUser", cUser);
            result.put("created", created);
            result.put("updatedCount", updatedNames.size());
            result.put("updatedNames", updatedNames);
            result.put("account", via);
            fbLoginResults.put(sessionId, result);
            return ResponseEntity.ok(result);
        }
    }

    @PostMapping("/fb-login/{sessionId}/cancel")
    public ResponseEntity<Map<String, Object>> cancelFacebookLogin(@PathVariable String sessionId) {
        try {
            workerRestTemplate.postForObject(LocalServices.WORKER_BASE + "/api/fb-login/" + sessionId + "/cancel", Map.of(), Map.class);
        } catch (Exception ignored) { }
        return ResponseEntity.ok(Map.of("success", true));
    }

    /**
     * Extension Chrome gửi cookie Facebook của bất kỳ Profile Chrome nào người dùng đang mở.
     * Tự động tạo Via nếu chưa có, hoặc cập nhật cookie cho mọi kết nối cùng c_user.
     */
    @PostMapping("/sync-fb-cookie")
    public ResponseEntity<Map<String, Object>> syncFacebookCookie(@RequestBody Map<String, Object> body, Authentication authentication) {
        String rawCookie = body != null && body.get("cookieString") != null ? body.get("cookieString").toString().trim() : "";
        String cookie = sanitizeCookie(rawCookie);
        String cUser = extractCUser(cookie);
        if (cUser == null || cookie == null || !cookie.contains("xs=")) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "Cookie không hợp lệ hoặc thiếu c_user/xs"));
        }
        User user = resolveUser(authentication);
        String name = body.get("name") instanceof String n && !n.isBlank() ? n.trim() : null;
        List<String> updatedNames = socialAccountService.applyCookieToSameCUser(user.getId(), cUser, cookie);
        SocialAccount via = socialAccountService.getAccountsByUserId(user.getId()).stream()
                .filter(a -> "FACEBOOK_PROFILE".equals(a.getPlatform()) && cUser.equals(a.getPlatformAccountId()))
                .findFirst().orElse(null);
        boolean created = false;
        // Extension tự đồng bộ (onlyExisting=true): chỉ cập nhật nick đã có, không tự tạo Via mới.
        boolean onlyExisting = Boolean.TRUE.equals(body.get("onlyExisting"));
        if (via == null && onlyExisting) {
            Map<String, Object> result = new java.util.LinkedHashMap<>();
            result.put("success", true);
            result.put("cUser", cUser);
            result.put("created", false);
            result.put("updatedCount", updatedNames.size());
            result.put("updatedNames", updatedNames);
            return ResponseEntity.ok(result);
        }
        if (via == null) {
            SocialAccount fresh = new SocialAccount();
            fresh.setUser(user);
            fresh.setPlatform("FACEBOOK_PROFILE");
            fresh.setPlatformAccountId(cUser);
            fresh.setPageName(name); // null -> saveAccount tự hỏi worker tên thật của nick
            fresh.setAccountType("PERSONAL_PROFILE_COOKIE");
            fresh.setAccessToken(cookie);
            fresh.setTokenStatus("OK");
            fresh.setTokenCheckedAt(java.time.LocalDateTime.now());
            via = socialAccountService.saveAccount(fresh);
            created = true;
        } else {
            via.setAccessToken(cookie);
            via.setTokenStatus("OK");
            via.setTokenCheckedAt(java.time.LocalDateTime.now());
            if (name != null && !name.isBlank()) {
                via.setPageName(name);
            }
            socialAccountService.saveAccount(via);
            // Page/Group đã gắn "đăng bằng via này" cũng nhận cookie đúng nick (khôi phục khi từng bị ghi nhầm cookie nick khác)
            updatedNames.addAll(socialAccountService.applyCookieToLinkedAccounts(user.getId(), via.getId(), cookie));
        }
        Map<String, Object> result = new java.util.LinkedHashMap<>();
        result.put("success", true);
        result.put("cUser", cUser);
        result.put("created", created);
        result.put("updatedCount", updatedNames.size());
        result.put("updatedNames", updatedNames);
        result.put("account", via);
        return ResponseEntity.ok(result);
    }

    @PutMapping("/{id}")
    public ResponseEntity<?> updateConnection(@PathVariable Long id, @RequestBody SocialAccount request, Authentication authentication) {
        User user = resolveUser(authentication);
        SocialAccount existing = socialAccountService.getAccountsByUserId(user.getId()).stream().filter(a -> a.getId().equals(id)).findFirst().orElse(null);
        if (existing == null) return ResponseEntity.notFound().build();
        if (request.getAccessToken() != null) {
            String newCookie = sanitizeCookie(request.getAccessToken());
            if (newCookie == null || newCookie.isBlank() || !newCookie.contains("xs=")) {
                return ResponseEntity.badRequest().body(Map.of("success", false, "message",
                        "Cookie không hợp lệ hoặc thiếu mã phiên xs. Vui lòng copy đúng chuỗi Cookie Facebook (dạng c_user=...; xs=...)."));
            }
            // c_user luôn là UID nick cá nhân. Cookie có c_user = ID của chính Fanpage là cookie lai (xs của Via
            // ghép với ID Page) — Facebook từ chối, Page bị báo hết hạn và tách khỏi Via. Chặn từ đầu.
            String incomingCUser = extractCUser(newCookie);
            if ("FACEBOOK_PAGE".equals(existing.getPlatform()) && incomingCUser != null
                    && incomingCUser.equals(existing.getPlatformAccountId())) {
                return ResponseEntity.badRequest().body(Map.of("success", false, "message",
                        "c_user trong cookie đang là ID của chính Fanpage (" + incomingCUser + "), không phải UID nick Via. "
                                + "Hãy dán cookie đầy đủ của nick Via quản trị Page (hoặc cập nhật cookie ngay ở Via sở hữu)."));
            }
            // Via = 1 nick cố định (platformAccountId = UID). Cookie của nick khác mà ghi vào đây sẽ lan sang mọi
            // Page/Group của via → toàn bộ đổi sang đăng bằng nick khác (sự cố 09/12: via Thành An nhận cookie Phú).
            boolean existingIsVia = "PERSONAL_PROFILE_COOKIE".equals(existing.getAccountType()) || "FACEBOOK_PROFILE".equals(existing.getPlatform());
            if (existingIsVia && incomingCUser != null && existing.getPlatformAccountId() != null
                    && existing.getPlatformAccountId().matches("\\d+") && !incomingCUser.equals(existing.getPlatformAccountId())) {
                String other = socialAccountService.getAccountsByUserId(user.getId()).stream()
                        .filter(a -> incomingCUser.equals(a.getPlatformAccountId()) && "FACEBOOK_PROFILE".equals(a.getPlatform()))
                        .map(SocialAccount::getPageName).findFirst().orElse("UID " + incomingCUser);
                return ResponseEntity.badRequest().body(Map.of("success", false, "message",
                        "Cookie này là của nick " + other + ", không phải nick " + existing.getPageName() + " (UID " + existing.getPlatformAccountId()
                                + "). Hãy mở trình duyệt đang đăng nhập đúng nick " + existing.getPageName() + " rồi lấy cookie lại."));
            }
            String oldCUser = extractCUser(existing.getAccessToken());
            existing.setAccessToken(newCookie);
            existing.setTokenStatus("OK");
            existing.setTokenCheckedAt(java.time.LocalDateTime.now());

            // Tự động đồng bộ Cookie mới cho TẤT CẢ các kết nối cùng c_user hoặc liên kết với Via này
            String targetCUser = extractCUser(newCookie);
            if (targetCUser == null && existing.getPlatformAccountId() != null && existing.getPlatformAccountId().matches("\\d+")) {
                targetCUser = existing.getPlatformAccountId();
            }

            List<SocialAccount> userAccounts = socialAccountService.getAccountsByUserId(user.getId());
            
            // Xác định Nick Via mẹ (root Via ID)
            Long rootViaId = null;
            if ("PERSONAL_PROFILE_COOKIE".equals(existing.getAccountType()) || "FACEBOOK_PROFILE".equals(existing.getPlatform())) {
                rootViaId = existing.getId();
            } else if (existing.getPostingIdentityAccountId() != null) {
                rootViaId = existing.getPostingIdentityAccountId();
            } else if (targetCUser != null) {
                for (SocialAccount a : userAccounts) {
                    if (("PERSONAL_PROFILE_COOKIE".equals(a.getAccountType()) || "FACEBOOK_PROFILE".equals(a.getPlatform()))
                            && targetCUser.equalsIgnoreCase(a.getPlatformAccountId())) {
                        rootViaId = a.getId();
                        break;
                    }
                }
            }

            final Long rootIdF = rootViaId;
            String rootViaUid = rootIdF == null ? null : userAccounts.stream().filter(v -> v.getId().equals(rootIdF))
                    .map(SocialAccount::getPlatformAccountId).filter(u -> u != null && u.matches("\\d+")).findFirst().orElse(null);
            for (SocialAccount acc : userAccounts) {
                if (!acc.getId().equals(existing.getId())) {
                    String accCUser = extractCUser(acc.getAccessToken());
                    boolean isSameCUser = targetCUser != null && accCUser != null && accCUser.equalsIgnoreCase(targetCUser);
                    boolean isPlatformMatch = targetCUser != null && targetCUser.equalsIgnoreCase(acc.getPlatformAccountId());
                    boolean isLinkedIdentity = existing.getId().equals(acc.getPostingIdentityAccountId());
                    boolean isReverseLinked = acc.getId().equals(existing.getPostingIdentityAccountId());
                    boolean isSameViaFamily = rootViaId != null && (
                        rootViaId.equals(acc.getId()) || rootViaId.equals(acc.getPostingIdentityAccountId())
                    );
                    // Đổi sang cookie của nick KHÁC (không phải gia hạn cùng nick): chỉ ghi cho các kết nối đang dùng
                    // đúng nick mới, không kéo cả "họ" của nick cũ sang nick mới.
                    boolean nickChanged = targetCUser != null && (rootViaUid != null
                            ? !rootViaUid.equals(targetCUser)
                            : oldCUser != null && !oldCUser.equalsIgnoreCase(targetCUser));
                    if (nickChanged) {
                        isLinkedIdentity = false;
                        isReverseLinked = false;
                        isSameViaFamily = false;
                    }
                    // Kết nối đã gắn với 1 via cụ thể có UID khác nick mới → không ghi đè
                    if (acc.getPostingIdentityAccountId() != null && targetCUser != null) {
                        String linkedUid = userAccounts.stream().filter(v -> v.getId().equals(acc.getPostingIdentityAccountId()))
                                .map(SocialAccount::getPlatformAccountId).findFirst().orElse(null);
                        if (linkedUid != null && linkedUid.matches("\\d+") && !linkedUid.equals(targetCUser)) continue;
                    }
                    
                    if (isSameCUser || isPlatformMatch || isLinkedIdentity || isReverseLinked || isSameViaFamily) {
                        acc.setAccessToken(newCookie);
                        acc.setTokenStatus("OK");
                        acc.setTokenCheckedAt(java.time.LocalDateTime.now());
                        if (rootViaId != null && acc.getPostingIdentityAccountId() == null && "PERSONAL_COOKIE".equals(acc.getAccountType())) {
                            acc.setPostingIdentityAccountId(rootViaId);
                        }
                        socialAccountService.saveAccount(acc);
                    }
                }
            }
        } else if (request.getTokenStatus() != null) {
            existing.setTokenStatus(request.getTokenStatus());
        }
        if (request.getPageName() != null) existing.setPageName(request.getPageName());
        if (request.getPlatformAccountId() != null) existing.setPlatformAccountId(request.getPlatformAccountId());
        if (request.getMaxPostsPerDay() != null) existing.setMaxPostsPerDay(request.getMaxPostsPerDay());
        if (request.getBackupAccountId() != null) {
            // 0 dùng như tín hiệu "bỏ chọn dự phòng" từ FE
            existing.setBackupAccountId(request.getBackupAccountId() == 0L ? null : request.getBackupAccountId());
        }
        if (request.getFallbackGroupId() != null) {
            existing.setFallbackGroupId(request.getFallbackGroupId() == 0L ? null : request.getFallbackGroupId());
        }
        if (request.getPostingIdentityAccountId() != null) {
            existing.setPostingIdentityAccountId(request.getPostingIdentityAccountId() == 0L ? null : request.getPostingIdentityAccountId());
        }
        if (request.getProxyUrl() != null) {
            existing.setProxyUrl(request.getProxyUrl().trim());
        }
        if (request.getUserAgent() != null) {
            existing.setUserAgent(request.getUserAgent().trim());
        }
        if (request.getGroupHealthStatus() != null) {
            existing.setGroupHealthStatus(request.getGroupHealthStatus());
        }
        return ResponseEntity.ok(socialAccountService.saveAccount(existing));
    }

    /** Body: {paused: true|false, wholeNick?: true} — wholeNick mặc định true (dừng cả nick, mọi Page dùng chung c_user). */
    @PutMapping("/{id}/pause")
    public ResponseEntity<Map<String, Object>> setPaused(@PathVariable Long id, @RequestBody Map<String, Object> body, Authentication authentication) {
        User user = resolveUser(authentication);
        boolean paused = Boolean.TRUE.equals(body.get("paused")) || "true".equalsIgnoreCase(String.valueOf(body.get("paused")));
        boolean wholeNick = body.get("wholeNick") == null || Boolean.TRUE.equals(body.get("wholeNick"))
                || "true".equalsIgnoreCase(String.valueOf(body.get("wholeNick")));
        try {
            List<String> names = socialAccountService.setPaused(user.getId(), id, paused, wholeNick);
            return ResponseEntity.ok(Map.of("success", true, "paused", paused, "accounts", names));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", e.getMessage()));
        }
    }

    /** Body: {role: "PREFER" | "NEVER" | null} — nick này có dùng để cào bài không (áp dụng cho cả nick). */
    @PutMapping("/{id}/scan-role")
    public ResponseEntity<Map<String, Object>> setScanRole(@PathVariable Long id, @RequestBody Map<String, Object> body, Authentication authentication) {
        User user = resolveUser(authentication);
        Object raw = body.get("role");
        String role = raw == null || raw.toString().isBlank() ? null : raw.toString().trim().toUpperCase();
        try {
            List<String> names = socialAccountService.setScanRole(user.getId(), id, role);
            Map<String, Object> out = new java.util.HashMap<>(Map.of("success", true, "accounts", names));
            out.put("role", role);
            return ResponseEntity.ok(out);
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", e.getMessage()));
        }
    }

    /** Body: {enabled: true|false} — đăng tường page qua Graph API (token cùng page) thay vì cookie; nhóm vẫn đi cookie. */
    @PutMapping("/{id}/graph-posting")
    public ResponseEntity<Map<String, Object>> setGraphPosting(@PathVariable Long id, @RequestBody Map<String, Object> body, Authentication authentication) {
        User user = resolveUser(authentication);
        boolean enabled = Boolean.TRUE.equals(body.get("enabled")) || "true".equalsIgnoreCase(String.valueOf(body.get("enabled")));
        try {
            SocialAccount acc = socialAccountService.setGraphPosting(user.getId(), id, enabled);
            return ResponseEntity.ok(Map.of("success", true, "graphPosting", Boolean.TRUE.equals(acc.getGraphPosting())));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", e.getMessage()));
        }
    }

    @PostMapping("/{id}/check-group-health")
    public ResponseEntity<java.util.Map<String, Object>> checkGroupHealth(@PathVariable Long id) {
        return ResponseEntity.ok(groupHealthService.checkGroupHealth(id));
    }

    @PostMapping("/{id}/join-group")
    public ResponseEntity<java.util.Map<String, Object>> joinGroup(@PathVariable Long id) {
        return ResponseEntity.ok(groupHealthService.joinGroup(id));
    }

    @PostMapping("/check-all-groups-health")
    public ResponseEntity<java.util.List<java.util.Map<String, Object>>> checkAllGroupsHealth(Authentication authentication) {
        User user = resolveUser(authentication);
        return ResponseEntity.ok(groupHealthService.checkAllGroupsHealth(user.getId()));
    }

    @PostMapping("/batch-join-groups")
    public ResponseEntity<Map<String, Object>> startBatchJoinGroups(
            @RequestBody(required = false) Map<String, Object> body,
            Authentication authentication
    ) {
        User user = resolveUser(authentication);
        List<Long> fanpageIds = new java.util.ArrayList<>();
        if (body != null && body.get("fanpageConnectionIds") instanceof List<?> rawPages) {
            for (Object item : rawPages) {
                if (item != null) {
                    try { fanpageIds.add(Long.valueOf(String.valueOf(item))); } catch (NumberFormatException ignored) {}
                }
            }
        }
        List<String> groupIds = new java.util.ArrayList<>();
        if (body != null && body.get("groupIds") instanceof List<?> rawGroups) {
            for (Object item : rawGroups) {
                if (item != null && !String.valueOf(item).isBlank()) {
                    groupIds.add(String.valueOf(item).trim());
                }
            }
        }
        try {
            return ResponseEntity.ok(groupHealthService.startBatchJoinPagesToGroups(user.getId(), fanpageIds, groupIds));
        } catch (IllegalStateException | IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", e.getMessage()));
        }
    }

    @GetMapping("/batch-join-groups/status")
    public ResponseEntity<Map<String, Object>> getBatchJoinGroupsStatus(Authentication authentication) {
        User user = resolveUser(authentication);
        return ResponseEntity.ok(groupHealthService.getBatchJoinStatus(user.getId()));
    }

    @PostMapping("/batch-join-groups/stop")
    public ResponseEntity<Map<String, Object>> stopBatchJoinGroups(Authentication authentication) {
        User user = resolveUser(authentication);
        return ResponseEntity.ok(groupHealthService.stopBatchJoin(user.getId()));
    }

    @GetMapping("/{id}/managed-pages")
    public ResponseEntity<List<FacebookPageAccessDto>> getManagedPages(
            @PathVariable Long id,
            Authentication authentication
    ) {
        User user = resolveUser(authentication);
        return ResponseEntity.ok(facebookPageAuditService.getManagedPages(user.getId(), id));
    }


    @PostMapping("/{id}/scan-managed-pages")
    public ResponseEntity<FacebookPageScanResponseDto> scanManagedPages(
            @PathVariable Long id,
            @RequestBody(required = false) FacebookPageScanRequestDto request,
            Authentication authentication
    ) {
        User user = resolveUser(authentication);
        boolean verifyEachPage = request == null || request.getVerifyEachPage() == null || request.getVerifyEachPage();
        return ResponseEntity.ok(facebookPageAuditService.scanManagedPages(user.getId(), id, verifyEachPage));
    }

    @PostMapping("/{id}/managed-pages")
    public ResponseEntity<Map<String, Object>> addManagedPageManually(
            @PathVariable Long id,
            @RequestBody Map<String, String> body,
            Authentication authentication
    ) {
        User user = resolveUser(authentication);
        String pageId = body.get("pageId");
        String pageName = body.get("pageName");
        if (pageId == null || pageId.isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("message", "pageId là bắt buộc"));
        }
        facebookPageAuditService.addManualPage(user.getId(), id, pageId.trim(), pageName != null ? pageName.trim() : "Page " + pageId.trim().substring(Math.max(0, pageId.trim().length() - 4)));
        return ResponseEntity.ok(Map.of("message", "Đã thêm Page thành công", "pageId", pageId));
    }

    @DeleteMapping("/{id}/managed-pages/{pageId}")
    public ResponseEntity<Map<String, Object>> deleteManagedPage(
            @PathVariable Long id,
            @PathVariable String pageId,
            Authentication authentication
    ) {
        User user = resolveUser(authentication);
        facebookPageAuditService.deleteManagedPage(user.getId(), id, pageId);
        return ResponseEntity.ok(Map.of("message", "Đã xóa Page thành công", "pageId", pageId));
    }

    /**
     * Kiểm tra trực tiếp tình trạng sống/chết (Live Health Check) của Cookie tài khoản/Via qua Playwright Worker.
     */
    @PostMapping("/{id}/check-cookie-health")
    public ResponseEntity<Map<String, Object>> checkCookieHealth(@PathVariable Long id, Authentication authentication) {
        User user = resolveUser(authentication);
        SocialAccount account = socialAccountService.getAccountsByUserId(user.getId()).stream()
                .filter(a -> a.getId().equals(id))
                .findFirst().orElse(null);
        if (account == null) {
            return ResponseEntity.status(404).body(Map.of("success", false, "message", "Không tìm thấy tài khoản"));
        }
        if (account.getAccessToken() == null || account.getAccessToken().isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "Tài khoản chưa có cookie/token"));
        }

        String status = playwrightHealthCheckService.checkCookieStatus(account.getAccessToken());
        java.time.LocalDateTime now = java.time.LocalDateTime.now();
        account.setTokenStatus(status);
        account.setTokenCheckedAt(now);
        socialAccountService.saveAccount(account);

        // Nếu đây là Via, tự động đồng bộ trạng thái kiểm tra cho toàn bộ Fanpage trực thuộc
        boolean isVia = "FACEBOOK_PROFILE".equals(account.getPlatform()) || "PERSONAL_PROFILE_COOKIE".equals(account.getAccountType());
        String cUser = extractCUser(account.getAccessToken());
        int updatedChildren = 0;
        if (isVia) {
            for (SocialAccount acc : socialAccountService.getAccountsByUserId(user.getId())) {
                if (!acc.getId().equals(account.getId())) {
                    boolean isChild = account.getId().equals(acc.getPostingIdentityAccountId());
                    String accCUser = extractCUser(acc.getAccessToken());
                    boolean sameCUser = cUser != null && cUser.equalsIgnoreCase(accCUser);
                    if (isChild || sameCUser) {
                        acc.setTokenStatus(status);
                        acc.setTokenCheckedAt(now);
                        socialAccountService.saveAccount(acc);
                        updatedChildren++;
                    }
                }
            }
        }

        return ResponseEntity.ok(Map.of(
                "success", true,
                "status", status,
                "checkedAt", now.toString(),
                "updatedChildren", updatedChildren,
                "message", "OK".equals(status) ? "Cookie hoạt động tốt!" : "EXPIRED".equals(status) ? "Cookie đã hết hạn hoặc phiên bị đăng xuất!" : "Worker trả về trạng thái không xác định"
        ));
    }

    /**
     * Đồng bộ / Thêm nhanh các Fanpage đã kiểm kê từ Via vào bảng kết nối (social_accounts) để xuất bản.
     */
    @PostMapping("/{id}/import-managed-pages")
    public ResponseEntity<Map<String, Object>> importManagedPages(
            @PathVariable Long id,
            @RequestBody(required = false) Map<String, Object> body,
            Authentication authentication
    ) {
        User user = resolveUser(authentication);
        SocialAccount via = socialAccountService.getAccountsByUserId(user.getId()).stream()
                .filter(a -> a.getId().equals(id))
                .findFirst().orElse(null);
        if (via == null) {
            return ResponseEntity.status(404).body(Map.of("success", false, "message", "Không tìm thấy nick Via"));
        }

        List<String> selectedPageIds = null;
        if (body != null && body.get("pageIds") instanceof List<?> list) {
            selectedPageIds = list.stream().map(String::valueOf).toList();
        }

        // includeUnverified = người dùng tự tick từng Trang trong app. Không có cờ này là gọi tự động (extension):
        // chỉ nhận Trang đã xác minh, và không tự thêm ồ ạt với nick quản lý hàng trăm Trang.
        boolean pickedByUser = body != null && Boolean.TRUE.equals(body.get("includeUnverified"));
        final List<String> wantedIds = selectedPageIds;
        List<FacebookPageAccessDto> managedPages = facebookPageAuditService.getManagedPages(user.getId(), id).stream()
                .filter(p -> wantedIds == null || wantedIds.isEmpty() || wantedIds.contains(p.getPageId()))
                .filter(p -> pickedByUser || "VERIFIED".equals(p.getVerificationStatus()))
                .toList();
        if (!pickedByUser && managedPages.size() > MAX_AUTO_IMPORT_PAGES) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "addedCount", 0, "message",
                    "Nick này quản lý " + managedPages.size() + " Trang chưa kết nối. Hãy mở app và tự chọn Trang cần thêm."));
        }
        List<SocialAccount> userAccounts = socialAccountService.getAccountsByUserId(user.getId());
        // Chỉ khớp kết nối Trang CỦA CHÍNH VIA NÀY. Trước đây khớp theo pageId bất kể Via → quét nick mới đã
        // chuyển kết nối Làm Phước Bảy của Huỳnh Thạnh Phú sang Hồng Thu (19/12). Trang đã có ở Via khác
        // thì tạo kết nối riêng cho Via này, kết nối của Via kia giữ nguyên.
        Map<String, SocialAccount> existingByPageId = userAccounts.stream()
                .filter(a -> a.getPlatformAccountId() != null && "FACEBOOK_PAGE".equals(a.getPlatform()))
                .filter(a -> via.getId().equals(a.getPostingIdentityAccountId()))
                .collect(Collectors.toMap(SocialAccount::getPlatformAccountId, Function.identity(), (a, b) -> a));
        Map<String, String> knownPageNames = new java.util.HashMap<>();
        for (SocialAccount a : userAccounts) {
            if ("FACEBOOK_PAGE".equals(a.getPlatform()) && a.getPlatformAccountId() != null && a.getPageName() != null && !a.getPageName().isBlank()) {
                knownPageNames.putIfAbsent(a.getPlatformAccountId(), a.getPageName());
            }
        }

        int added = 0;
        int updated = 0;
        java.time.LocalDateTime now = java.time.LocalDateTime.now();

        for (FacebookPageAccessDto p : managedPages) {
            String pageId = p.getPageId();
            if (pageId == null || pageId.isBlank()) continue;
            // Bỏ qua nếu là chính UID của Via
            if (pageId.equals(via.getPlatformAccountId())) continue;

            SocialAccount existing = existingByPageId.get(pageId);
            if (existing != null) {
                // Đã có trong danh sách -> Cập nhật Via sở hữu và cookie mới
                existing.setPostingIdentityAccountId(via.getId());
                if (via.getAccessToken() != null && !via.getAccessToken().isBlank()) {
                    existing.setAccessToken(via.getAccessToken());
                }
                existing.setTokenStatus(via.getTokenStatus() != null ? via.getTokenStatus() : "OK");
                existing.setTokenCheckedAt(now);
                // Giữ tên đang có: tên worker đọc khi quét hay sai ("Thông báo", "Quản lý trang"...)
                if ((existing.getPageName() == null || existing.getPageName().isBlank()) && p.getPageName() != null && !p.getPageName().isBlank()) {
                    existing.setPageName(p.getPageName());
                }
                socialAccountService.saveAccount(existing);
                updated++;
            } else {
                // Tạo mới SocialAccount kết nối Fanpage
                SocialAccount fresh = new SocialAccount();
                fresh.setUser(user);
                fresh.setPlatform("FACEBOOK_PAGE");
                fresh.setPlatformAccountId(pageId);
                String knownName = knownPageNames.get(pageId);
                fresh.setPageName(knownName != null ? knownName
                        : (p.getPageName() != null && !p.getPageName().isBlank() ? p.getPageName() : "Page " + pageId));
                fresh.setAccountType("PERSONAL_COOKIE");
                fresh.setAccessToken(via.getAccessToken());
                fresh.setPostingIdentityAccountId(via.getId());
                fresh.setTokenStatus(via.getTokenStatus() != null ? via.getTokenStatus() : "OK");
                fresh.setTokenCheckedAt(now);
                if (pickedByUser) facebookPageAuditService.restoreRemovedPage(user.getId(), via.getId(), pageId);
                socialAccountService.saveAccount(fresh);
                added++;
            }
        }

        return ResponseEntity.ok(Map.of(
                "success", true,
                "addedCount", added,
                "updatedCount", updated,
                "totalCount", added + updated,
                "message", String.format("Đã đồng bộ %d Fanpage vào hệ thống (thêm mới %d, cập nhật %d).", added + updated, added, updated)
        ));
    }

    /** Kết nối hàng loạt page qua Graph API — bước 1: đọc danh sách page từ User Access Token. */
    @PostMapping("/graph-import/preview")
    public ResponseEntity<Map<String, Object>> graphImportPreview(@RequestBody Map<String, Object> body, Authentication authentication) {
        try {
            return ResponseEntity.ok(graphPageImportService.preview(resolveUser(authentication),
                    str(body.get("userToken")), str(body.get("appId")), str(body.get("appSecret"))));
        } catch (Exception e) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", String.valueOf(e.getMessage())));
        }
    }

    /** Bước 2: tạo / gia hạn kết nối PAGE_TOKEN cho các page đã chọn. */
    @PostMapping("/graph-import/apply")
    public ResponseEntity<Map<String, Object>> graphImportApply(@RequestBody Map<String, Object> body, Authentication authentication) {
        try {
            return ResponseEntity.ok(graphPageImportService.importPages(resolveUser(authentication),
                    str(body.get("sessionId")), strList(body.get("pageIds")),
                    strList(body.get(body.containsKey("switchPageIds") ? "switchPageIds" : "convertPageIds")),
                    strList(body.get("switchOffPageIds"))));
        } catch (Exception e) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", String.valueOf(e.getMessage())));
        }
    }

    @GetMapping("/graph-import/config")
    public ResponseEntity<Map<String, Object>> graphImportConfig() {
        Map<String, Object> out = new java.util.LinkedHashMap<>();
        out.put("hasAppCredentials", graphPageImportService.hasAppCredentials());
        out.put("appId", graphPageImportService.savedAppId());
        return ResponseEntity.ok(out);
    }

    private static String str(Object o) { return o == null ? null : o.toString(); }
    private static List<String> strList(Object o) {
        return o instanceof List<?> l ? l.stream().map(String::valueOf).toList() : List.of();
    }
}

