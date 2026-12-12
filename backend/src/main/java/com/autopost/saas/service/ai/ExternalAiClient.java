package com.autopost.saas.service.ai;

import com.autopost.saas.util.PooledRestTemplateFactory;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.RestTemplate;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Adapter gọi nhà cung cấp AI khác Gemini. Nhận đúng body dạng Gemini generateContent mà các tính năng
 * đang dựng sẵn (contents/parts gồm text + inlineData ảnh, generationConfig, systemInstruction),
 * chuyển sang định dạng OpenAI Chat Completions hoặc Anthropic Messages, trả về đoạn văn bản trả lời.
 */
@Component
@Slf4j
public class ExternalAiClient {

    public static final String DEFAULT_OPENAI_MODEL = "gpt-5-mini";
    public static final String DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-5-5";

    private final RestTemplate rest = PooledRestTemplateFactory.create(10000, 120000);
    private final ObjectMapper objectMapper = new ObjectMapper();

    public String generate(AiProviderConfig cfg, Map<String, Object> geminiBody) {
        List<String> keys = splitKeys(cfg.key());
        String provider = cfg.provider().toLowerCase();
        if (keys.isEmpty() && !AiProviderConfig.COMPATIBLE.equals(provider)) {
            throw new IllegalStateException("Chưa nhập API key cho " + cfg.label() + " — vào trang Cấu hình AI để nhập.");
        }
        if (keys.isEmpty()) keys = List.of(""); // endpoint nội bộ (Ollama, LM Studio) có thể không cần key
        Prompt p = Prompt.from(geminiBody);
        List<String> failures = new ArrayList<>();
        RuntimeException last = null;
        for (int i = 0; i < keys.size(); i++) {
            String key = keys.get(i);
            try {
                String out = AiProviderConfig.ANTHROPIC.equals(provider) ? callAnthropic(cfg, key, p) : callOpenAi(cfg, key, p);
                if (out != null && !out.isBlank()) {
                    log.info("✅ [AI] {} trả lời (key #{}/{}, model {})", cfg.label(), i + 1, keys.size(), modelOf(cfg));
                    return out.trim();
                }
                failures.add("Key #" + (i + 1) + ": trả về rỗng");
            } catch (HttpStatusCodeException e) {
                int status = e.getStatusCode().value();
                String detail = shortError(e.getResponseBodyAsString());
                failures.add("Key #" + (i + 1) + " HTTP " + status + (detail.isEmpty() ? "" : " " + detail));
                log.warn("⚠️ [AI] {} key #{} HTTP {}: {}", cfg.label(), i + 1, status, detail);
                last = e;
                // 400 (sai model/tham số) thì đổi key cũng vô ích
                if (status == 400 || status == 404) break;
            } catch (RuntimeException e) {
                failures.add("Key #" + (i + 1) + ": " + e.getMessage());
                log.warn("⚠️ [AI] {} key #{} lỗi: {}", cfg.label(), i + 1, e.getMessage());
                last = e;
            }
        }
        throw new IllegalStateException(cfg.label() + " (" + modelOf(cfg) + ") không trả lời được: " + String.join("; ", failures), last);
    }

    // ---------------- OpenAI / endpoint tương thích ----------------

    private String callOpenAi(AiProviderConfig cfg, String key, Prompt p) throws HttpStatusCodeException {
        boolean official = AiProviderConfig.OPENAI.equals(cfg.provider().toLowerCase());
        String base = cfg.baseUrl() != null ? cfg.baseUrl() : (official ? "https://api.openai.com/v1" : null);
        if (base == null) throw new IllegalStateException("Chưa nhập Base URL cho API tương thích OpenAI.");
        base = base.replaceAll("/+$", "");
        String url = base.endsWith("/chat/completions") ? base : base + "/chat/completions";

        List<Map<String, Object>> messages = new ArrayList<>();
        if (p.system != null) messages.add(Map.of("role", "system", "content", p.system));
        Object content;
        if (p.images.isEmpty()) {
            content = p.text;
        } else {
            List<Map<String, Object>> parts = new ArrayList<>();
            parts.add(Map.of("type", "text", "text", p.text));
            for (Image img : p.images) {
                parts.add(Map.of("type", "image_url", "image_url", Map.of("url", "data:" + img.mime + ";base64," + img.data)));
            }
            content = parts;
        }
        messages.add(Map.of("role", "user", "content", content));

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", modelOf(cfg));
        body.put("messages", messages);
        if (official) {
            // Model mới của OpenAI (gpt-5, o-series) chỉ nhận max_completion_tokens và không cho đổi temperature
            if (p.maxTokens != null) body.put("max_completion_tokens", Math.max(p.maxTokens, 4096));
            if (p.json) body.put("response_format", Map.of("type", "json_object"));
        } else {
            if (p.maxTokens != null) body.put("max_tokens", p.maxTokens);
            if (p.temperature != null) body.put("temperature", p.temperature);
        }

        HttpHeaders h = new HttpHeaders();
        h.setContentType(MediaType.APPLICATION_JSON);
        if (!key.isBlank()) h.setBearerAuth(key);
        String res = rest.postForObject(url, new HttpEntity<>(body, h), String.class);
        try {
            JsonNode msg = objectMapper.readTree(res).path("choices").path(0).path("message");
            JsonNode c = msg.path("content");
            if (c.isArray()) {
                StringBuilder sb = new StringBuilder();
                c.forEach(n -> sb.append(n.path("text").asText("")));
                return sb.toString();
            }
            return c.asText("");
        } catch (Exception e) {
            throw new IllegalStateException("Phản hồi không đọc được: " + e.getMessage());
        }
    }

