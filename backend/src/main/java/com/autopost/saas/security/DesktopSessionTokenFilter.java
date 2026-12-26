package com.autopost.saas.security;

import com.autopost.saas.entity.User;
import com.autopost.saas.util.LocalServices;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;
import java.util.Optional;
import java.util.function.Function;
import java.util.regex.Pattern;

/**
 * Bản Desktop: chỉ app Tauri (và Worker do app khởi động) biết token phiên ngẫu nhiên.
 * Request thiếu token bị từ chối, kể cả curl từ chính máy đó hay trang web lạ gọi vào 127.0.0.1.
 * Không đăng ký khi không có DESKTOP_SESSION_TOKEN (dev/server giữ nguyên hành vi cũ).
 */
public class DesktopSessionTokenFilter extends OncePerRequestFilter {

    /** Request do worker gửi (token worker) → được bỏ qua bước đăng nhập người dùng */
    public static final String WORKER_ATTR = "desktop.worker";

    /** Token của extension Chrome đã ghép nối; chỉ mở các API trong EXTENSION_ROUTES, chạy với người dùng đã ghép */
    public static final String EXTENSION_HEADER = "X-Extension-Token";

    /** Không có GET /api/connections: API đó trả cookie của mọi nick */
    private static final Pattern EXTENSION_ROUTES = Pattern.compile(
            "(GET|DELETE) /api/desktop/extension/me"
                    + "|GET /api/desktop/extension/pages"
                    + "|GET /api/queue/counts"
                    + "|GET /api/content-lanes"
                    + "|GET /api/viral-sources/telegram-items"
                    + "|POST /api/viral-sources/telegram-import"
                    + "|POST /api/threads/ai-rewrite"
                    + "|POST /api/threads/accounts/sync-cookie"
                    + "|POST /api/connections/sync-fb-cookie"
                    + "|POST /api/connections/\\d+/(scan|import)-managed-pages");
    private static final String PAIR_PATH = "/api/desktop/extension/pair";

    private final byte[] expected;
    private final byte[] workerToken;
    private final Function<String, Optional<User>> extensionAuth;

    public DesktopSessionTokenFilter(String token, String workerToken, Function<String, Optional<User>> extensionAuth) {
        this.extensionAuth = extensionAuth;
        this.expected = token.getBytes(StandardCharsets.UTF_8);
        this.workerToken = workerToken == null ? null : workerToken.getBytes(StandardCharsets.UTF_8);
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getRequestURI();
        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) return true;
        // <img>/<video> không gửi được header → file tĩnh trong uploads/ và health check được miễn
        // Extension chưa có token; controller tự kiểm tra Origin + mã ghép nối
        if ("POST".equalsIgnoreCase(request.getMethod()) && PAIR_PATH.equals(path)) return true;
        boolean isGet = "GET".equalsIgnoreCase(request.getMethod()) || "HEAD".equalsIgnoreCase(request.getMethod());
        return isGet && (path.startsWith("/uploads/") || path.equals("/actuator/health"));
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String extensionToken = request.getHeader(EXTENSION_HEADER);
        if (extensionToken != null) {
            handleExtension(extensionToken, request, response, chain);
            return;
        }
        String token = request.getHeader(LocalServices.SESSION_HEADER);
        if (token == null) token = request.getParameter("st");
        byte[] given = token == null ? null : token.getBytes(StandardCharsets.UTF_8);
        if (given != null && workerToken != null && MessageDigest.isEqual(workerToken, given)) {
            request.setAttribute(WORKER_ATTR, Boolean.TRUE);
            chain.doFilter(request, response);
            return;
        }
        if (given == null || !MessageDigest.isEqual(expected, given)) {
            reject(response, 401, "{\"error\":\"SESSION_TOKEN_REQUIRED\"}");
            return;
        }
        chain.doFilter(request, response);
    }

    private void handleExtension(String token, HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        User user = extensionAuth.apply(token).orElse(null);
        if (user == null) {
            reject(response, 401, "{\"error\":\"EXTENSION_NOT_PAIRED\",\"message\":\"Extension chưa ghép nối hoặc đã bị ngắt\"}");
            return;
        }
        if (!EXTENSION_ROUTES.matcher(request.getMethod() + " " + request.getRequestURI()).matches()) {
            reject(response, 403, "{\"error\":\"EXTENSION_NOT_ALLOWED\",\"message\":\"Extension không được dùng chức năng này\"}");
            return;
        }
        SecurityContext context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(new UsernamePasswordAuthenticationToken(
                user.getEmail(), null, List.of(new SimpleGrantedAuthority("ROLE_USER"))));
        SecurityContextHolder.setContext(context);
        chain.doFilter(request, response);
    }

    private static void reject(HttpServletResponse response, int status, String body) throws IOException {
        response.setStatus(status);
        response.setContentType("application/json;charset=UTF-8");
        response.getWriter().write(body);
    }
}
