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

    @Value("${facebook.graph-api.version:v24.0}")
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
        boolean exchanged = false, exchangeFailed = false;
        if (notBlank(id) && notBlank(secret)) {
            try {
                JsonNode ex = get("/oauth/access_token?grant_type=fb_exchange_token&client_id=" + enc(id)
                        + "&client_secret=" + enc(secret) + "&fb_exchange_token=" + enc(token));
                if (ex.hasNonNull("access_token")) { token = ex.get("access_token").asText(); exchanged = true; }
            } catch (Exception e) {
                exchangeFailed = true;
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
                SocialAccount tokenAcc = tokenConnectionFor(mine, pid);
                List<SocialAccount> cookieAccs = cookieConnectionsFor(mine, pid, p.path("name").asText());
                Map<String, Object> r = new LinkedHashMap<>();
                r.put("pageId", pid);
                r.put("name", p.path("name").asText());
                r.put("category", p.path("category").asText(""));
                r.put("fans", p.path("fan_count").asLong(0));
                r.put("avatar", p.path("picture").path("data").path("url").asText(""));
                r.put("canPost", tasks.isEmpty() || tasks.contains("CREATE_CONTENT"));
                // NEW = chưa có gì · TOKEN = đã có token · COOKIE = đang đăng cookie (thêm token sẽ đứng cạnh)
                r.put("status", tokenAcc != null ? "TOKEN" : cookieAccs.isEmpty() ? "NEW" : "COOKIE");
                r.put("hasCookie", !cookieAccs.isEmpty());
                r.put("graphPosting", cookieAccs.stream().anyMatch(c -> Boolean.TRUE.equals(c.getGraphPosting())));
                if (tokenAcc != null) {
                    r.put("connectionId", tokenAcc.getId());
                    r.put("tokenExpired", "EXPIRED".equalsIgnoreCase(tokenAcc.getTokenStatus()));
                }
                rows.add(r);
            }
            next = res.path("paging").hasNonNull("next") ? res.path("paging").path("next").asText() : null;
        }
        if (rows.isEmpty()) throw new IllegalArgumentException("Token này không thấy Trang nào. Hãy tạo lại token, tick quyền pages_show_list và chọn các Trang khi Facebook hỏi");

        String sid = UUID.randomUUID().toString();
        sessions.put(sid, new Session(System.currentTimeMillis(), user.getId(), tokens, tokenNote));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("success", true);
        out.put("sessionId", sid);
        out.put("pages", rows);
        out.put("tokenLife", tokenNote);
        out.put("exchanged", exchanged);
        out.put("exchangeFailed", exchangeFailed);
        out.put("scopes", scopesOf(dbg));
        JsonNode me = safeGet("/me?fields=name&access_token=" + enc(token));
        out.put("ownerName", me == null ? null : me.path("name").asText(null));
        out.put("missingPages", connectedButMissing(mine, tokens.keySet()));
        return out;
    }

    /** Các quyền token đã được cấp; null = Facebook không cho biết (khác với danh sách rỗng). */
    static List<String> scopesOf(JsonNode debugToken) {
        JsonNode scopes = debugToken == null ? null : debugToken.path("data").path("scopes");
        if (scopes == null || !scopes.isArray()) return null;
        List<String> out = new ArrayList<>();
        scopes.forEach(s -> out.add(s.asText()));
        return out;
    }

    /** Page từng nối Graph API nhưng không có trong token này: quên tick, hoặc nick tạo token không quản lý. */
    static List<String> connectedButMissing(List<SocialAccount> mine, Set<String> tokenPageIds) {
        return mine.stream().filter(a -> "PAGE_TOKEN".equals(a.getAccountType()))
                .filter(a -> a.getPlatformAccountId() != null && !tokenPageIds.contains(a.getPlatformAccountId().trim()))
                .map(a -> a.getPageName() == null ? a.getPlatformAccountId() : a.getPageName().replace(" (Graph API)", "").trim())
                .distinct().sorted().toList();
    }

    /** App ID không phải bí mật: hiện ra để người dùng biết đang dùng app nào. App Secret không bao giờ trả về. */
    public String savedAppId() {
        return setting(KEY_APP_ID);
    }

    /**
     * Tạo / gia hạn kết nối PAGE_TOKEN cho các page đã chọn. Page đang đăng bằng cookie KHÔNG bị ghi đè:
     * token được lưu thành 1 kết nối riêng đứng cạnh, cookie giữ nguyên (đăng nhóm, dự phòng).
     * switchOffPageIds = page người dùng vừa tắt công tắc đó, quay lại đăng tường bằng cookie.
     * switchPageIds = page bật luôn "đăng tường page qua Graph API" trên kết nối cookie của nó.
     */
    public Map<String, Object> importPages(User user, String sessionId, Collection<String> pageIds, Collection<String> switchPageIds,
                                           Collection<String> switchOffPageIds) {
        Session s = sessions.get(sessionId);
        if (s == null || !Objects.equals(s.userId(), user.getId()) || System.currentTimeMillis() - s.createdAt() > SESSION_MS) {
            throw new IllegalArgumentException("Phiên đã hết hạn — dán lại token và đọc danh sách page lần nữa");
        }
        Set<String> switchOn = switchPageIds == null ? Set.of() : new HashSet<>(switchPageIds);
        Set<String> switchOff = switchOffPageIds == null ? Set.of() : new HashSet<>(switchOffPageIds);
        List<SocialAccount> mine = socialAccountService.getAccountsByUserId(user.getId());
        int added = 0, renewed = 0, switched = 0;
        List<String> errors = new ArrayList<>();
        for (String pid : pageIds) {
            PageToken pt = s.pages().get(pid);
            if (pt == null) continue;
            try {
                LocalDateTime[] exp = new LocalDateTime[1];
                String status = tokenStatus(pt.token(), exp);
                SocialAccount acc = tokenConnectionFor(mine, pid);
                List<SocialAccount> cookies = cookieConnectionsFor(mine, pid, pt.name());
                if (acc == null) {
                    acc = new SocialAccount();
                    acc.setUser(user);
                    acc.setPlatform("FACEBOOK_PAGE");
                    acc.setPlatformAccountId(pid);
                    acc.setAccountType("PAGE_TOKEN");
                    added++;
                } else {
                    renewed++;
                }
                acc.setAccessToken(pt.token());
                if (notBlank(pt.name())) acc.setPageName(cookies.isEmpty() ? pt.name() : pt.name() + " (Graph API)");
                acc.setTokenStatus(status);
                acc.setTokenExpiresAt(exp[0]);
                acc.setTokenCheckedAt(LocalDateTime.now());
                socialAccountService.saveWithoutMerge(acc);
                // Ghi nhớ ID Graph lên kết nối cookie khi ID khác nhau → lần sau khớp chắc chắn, đăng đúng page
                for (SocialAccount c : cookies) {
                    if (!pid.equals(c.getPlatformAccountId()) && !pid.equals(c.getGraphPageId())) {
                        c.setGraphPageId(pid);
                        socialAccountService.saveWithoutMerge(c);
                    }
                }
                if (switchOn.contains(pid) && !"EXPIRED".equals(status)) {
                    for (SocialAccount c : cookies) {
                        if (!Boolean.TRUE.equals(c.getGraphPosting())) {
                            socialAccountService.setGraphPosting(user.getId(), c.getId(), true);
                        }
                    }
                    if (!cookies.isEmpty()) switched++;
                } else if (switchOff.contains(pid)) {
                    for (SocialAccount c : cookies) {
                        if (Boolean.TRUE.equals(c.getGraphPosting())) socialAccountService.setGraphPosting(user.getId(), c.getId(), false);
                    }
                }
            } catch (Exception e) {
                errors.add(pt.name() + ": " + e.getMessage());
            }
        }
        return Map.of("success", true, "added", added, "renewed", renewed, "switched", switched, "errors", errors);
    }

    private static SocialAccount tokenConnectionFor(List<SocialAccount> mine, String pid) {
        for (SocialAccount a : mine) {
            if (pid.equals(a.getPlatformAccountId()) && "PAGE_TOKEN".equals(a.getAccountType())) return a;
        }
        return null;
    }

    /**
     * Kết nối cookie của cùng page. Page "trải nghiệm mới" có ID profile (6159…) khác ID Graph (12770…), nên
     * khớp theo: ID trùng → graphPageId đã lưu → tên page trùng (không phân biệt hoa thường).
     */
    private static List<SocialAccount> cookieConnectionsFor(List<SocialAccount> mine, String pid, String name) {
        List<SocialAccount> byId = new ArrayList<>(), byName = new ArrayList<>();
        String n = name == null ? "" : name.trim().toLowerCase(Locale.ROOT);
        for (SocialAccount a : mine) {
            if (!"PERSONAL_COOKIE".equals(a.getAccountType()) || !"FACEBOOK_PAGE".equals(a.getPlatform())) continue;
            if (pid.equals(a.getPlatformAccountId()) || pid.equals(a.getGraphPageId())) byId.add(a);
            else if (!n.isEmpty() && a.getPageName() != null && a.getPageName().trim().toLowerCase(Locale.ROOT).equals(n)
                    && (a.getGraphPageId() == null || a.getGraphPageId().isBlank())) byName.add(a);
        }
        if (!byId.isEmpty()) return byId;
        // Tên trùng ở 2+ page khác nhau (VD 2 page "Làm Phước Hai") → không đoán, để người dùng tự xử lý
        long distinctPages = byName.stream().map(SocialAccount::getPlatformAccountId).distinct().count();
        return distinctPages == 1 ? byName : new ArrayList<>();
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
