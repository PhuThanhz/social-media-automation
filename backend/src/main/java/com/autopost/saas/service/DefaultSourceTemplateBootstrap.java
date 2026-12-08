package com.autopost.saas.service;

import com.autopost.saas.repository.AppSettingRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

import java.util.Map;

/**
 * Bản web/máy chủ: lúc khởi động bổ sung đủ tuyến + nguồn mặc định (mỗi phiên bản bộ mặc định một lần).
 * Bản Desktop làm việc này trong DesktopTemplateSync.
 */
@Component
@ConditionalOnProperty(name = "desktop.mode", havingValue = "false", matchIfMissing = true)
@RequiredArgsConstructor
@Slf4j
public class DefaultSourceTemplateBootstrap {

    private final SourceTemplateService templateService;
    private final AppSettingRepository settingRepository;

    @EventListener(ApplicationReadyEvent.class)
    public void applyDefaultOnce() {
        try {
            Map<String, Integer> added = templateService.ensureDefaultTemplate(settingRepository);
            if (added != null) log.info("[Template] Đã bổ sung bộ nguồn mặc định: {}", added);
        } catch (Exception e) {
            log.warn("[Template] Không nạp được bộ mặc định: {}", e.getMessage());
        }
    }
}
