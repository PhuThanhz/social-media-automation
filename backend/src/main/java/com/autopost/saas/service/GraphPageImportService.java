package com.autopost.saas.service;

import com.autopost.saas.entity.AppSetting;
import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.entity.User;
import com.autopost.saas.repository.AppSettingRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Kết nối hàng loạt Fanpage qua Graph API: dán 1 User Access Token của tài khoản quản trị (hoặc System User của
 * Business Manager) → đọc /me/accounts → tạo / gia hạn kết nối PAGE_TOKEN cho từng page được chọn.
 * Token page chỉ giữ ở backend (phiên xem trước 20 phút), không gửi ra giao diện.
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class GraphPageImportService {

    public static final String KEY_APP_ID = "facebook_app_id";
    public static final String KEY_APP_SECRET = "facebook_app_secret";
    private static final long SESSION_MS = 20 * 60_000L;

    @Value("${facebook.graph-api.version:v20.0}")
    private String graphApiVersion;

    private final SocialAccountService socialAccountService;
    private final AppSettingRepository settings;
    private final ObjectMapper mapper = new ObjectMapper();
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

    private record PageToken(String id, String name, String token) {}
    private record Session(long createdAt, Long userId, Map<String, PageToken> pages, String tokenNote) {}
    private final Map<String, Session> sessions = new ConcurrentHashMap<>();

    /** Đọc danh sách page từ token; trả về page + trạng thái so với kết nối đang có (không kèm token). */
    public Map<String, Object> preview(User user, String userToken, String appId, String appSecret) throws Exception {
        if (userToken == null || userToken.isBlank()) throw new IllegalArgumentException("Chưa dán token");
        String token = userToken.trim();
        sessions.values().removeIf(s -> System.currentTimeMillis() - s.createdAt() > SESSION_MS);

        // App ID/Secret: lưu lại để lần sau không phải nhập; dùng để đổi token ngắn hạn → dài hạn (60 ngày)
        if (notBlank(appId) && notBlank(appSecret)) {
            settings.save(new AppSetting(KEY_APP_ID, appId.trim()));
            settings.save(new AppSetting(KEY_APP_SECRET, appSecret.trim()));
        }
        String id = notBlank(appId) ? appId.trim() : setting(KEY_APP_ID);
        String secret = notBlank(appSecret) ? appSecret.trim() : setting(KEY_APP_SECRET);
        boolean exchanged = false;
        if (notBlank(id) && notBlank(secret)) {
            try {
                JsonNode ex = get("/oauth/access_token?grant_type=fb_exchange_token&client_id=" + enc(id)
                        + "&client_secret=" + enc(secret) + "&fb_exchange_token=" + enc(token));
                if (ex.hasNonNull("access_token")) { token = ex.get("access_token").asText(); exchanged = true; }
            } catch (Exception e) {
                log.warn("[GraphImport] Không đổi được token dài hạn: {}", e.getMessage());
            }
        }

        // Hạn của token người dùng → page token lấy từ token dài hạn sẽ không hết hạn
        String tokenNote;
        JsonNode dbg = safeGet("/debug_token?input_token=" + enc(token) + "&access_token=" + enc(token));
        long exp = dbg == null ? -1 : dbg.path("data").path("expires_at").asLong(-1);
        String type = dbg == null ? "" : dbg.path("data").path("type").asText("");
        if ("PAGE".equals(type)) throw new IllegalArgumentException("Đây là token của 1 page — hãy dán token của tài khoản người dùng / System User quản trị các page");
        if (exp == 0) tokenNote = "LONG";
        else if (exp > 0 && exp - System.currentTimeMillis() / 1000 > 7 * 86400) tokenNote = "LONG";
        else tokenNote = "SHORT";
        if (exchanged) tokenNote = "LONG";

        Map<String, PageToken> tokens = new LinkedHashMap<>();
        List<Map<String, Object>> rows = new ArrayList<>();
        List<SocialAccount> mine = socialAccountService.getAccountsByUserId(user.getId());
        String next = "/me/accounts?fields=id,name,access_token,category,tasks,fan_count,picture.type(square)%7Burl%7D&limit=100&access_token=" + enc(token);
        int guard = 0;
        while (next != null && guard++ < 20) {
            JsonNode res = next.startsWith("http") ? getAbs(next) : get(next);
            for (JsonNode p : res.path("data")) {
                String pid = p.path("id").asText();
                if (pid.isBlank() || !p.hasNonNull("access_token")) continue;
                tokens.put(pid, new PageToken(pid, p.path("name").asText(), p.get("access_token").asText()));
                Set<String> tasks = new HashSet<>();
                p.path("tasks").forEach(t -> tasks.add(t.asText()));
                SocialAccount ex = existingFor(mine, pid);
                Map<String, Object> r = new LinkedHashMap<>();
                r.put("pageId", pid);
                r.put("name", p.path("name").asText());
                r.put("category", p.path("category").asText(""));
                r.put("fans", p.path("fan_count").asLong(0));
                r.put("avatar", p.path("picture").path("data").path("url").asText(""));
                r.put("canPost", tasks.isEmpty() || tasks.contains("CREATE_CONTENT"));
                r.put("status", ex == null ? "NEW" : "PAGE_TOKEN".equals(ex.getAccountType()) ? "TOKEN" : "COOKIE");
                if (ex != null) r.put("connectionId", ex.getId());
                rows.add(r);
            }
            next = res.path("paging").hasNonNull("next") ? res.path("paging").path("next").asText() : null;
        }
        if (rows.isEmpty()) throw new IllegalArgumentException("Token không quản trị page nào (hoặc thiếu quyền pages_show_list / pages_manage_posts)");

        String sid = UUID.randomUUID().toString();
        sessions.put(sid, new Session(System.currentTimeMillis(), user.getId(), tokens, tokenNote));
        return Map.of("success", true, "sessionId", sid, "pages", rows, "tokenLife", tokenNote, "exchanged", exchanged);
    }

    /** Tạo / gia hạn kết nối cho các page đã chọn. convertPageIds = page đang đăng bằng cookie được phép chuyển sang Graph API. */
    public Map<String, Object> importPages(User user, String sessionId, Collection<String> pageIds, Collection<String> convertPageIds) {
        Session s = sessions.get(sessionId);
        if (s == null || !Objects.equals(s.userId(), user.getId()) || System.currentTimeMillis() - s.createdAt() > SESSION_MS) {
            throw new IllegalArgumentException("Phiên đã hết hạn — dán lại token và đọc danh sách page lần nữa");
        }
        Set<String> convert = convertPageIds == null ? Set.of() : new HashSet<>(convertPageIds);
        List<SocialAccount> mine = socialAccountService.getAccountsByUserId(user.getId());
        int added = 0, renewed = 0, converted = 0, skipped = 0;
        List<String> errors = new ArrayList<>();
        for (String pid : pageIds) {
            PageToken pt = s.pages().get(pid);
            if (pt == null) continue;
            try {
                LocalDateTime[] exp = new LocalDateTime[1];
                String status = tokenStatus(pt.token(), exp);
                SocialAccount ex = existingFor(mine, pid);
                if (ex != null && !"PAGE_TOKEN".equals(ex.getAccountType()) && !convert.contains(pid)) { skipped++; continue; }
                SocialAccount acc = ex;
                if (acc == null) {
                    acc = new SocialAccount();
                    acc.setUser(user);
                    acc.setPlatform("FACEBOOK_PAGE");
                    acc.setPlatformAccountId(pid);
                    added++;
                } else if ("PAGE_TOKEN".equals(acc.getAccountType())) {
                    renewed++;
                } else {
                    converted++;
                }
                acc.setAccountType("PAGE_TOKEN");
                acc.setAccessToken(pt.token());
                if (notBlank(pt.name())) acc.setPageName(pt.name());
                acc.setTokenStatus(status);
                acc.setTokenExpiresAt(exp[0]);
                acc.setTokenCheckedAt(LocalDateTime.now());
                socialAccountService.saveAccount(acc);
            } catch (Exception e) {
                errors.add(pt.name() + ": " + e.getMessage());
            }
        }
        return Map.of("success", true, "added", added, "renewed", renewed, "converted", converted,
                "skipped", skipped, "errors", errors);
    }

    /** Page có thể có nhiều kết nối (nhiều nick cùng quản trị) → ưu tiên kết nối PAGE_TOKEN sẵn có. */
    private static SocialAccount existingFor(List<SocialAccount> mine, String pid) {
        SocialAccount first = null;
        for (SocialAccount a : mine) {
            if (!pid.equals(a.getPlatformAccountId())) continue;
            if ("PAGE_TOKEN".equals(a.getAccountType())) return a;
            if (first == null) first = a;
        }
        return first;
    }

    public boolean hasAppCredentials() {
        return notBlank(setting(KEY_APP_ID)) && notBlank(setting(KEY_APP_SECRET));
    }

    private String tokenStatus(String pageToken, LocalDateTime[] expOut) {
        JsonNode d = safeGet("/debug_token?input_token=" + enc(pageToken) + "&access_token=" + enc(pageToken));
        if (d == null) return "UNKNOWN";
        JsonNode data = d.path("data");
        if (!data.path("is_valid").asBoolean(true)) return "EXPIRED";
        long e = data.path("expires_at").asLong(0);
        if (e == 0) return "OK";
        expOut[0] = LocalDateTime.ofEpochSecond(e, 0, ZoneOffset.UTC);
        if (expOut[0].isBefore(LocalDateTime.now())) return "EXPIRED";
        return expOut[0].isBefore(LocalDateTime.now().plusDays(3)) ? "EXPIRING_SOON" : "OK";
    }

    private JsonNode get(String path) throws Exception {
        return getAbs("https://graph.facebook.com/" + graphApiVersion + path);
    }

    private JsonNode getAbs(String url) throws Exception {
        HttpResponse<String> res = http.send(HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(25)).GET().build(),
                HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        JsonNode n = mapper.readTree(res.body());
        if (n.has("error")) {
            JsonNode err = n.get("error");
            int code = err.path("code").asInt();
            String msg = code == 190 ? "Token không hợp lệ hoặc đã hết hạn" : err.path("message").asText("Lỗi Graph API");
            throw new IllegalArgumentException(msg);
        }
        return n;
    }

    private JsonNode safeGet(String path) {
        try { return get(path); } catch (Exception e) { return null; }
    }

    private String setting(String key) {
        return settings.findById(key).map(AppSetting::getValue).orElse(null);
    }

    private static boolean notBlank(String s) { return s != null && !s.isBlank(); }
    private static String enc(String s) { return URLEncoder.encode(s, StandardCharsets.UTF_8); }
}
