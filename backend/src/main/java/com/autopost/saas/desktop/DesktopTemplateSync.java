package com.autopost.saas.desktop;

import com.autopost.saas.entity.AppSetting;
import com.autopost.saas.repository.AppSettingRepository;
import com.autopost.saas.service.SourceTemplateService;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Bản Desktop: lấy template nguồn mà admin gán cho công ty của key này (trên license server)
 * và nạp vào máy một lần cho mỗi phiên bản template. Admin sửa template → máy khách tự bổ sung phần mới.
 */
@Component
@ConditionalOnProperty(name = "desktop.mode", havingValue = "true")
@RequiredArgsConstructor
@Slf4j
public class DesktopTemplateSync {

    private static final String APPLIED_KEY = "source_template.applied";
    private static final String DEFAULT_KEY = "source_template.default_applied";

    private final DesktopLicense license;
    private final SourceTemplateService templateService;
    private final AppSettingRepository settingRepository;
    private final ObjectMapper objectMapper;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

    @EventListener(ApplicationReadyEvent.class)
    public void onStartup() {
        new Thread(() -> {
            String status = null;
            try { status = String.valueOf(sync().get("status")); } catch (Exception e) { log.warn("[Template] Không đồng bộ được: {}", e.getMessage()); }
            // Công ty chưa có template riêng (hoặc chưa liên lạc được server) → máy mới trống được nạp bộ mặc định một lần
            if (!"APPLIED".equals(status) && !"UP_TO_DATE".equals(status)) applyDefaultOnce();
        }, "template-sync").start();
    }

    private void applyDefaultOnce() {
        try {
            if (settingRepository.existsById(DEFAULT_KEY) || templateService.hasLanes()) return;
            Map<String, Object> data = templateService.defaultTemplate();
            if (data.isEmpty()) return;
            Map<String, Integer> added = templateService.apply(data);
            settingRepository.save(new AppSetting(DEFAULT_KEY, "1"));
            log.info("[Template] Đã nạp bộ nguồn mặc định: {}", added);
        } catch (Exception e) {
            log.warn("[Template] Không nạp được bộ mặc định: {}", e.getMessage());
        }
    }

    @Scheduled(fixedDelay = 6 * 3600 * 1000L, initialDelay = 6 * 3600 * 1000L)
    public void periodic() {
        try { sync(); } catch (Exception e) { log.warn("[Template] Không đồng bộ được: {}", e.getMessage()); }
    }

    /** Trả về kết quả để UI hiển thị; ném lỗi khi không liên lạc được server. */
    @SuppressWarnings("unchecked")
    public synchronized Map<String, Object> sync() throws Exception {
        String server = System.getenv("LICENSE_SERVER_URL");
        String hwid = System.getenv("DESKTOP_HWID");
        var claims = license.current().orElse(null);
        Map<String, Object> out = new LinkedHashMap<>();
        if (server == null || server.isBlank() || hwid == null || claims == null) {
            out.put("status", "UNAVAILABLE");
            return out;
        }
        String body = objectMapper.writeValueAsString(Map.of("licenseKey", claims.key(), "hwid", hwid));
        HttpRequest req = HttpRequest.newBuilder(URI.create(server.replaceAll("/+$", "") + "/api/license/template"))
                .timeout(Duration.ofSeconds(30))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body))
                .build();
        HttpResponse<String> res = http.send(req, HttpResponse.BodyHandlers.ofString());
        if (res.statusCode() == 404) {
            // Server key chưa có API template (chưa cập nhật) → bỏ qua; bản mới không bao giờ trả 404
            out.put("status", "UNSUPPORTED");
            return out;
        }
        if (res.statusCode() != 200) throw new IllegalStateException("License server trả về " + res.statusCode());
        Map<String, Object> reply = objectMapper.readValue(res.body(), Map.class);
        Object raw = reply.get("template");
        if (!(raw instanceof Map<?, ?> tpl)) {
            out.put("status", "NONE");
            return out;
        }
        String marker = tpl.get("id") + ":" + tpl.get("version");
        String applied = settingRepository.findById(APPLIED_KEY).map(AppSetting::getValue).orElse(null);
        out.put("name", tpl.get("name"));
        if (marker.equals(applied)) {
            out.put("status", "UP_TO_DATE");
            return out;
        }
        Object data = tpl.get("data");
        if (data instanceof String s) data = objectMapper.readValue(s, Map.class);
        if (!(data instanceof Map<?, ?> m)) throw new IllegalStateException("Template không hợp lệ");
        Map<String, Integer> added = templateService.apply((Map<String, Object>) m);
        settingRepository.save(new AppSetting(APPLIED_KEY, marker));
        log.info("[Template] Đã nạp template '{}' ({}): {}", tpl.get("name"), marker, added);
        out.put("status", "APPLIED");
        out.put("added", added);
        return out;
    }
}
