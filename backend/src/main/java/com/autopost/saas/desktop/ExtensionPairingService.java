package com.autopost.saas.desktop;

import com.autopost.saas.entity.ExtensionPairing;
import com.autopost.saas.entity.User;
import com.autopost.saas.repository.ExtensionPairingRepository;
import com.autopost.saas.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Ghép nối extension Chrome với app Desktop: app hiện mã ngắn (5 phút, dùng 1 lần), extension đổi mã lấy token dài hạn.
 * Mã nằm trong bộ nhớ (tắt app là hết); token lưu dạng SHA-256 nên vẫn dùng được sau khi mở lại app.
 */
@Service
@ConditionalOnProperty(name = "desktop.mode", havingValue = "true")
@RequiredArgsConstructor
public class ExtensionPairingService {

    public static final Duration CODE_TTL = Duration.ofMinutes(5);
    static final int MAX_WRONG_CODES = 5;
    /** Bỏ 0/O, 1/I/L để không gõ nhầm */
    private static final String ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    private static final int CODE_LENGTH = 8;

    private record PendingCode(Long userId, Instant expiresAt) {
    }

    public record Paired(String token, User user) {
    }

    private final ExtensionPairingRepository pairings;
    private final UserRepository users;

    private final SecureRandom random = new SecureRandom();
    private final Map<String, PendingCode> codes = new HashMap<>();
    private int wrongCodes;
    Clock clock = Clock.systemDefaultZone();

    /** Tạo mã mới; mã cũ của người dùng này (nếu còn) bị huỷ. */
    public synchronized String createCode(Long userId) {
        codes.values().removeIf(c -> c.userId().equals(userId) || !clock.instant().isBefore(c.expiresAt()));
        StringBuilder sb = new StringBuilder(CODE_LENGTH);
        for (int i = 0; i < CODE_LENGTH; i++) sb.append(ALPHABET.charAt(random.nextInt(ALPHABET.length())));
        String code = sb.toString();
        codes.put(code, new PendingCode(userId, clock.instant().plus(CODE_TTL)));
        wrongCodes = 0;
        return code;
    }

    /** Đổi mã lấy token. Rỗng = mã sai / hết hạn / đã dùng. Sai 5 lần thì huỷ mọi mã đang chờ. */
    public synchronized Optional<Paired> pair(String rawCode, String label) {
        String code = rawCode == null ? "" : rawCode.replaceAll("[\\s-]", "").toUpperCase();
        PendingCode pending = codes.remove(code);
        if (pending == null || !clock.instant().isBefore(pending.expiresAt())) {
            if (++wrongCodes >= MAX_WRONG_CODES) {
                codes.clear();
                wrongCodes = 0;
            }
            return Optional.empty();
        }
        User user = users.findById(pending.userId()).filter(ExtensionPairingService::active).orElse(null);
        if (user == null) return Optional.empty();
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        String name = label == null || label.isBlank() ? "Chrome" : label.strip();
        LocalDateTime now = LocalDateTime.now(clock);
        pairings.save(ExtensionPairing.builder()
                .userId(user.getId()).tokenHash(hash(token))
                .label(name.length() > 80 ? name.substring(0, 80) : name)
                .createdAt(now).lastUsedAt(now).build());
        return Optional.of(new Paired(token, user));
    }

    /** Người dùng ứng với token; rỗng nếu token sai, đã ngắt hoặc người dùng bị khoá/xoá. */
    public Optional<User> authenticate(String token) {
        if (token == null || token.isBlank()) return Optional.empty();
        ExtensionPairing p = pairings.findByTokenHash(hash(token)).orElse(null);
        if (p == null) return Optional.empty();
        Optional<User> user = users.findById(p.getUserId()).filter(ExtensionPairingService::active);
        LocalDateTime now = LocalDateTime.now(clock);
        // Ghi thưa để không cập nhật DB ở mỗi request
        if (user.isPresent() && (p.getLastUsedAt() == null || p.getLastUsedAt().isBefore(now.minusMinutes(10)))) {
            p.setLastUsedAt(now);
            pairings.save(p);
        }
        return user;
    }

    public List<ExtensionPairing> list(Long userId) {
        return pairings.findByUserIdOrderByIdDesc(userId);
    }

    /** Chỉ ngắt được kết nối của chính mình */
    public boolean revoke(Long userId, Long pairingId) {
        ExtensionPairing p = pairings.findById(pairingId).filter(x -> x.getUserId().equals(userId)).orElse(null);
        if (p == null) return false;
        pairings.delete(p);
        return true;
    }

    public void revokeToken(String token) {
        if (token != null) pairings.findByTokenHash(hash(token)).ifPresent(pairings::delete);
    }

    private static boolean active(User u) {
        return !Boolean.TRUE.equals(u.getDisabled());
    }

    static String hash(String token) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
