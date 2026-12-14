package com.autopost.saas.desktop;

import com.autopost.saas.entity.User;
import com.autopost.saas.repository.UserRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.*;
import java.util.regex.Pattern;

/**
 * Bản Desktop: báo danh sách tài khoản trong app (không kèm mật khẩu) lên license server
 * và nhận lệnh admin gửi xuống: đặt lại mật khẩu, khoá/mở, thêm tài khoản.
 * Kết quả từng lệnh được báo lại ngay sau khi chạy.
 */
@Component
@ConditionalOnProperty(name = "desktop.mode", havingValue = "true")
@RequiredArgsConstructor
@Slf4j
public class DesktopAccountSync {

    private static final Pattern LOGIN_NAME = Pattern.compile("^[a-z0-9._-]{3,50}$");
    /** Server chưa có API này (chưa cập nhật) → thử lại sau 1 giờ thay vì mỗi phút. */
    private static final long UNSUPPORTED_BACKOFF_MS = 3600_000L;

    private final DesktopLicense license;
    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final DesktopDefaultGroups defaultGroups;
    private final ObjectMapper objectMapper;
    private final DesktopHealthReport healthReport;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

    private long skipUntil = 0;

    @Scheduled(fixedDelay = 60_000L, initialDelay = 20_000L)
    public void periodic() {
        if (System.currentTimeMillis() < skipUntil) return;
        try {
            List<Map<String, Object>> results = List.of();
            // Tối đa vài vòng: có lệnh thì chạy rồi báo kết quả + danh sách mới ngay
            for (int round = 0; round < 3; round++) {
                List<Map<String, Object>> commands = exchange(results);
                if (commands == null || commands.isEmpty()) break;
                results = commands.stream().map(this::run).toList();
            }
        } catch (Exception e) {
            log.debug("[Accounts] Không đồng bộ được: {}", e.getMessage());
        }
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> exchange(List<Map<String, Object>> results) throws Exception {
        String server = System.getenv("LICENSE_SERVER_URL");
        String hwid = System.getenv("DESKTOP_HWID");
        var claims = license.current().orElse(null);
        if (server == null || server.isBlank() || hwid == null || claims == null) return null;

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("licenseKey", claims.key());
        body.put("hwid", hwid);
        body.put("users", userRepository.findAll().stream().map(DesktopAccountSync::view).toList());
        body.put("results", results);
        // Tình trạng máy (10 phút/lần) — server cũ bỏ qua trường lạ, không ảnh hưởng đồng bộ tài khoản
        Map<String, Object> health = results.isEmpty() ? healthReport.dueReport() : null;
        if (health != null) body.put("health", health);
        HttpRequest req = HttpRequest.newBuilder(URI.create(server.replaceAll("/+$", "") + "/api/license/accounts"))
                .timeout(Duration.ofSeconds(20))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(objectMapper.writeValueAsString(body)))
                .build();
        HttpResponse<String> res = http.send(req, HttpResponse.BodyHandlers.ofString());
        if (res.statusCode() == 404) {
            skipUntil = System.currentTimeMillis() + UNSUPPORTED_BACKOFF_MS;
            return null;
        }
        if (res.statusCode() != 200) throw new IllegalStateException("License server trả về " + res.statusCode());
        Object cmds = objectMapper.readValue(res.body(), Map.class).get("commands");
        if (!(cmds instanceof List<?> list)) return List.of();
        List<Map<String, Object>> out = new ArrayList<>();
        for (Object o : list) if (o instanceof Map<?, ?> m) out.add((Map<String, Object>) m);
        return out;
    }

