package com.autopost.saas.controller;

import com.autopost.saas.service.ai.AiProviderConfig;
import com.autopost.saas.service.ai.AiProviderResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

/**
 * Nhà cung cấp AI mặc định cho việc chạy nền (bot Telegram, hàng đợi...) — giao diện đồng bộ mỗi khi bấm Lưu
 * ở trang Cấu hình AI. Request từ giao diện tự gửi header X-AI-* nên không phụ thuộc cấu hình này.
 */
@RestController
@RequestMapping("/api/ai")
@RequiredArgsConstructor
public class AiProviderController {

    private static final Set<String> PROVIDERS = Set.of(AiProviderConfig.GEMINI, AiProviderConfig.OPENAI,
            AiProviderConfig.ANTHROPIC, AiProviderConfig.COMPATIBLE);

    private final AiProviderResolver resolver;

    @GetMapping("/provider")
    public ResponseEntity<Map<String, Object>> get() {
        AiProviderConfig c = resolver.serverConfig();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("success", true);
        out.put("provider", c.isGemini() ? AiProviderConfig.GEMINI : c.provider());
        out.put("model", c.model() == null ? "" : c.model());
        out.put("baseUrl", c.baseUrl() == null ? "" : c.baseUrl());
        out.put("hasKey", c.key() != null && !c.key().isBlank());
        return ResponseEntity.ok(out);
    }

    @PostMapping("/provider")
    public ResponseEntity<Map<String, Object>> save(@RequestBody Map<String, Object> body) {
        String provider = str(body.get("provider"));
        provider = provider == null ? AiProviderConfig.GEMINI : provider.toLowerCase();
        if (!PROVIDERS.contains(provider)) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Nhà cung cấp không hợp lệ"));
        }
        try {
            resolver.saveServerConfig(new AiProviderConfig(provider, str(body.get("model")), str(body.get("baseUrl")), str(body.get("key"))));
            return ResponseEntity.ok(Map.of("success", true));
        } catch (Exception e) {
            return ResponseEntity.internalServerError().body(Map.of("success", false, "error", String.valueOf(e.getMessage())));
        }
    }

    private static String str(Object o) {
        return o == null || o.toString().isBlank() ? null : o.toString().trim();
    }
}
