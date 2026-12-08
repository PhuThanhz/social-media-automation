package com.autopost.saas.service;

import com.autopost.saas.entity.AppSetting;
import com.autopost.saas.repository.AppSettingRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

import java.util.Map;

/**
 * Bản web/máy chủ: máy mới chưa có tuyến content nào → nạp bộ tuyến + nguồn mặc định một lần lúc khởi động
 * (bản Desktop đã làm việc này trong DesktopTemplateSync, sau khi thử template của công ty).
 */
@Component
@ConditionalOnProperty(name = "desktop.mode", havingValue = "false", matchIfMissing = true)
@RequiredArgsConstructor
@Slf4j
public class DefaultSourceTemplateBootstrap {

    private static final String DEFAULT_KEY = "source_template.default_applied";

    private final SourceTemplateService templateService;
    private final AppSettingRepository settingRepository;

    @EventListener(ApplicationReadyEvent.class)
    public void applyDefaultOnce() {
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
}