    private static Map<String, Object> view(User u) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", u.getId());
        m.put("login", u.getEmail());
        m.put("displayName", u.getUsername());
        m.put("role", u.getRole() == null ? "MEMBER" : u.getRole());
        m.put("disabled", Boolean.TRUE.equals(u.getDisabled()));
        m.put("createdAt", u.getCreatedAt() == null ? null : u.getCreatedAt().toString());
        m.put("lastLoginAt", u.getLastLoginAt() == null ? null : u.getLastLoginAt().toString());
        return m;
    }

    private Map<String, Object> run(Map<String, Object> cmd) {
        Map<String, Object> r = new LinkedHashMap<>();
        r.put("id", cmd.get("id"));
        try {
            r.put("message", apply(cmd));
            r.put("ok", true);
            log.info("[Accounts] Admin: {} → {}", cmd.get("type"), r.get("message"));
        } catch (Exception e) {
            r.put("ok", false);
            r.put("message", e.getMessage());
            log.warn("[Accounts] Lệnh {} lỗi: {}", cmd.get("type"), e.getMessage());
        }
        return r;
    }

    private String apply(Map<String, Object> cmd) {
        String type = String.valueOf(cmd.get("type"));
        Object raw = cmd.get("payload");
        Map<?, ?> p = raw instanceof Map<?, ?> m ? m : Map.of();
        switch (type) {
            case "RESET_PASSWORD" -> {
                User u = target(p);
                String pw = p.get("password") == null ? "" : p.get("password").toString();
                if (pw.length() < 6) throw new IllegalArgumentException("Mật khẩu tối thiểu 6 ký tự");
                u.setPassword(passwordEncoder.encode(pw));
                userRepository.save(u);
                return "Đã đặt lại mật khẩu " + u.getEmail();
            }
            case "SET_DISABLED" -> {
                User u = target(p);
                boolean disable = Boolean.TRUE.equals(p.get("disabled"));
                if (disable && "OWNER".equals(u.getRole())) throw new IllegalArgumentException("Không khoá tài khoản Chủ được");
                if (!disable && Boolean.TRUE.equals(u.getDisabled()) && activeUsers() >= userLimit()) {
                    throw new IllegalArgumentException("Đã đủ " + userLimit() + " người dùng của gói");
                }
                u.setDisabled(disable);
                userRepository.save(u);
                return (disable ? "Đã khoá " : "Đã mở khoá ") + u.getEmail();
            }
            case "CREATE_USER" -> {
                String login = text(p.get("login")).toLowerCase(Locale.ROOT);
                String pw = p.get("password") == null ? "" : p.get("password").toString();
                String name = text(p.get("displayName"));
                if (!LOGIN_NAME.matcher(login).matches()) throw new IllegalArgumentException("Tên đăng nhập 3-50 ký tự: chữ thường, số, . _ -");
                if (pw.length() < 6) throw new IllegalArgumentException("Mật khẩu tối thiểu 6 ký tự");
                if (userRepository.existsByEmail(login)) throw new IllegalArgumentException("Tên đăng nhập đã tồn tại");
                // Máy chưa có ai (chưa tạo Chủ) → tài khoản đầu tiên là Chủ, giống màn thiết lập lần đầu
                boolean first = userRepository.count() == 0;
                if (!first && activeUsers() >= userLimit()) throw new IllegalArgumentException("Gói chỉ cho phép " + userLimit() + " người dùng");
                User u = new User();
                u.setEmail(login);
                u.setUsername(name.isEmpty() ? login : name);
                u.setPassword(passwordEncoder.encode(pw));
                u.setRole(first ? "OWNER" : "MEMBER");
                userRepository.save(u);
                defaultGroups.seedFor(u);
                return "Đã thêm " + login + (first ? " (Chủ)" : "");
            }
            default -> throw new IllegalArgumentException("Lệnh không hỗ trợ: " + type);
        }
    }

    private User target(Map<?, ?> p) {
        Object id = p.get("userId");
        Optional<User> u = Optional.empty();
        if (id != null) {
            try { u = userRepository.findById(Long.parseLong(id.toString())); } catch (NumberFormatException ignored) { }
        }
        if (u.isEmpty() && p.get("login") != null) u = userRepository.findByEmail(text(p.get("login")));
        return u.orElseThrow(() -> new IllegalArgumentException("Không tìm thấy tài khoản trên máy khách"));
    }

    private int userLimit() {
        return license.current().map(DesktopLicense.Claims::userLimit).orElse(0);
    }

    private long activeUsers() {
        return userRepository.findAll().stream().filter(u -> !Boolean.TRUE.equals(u.getDisabled())).count();
    }

    private static String text(Object o) {
        return o == null ? "" : o.toString().trim();
    }
}
