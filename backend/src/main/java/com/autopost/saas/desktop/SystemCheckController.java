package com.autopost.saas.desktop;

import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/** Nút "Kiểm tra hệ thống" trong menu tài khoản: tình trạng máy giống báo cáo gửi về license server. */
@RestController
@RequiredArgsConstructor
public class SystemCheckController {

    private final DesktopHealthReport healthReport;

    @GetMapping("/api/system/check")
    public Map<String, Object> check() {
        return healthReport.build();
    }
}
