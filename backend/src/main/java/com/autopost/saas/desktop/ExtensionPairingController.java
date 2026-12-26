package com.autopost.saas.desktop;

import com.autopost.saas.entity.ExtensionPairing;
import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.entity.User;
import com.autopost.saas.repository.UserRepository;
import com.autopost.saas.security.DesktopSessionTokenFilter;
import com.autopost.saas.service.SocialAccountService;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Bản Desktop: tạo mã ghép nối, đổi mã lấy token cho extension, xem / ngắt các Chrome đã ghép. */
@RestController
@RequestMapping("/api/desktop/extension")
@ConditionalOnProperty(name = "desktop.mode", havingValue = "true")
@RequiredArgsConstructor
public class ExtensionPairingController {

    private final ExtensionPairingService service;
    private final UserRepository userRepository;
    private final SocialAccountService socialAccountService;

    private User currentUser(Authentication auth) {
        return userRepository.findByEmail(auth.getName()).orElseThrow();
    }

    @PostMapping("/code")
    public Map<String, Object> code(Authentication auth) {
        return Map.of("code", service.createCode(currentUser(auth).getId()),
                "expiresInSeconds", ExtensionPairingService.CODE_TTL.toSeconds());
    }

    /** Extension gọi, chưa có token. Trang web không giả được Origin chrome-extension:// nên không dò mã được. */
    @PostMapping("/pair")
    public ResponseEntity<Map<String, Object>> pair(@RequestHeader(value = "Origin", required = false) String origin,
                                                    @RequestBody Map<String, String> body) {
        if (origin == null || !origin.startsWith("chrome-extension://")) {
            return ResponseEntity.status(403).body(Map.of("success", false, "message", "Chỉ extension PhuSocial mới ghép nối được"));
        }
        return service.pair(body.get("code"), body.get("label"))
                .map(p -> ResponseEntity.ok(Map.<String, Object>of("success", true, "token", p.token(), "user", p.user().getUsername())))
                .orElseGet(() -> ResponseEntity.badRequest().body(Map.of("success", false,
                        "message", "Mã không đúng hoặc đã hết hạn. Hãy tạo mã mới trong app.")));
    }

    @GetMapping("/me")
    public Map<String, Object> me(Authentication auth) {
        return Map.of("success", true, "user", currentUser(auth).getUsername());
    }

    /** Extension tự ngắt kết nối của chính nó */
    @DeleteMapping("/me")
    public Map<String, Object> disconnect(@RequestHeader(DesktopSessionTokenFilter.EXTENSION_HEADER) String token) {
        service.revokeToken(token);
        return Map.of("success", true);
    }

    /** ID + tên các Trang đã có trong app, không kèm cookie (extension không được đọc /api/connections). */
    @GetMapping("/pages")
    public List<Map<String, Object>> pages(Authentication auth) {
        return socialAccountService.getAccountsByUserId(currentUser(auth).getId()).stream()
                .filter(a -> "FACEBOOK_PAGE".equals(a.getPlatform()) && a.getPlatformAccountId() != null)
                .map(ExtensionPairingController::pageView).toList();
    }

    private static Map<String, Object> pageView(SocialAccount a) {
        return Map.of("pageId", a.getPlatformAccountId(), "pageName", a.getPageName() == null ? "" : a.getPageName());
    }

    @GetMapping("/pairings")
    public List<Map<String, Object>> pairings(Authentication auth) {
        return service.list(currentUser(auth).getId()).stream().map(ExtensionPairingController::view).toList();
    }

    @DeleteMapping("/pairings/{id}")
    public ResponseEntity<Map<String, Object>> revoke(Authentication auth, @PathVariable Long id) {
        return service.revoke(currentUser(auth).getId(), id)
                ? ResponseEntity.ok(Map.of("success", true))
                : ResponseEntity.status(404).body(Map.of("success", false, "message", "Không tìm thấy kết nối"));
    }

    private static Map<String, Object> view(ExtensionPairing p) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", p.getId());
        m.put("label", p.getLabel());
        m.put("createdAt", p.getCreatedAt());
        m.put("lastUsedAt", p.getLastUsedAt());
        return m;
    }
}
