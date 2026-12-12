package com.autopost.saas.service.ai;

import com.autopost.saas.entity.AppSetting;
import com.autopost.saas.repository.AppSettingRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.RequestAttributes;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Chọn nhà cung cấp AI cho lần gọi hiện tại:
 * 1) Request từ giao diện: header X-AI-Provider / X-AI-Model / X-AI-Base-Url / X-AI-Key (axios gắn sẵn).
 * 2) Việc chạy nền (bot Telegram, hàng đợi...): cấu hình đã lưu ở app_settings (khoá {@link #SETTING_KEY}).
 * Không có gì → Gemini như cũ.
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class AiProviderResolver {

    /** Khoá bí mật — không đọc/ghi được qua /api/settings chung (xem SettingController.isProtected). */
    public static final String SETTING_KEY = "aiprovider.config";

    private final AppSettingRepository settingRepository;
    private final ObjectMapper objectMapper = new ObjectMapper();

    private volatile AiProviderConfig cachedServerConfig;
    private volatile long cachedAt;

    /** Cấu hình hiệu lực cho lần gọi này (luôn khác null; provider=gemini khi không chọn gì khác). */
    public AiProviderConfig resolve() {
        HttpServletRequest req = currentRequest();
        if (req != null) {
            String provider = trim(req.getHeader("X-AI-Provider"));
            if (provider != null) {
                return new AiProviderConfig(provider.toLowerCase(), trim(req.getHeader("X-AI-Model")),
                        trim(req.getHeader("X-AI-Base-Url")), trim(req.getHeader("X-AI-Key")));
            }
        }
        return serverConfig();
    }

    /** Cấu hình lưu ở server (cache 30s để không đọc DB mỗi lần gọi AI). */
    public AiProviderConfig serverConfig() {
        AiProviderConfig c = cachedServerConfig;
        if (c != null && System.currentTimeMillis() - cachedAt < 30_000) return c;
        c = new AiProviderConfig(AiProviderConfig.GEMINI, null, null, null);
        try {
            String raw = settingRepository.findById(SETTING_KEY).map(AppSetting::getValue).orElse(null);
            if (raw != null && !raw.isBlank()) {
                JsonNode n = objectMapper.readTree(raw);
                c = new AiProviderConfig(text(n, "provider", AiProviderConfig.GEMINI), text(n, "model", null),
                        text(n, "baseUrl", null), text(n, "key", null));
            }
        } catch (Exception e) {
            log.warn("[AI] Không đọc được cấu hình nhà cung cấp AI: {}", e.getMessage());
        }
        cachedServerConfig = c;
        cachedAt = System.currentTimeMillis();
        return c;
    }

    public void saveServerConfig(AiProviderConfig c) throws Exception {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("provider", c.provider() == null ? AiProviderConfig.GEMINI : c.provider().toLowerCase());
        m.put("model", c.model());
        m.put("baseUrl", c.baseUrl());
        m.put("key", c.key());
        settingRepository.save(new AppSetting(SETTING_KEY, objectMapper.writeValueAsString(m)));
        cachedServerConfig = null;
    }

    private static HttpServletRequest currentRequest() {
        RequestAttributes attrs = RequestContextHolder.getRequestAttributes();
        return attrs instanceof ServletRequestAttributes sra ? sra.getRequest() : null;
    }

    private static String text(JsonNode n, String field, String def) {
        String v = n.path(field).asText("");
        return v.isBlank() ? def : v.trim();
    }

    private static String trim(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }
}
