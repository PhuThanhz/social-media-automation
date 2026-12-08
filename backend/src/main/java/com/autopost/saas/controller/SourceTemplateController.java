package com.autopost.saas.controller;

import com.autopost.saas.repository.UserRepository;
import com.autopost.saas.service.SourceTemplateService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

/** Xuất / nạp template nguồn (tuyến + nguồn + chủ đề Tin nóng + nhóm FB mặc định). */
@RestController
@RequestMapping("/api/source-template")
@RequiredArgsConstructor
public class SourceTemplateController {

    private final SourceTemplateService templateService;
    private final UserRepository userRepository;

    @GetMapping("/export")
    public Map<String, Object> export(Authentication auth) {
        return templateService.export(auth == null ? null : userRepository.findByEmail(auth.getName()).orElse(null));
    }

    /** Nạp bộ tuyến + nguồn mặc định có sẵn trong app (bổ sung, không xoá gì). */
    @PostMapping("/default")
    public ResponseEntity<?> applyDefault() {
        Map<String, Object> data = templateService.defaultTemplate();
        if (data.isEmpty()) return ResponseEntity.status(404).body(Map.of("success", false, "message", "Không có bộ mặc định"));
        return ResponseEntity.ok(Map.of("success", true, "added", templateService.apply(data)));
    }

    @PostMapping("/import")
    public ResponseEntity<?> importTemplate(@RequestBody Map<String, Object> data) {
        if (!SourceTemplateService.FORMAT.equals(data.get("format"))) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", "File không phải template nguồn PhuSocial"));
        }
        return ResponseEntity.ok(Map.of("success", true, "added", templateService.apply(data)));
    }
}