    // ---------------- Anthropic (Claude) ----------------

    private String callAnthropic(AiProviderConfig cfg, String key, Prompt p) throws HttpStatusCodeException {
        String base = cfg.baseUrl() != null ? cfg.baseUrl().replaceAll("/+$", "") : "https://api.anthropic.com";
        String url = base.endsWith("/v1/messages") ? base : base + "/v1/messages";

        List<Map<String, Object>> parts = new ArrayList<>();
        for (Image img : p.images) {
            parts.add(Map.of("type", "image", "source", Map.of("type", "base64", "media_type", img.mime, "data", img.data)));
        }
        String text = p.text;
        if (p.json) text += "\n\nChỉ trả về JSON hợp lệ, không bọc trong ```.";
        parts.add(Map.of("type", "text", "text", text));

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", modelOf(cfg));
        body.put("max_tokens", p.maxTokens != null ? Math.max(p.maxTokens, 1024) : 8192);
        if (p.system != null) body.put("system", p.system);
        body.put("messages", List.of(Map.of("role", "user", "content", parts)));

        HttpHeaders h = new HttpHeaders();
        h.setContentType(MediaType.APPLICATION_JSON);
        h.set("x-api-key", key);
        h.set("anthropic-version", "2023-06-01");
        String res = rest.postForObject(url, new HttpEntity<>(body, h), String.class);
        try {
            StringBuilder sb = new StringBuilder();
            for (JsonNode n : objectMapper.readTree(res).path("content")) {
                if ("text".equals(n.path("type").asText())) sb.append(n.path("text").asText(""));
            }
            return sb.toString();
        } catch (Exception e) {
            throw new IllegalStateException("Phản hồi không đọc được: " + e.getMessage());
        }
    }

    // ---------------- Chuyển body Gemini → prompt chung ----------------

    private record Image(String mime, String data) {}

    private static final class Prompt {
        String system;
        String text = "";
        final List<Image> images = new ArrayList<>();
        boolean json;
        Double temperature;
        Integer maxTokens;

        @SuppressWarnings("unchecked")
        static Prompt from(Map<String, Object> body) {
            Prompt p = new Prompt();
            StringBuilder sb = new StringBuilder();
            Object contents = body.get("contents");
            if (contents instanceof List<?> list) {
                for (Object c : list) {
                    if (!(c instanceof Map<?, ?> cm)) continue;
                    collectParts(cm.get("parts"), sb, p.images);
                }
            }
            p.text = sb.toString().trim();
            Object sys = body.containsKey("systemInstruction") ? body.get("systemInstruction") : body.get("system_instruction");
            if (sys instanceof Map<?, ?> sm) {
                StringBuilder ss = new StringBuilder();
                collectParts(sm.get("parts"), ss, new ArrayList<>());
                if (!ss.toString().isBlank()) p.system = ss.toString().trim();
            }
            Object gc = body.get("generationConfig");
            if (gc instanceof Map<?, ?> g) {
                Object mime = g.get("responseMimeType");
                p.json = mime != null && mime.toString().contains("json");
                if (g.get("temperature") instanceof Number n) p.temperature = n.doubleValue();
                if (g.get("maxOutputTokens") instanceof Number n) p.maxTokens = n.intValue();
            }
            return p;
        }

        private static void collectParts(Object parts, StringBuilder sb, List<Image> images) {
            if (!(parts instanceof List<?> pl)) return;
            for (Object part : pl) {
                if (!(part instanceof Map<?, ?> pm)) continue;
                if (pm.get("text") != null) {
                    if (sb.length() > 0) sb.append("\n\n");
                    sb.append(pm.get("text"));
                }
                Object inline = pm.containsKey("inlineData") ? pm.get("inlineData") : pm.get("inline_data");
                if (inline instanceof Map<?, ?> im && im.get("data") != null) {
                    Object mime = im.containsKey("mimeType") ? im.get("mimeType") : im.get("mime_type");
                    images.add(new Image(mime == null ? "image/jpeg" : mime.toString(), im.get("data").toString()));
                }
            }
        }
    }

    // ---------------- tiện ích ----------------

    public static String modelOf(AiProviderConfig cfg) {
        if (cfg.model() != null && !cfg.model().isBlank()) return cfg.model().trim();
        return switch (cfg.provider().toLowerCase()) {
            case AiProviderConfig.ANTHROPIC -> DEFAULT_ANTHROPIC_MODEL;
            case AiProviderConfig.OPENAI -> DEFAULT_OPENAI_MODEL;
            default -> throw new IllegalStateException("Chưa nhập tên model cho API tương thích OpenAI.");
        };
    }

    private static List<String> splitKeys(String raw) {
        if (raw == null || raw.isBlank()) return List.of();
        return Arrays.stream(raw.split("[,\n\r;\\s]+")).map(String::trim).filter(s -> !s.isEmpty()).distinct().toList();
    }

    private String shortError(String body) {
        if (body == null || body.isBlank()) return "";
        try {
            JsonNode n = objectMapper.readTree(body);
            String m = n.path("error").path("message").asText("");
            if (m.isEmpty()) m = n.path("error").asText("");
            if (m.isEmpty()) m = n.path("message").asText("");
            if (!m.isEmpty()) return m.length() > 200 ? m.substring(0, 200) : m;
        } catch (Exception ignored) {}
        return body.length() > 200 ? body.substring(0, 200) : body;
    }
}
