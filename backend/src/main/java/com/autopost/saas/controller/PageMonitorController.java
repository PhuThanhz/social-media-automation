package com.autopost.saas.controller;

import org.springframework.format.annotation.DateTimeFormat;
import java.time.LocalDate;
import com.autopost.saas.entity.User;
import com.autopost.saas.repository.UserRepository;
import com.autopost.saas.service.GraphEngagementService;
import com.autopost.saas.service.PageMonitorService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/** Trang "Theo dõi Page": số liệu Facebook (qua token Graph) + hàng đợi hôm nay của từng page. */
@RestController
@RequestMapping("/api/page-monitor")
@RequiredArgsConstructor
public class PageMonitorController {

    private final PageMonitorService pageMonitorService;
    private final UserRepository userRepository;
    private final GraphEngagementService engagement;

    @GetMapping
    public ResponseEntity<Map<String, Object>> overview(@RequestParam(defaultValue = "false") boolean all, @RequestParam(defaultValue = "7") int days,
                                                        @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                                        @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
                                                        Authentication authentication) {
        return ResponseEntity.ok(pageMonitorService.overview(resolveUser(authentication).getId(), all, days, from, to));
    }

    @GetMapping("/detail")
    public ResponseEntity<Map<String, Object>> detail(@RequestParam String key, @RequestParam(defaultValue = "7") int days,
                                                        @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                                        @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
                                                        Authentication authentication) {
        try {
            return ResponseEntity.ok(pageMonitorService.detail(resolveUser(authentication).getId(), key, days, from, to));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", e.getMessage()));
        }
    }

    @GetMapping("/detail/posts")
    public ResponseEntity<Map<String, Object>> detailPosts(@RequestParam String key, Authentication authentication) {
        try {
            return ResponseEntity.ok(pageMonitorService.detailPosts(resolveUser(authentication).getId(), key));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", e.getMessage()));
        }
    }

    /** Lấy số liệu Facebook ngay (chạy nền); số liệu tự cập nhật mỗi 6 giờ. */
    @PostMapping("/refresh")
    public ResponseEntity<Map<String, Object>> refresh() {
        boolean already = pageMonitorService.isCollecting();
        if (!already) pageMonitorService.collectAllAsync();
        return ResponseEntity.ok(Map.of("success", true, "started", !already,
                "message", already ? "Đang cập nhật số liệu, chờ chút" : "Đã bắt đầu cập nhật số liệu"));
    }

    // ------------------------------------------------------------------ Graph: bình luận, bài nổi bật, xoá bài

    @GetMapping("/comments")
    public ResponseEntity<List<Map<String, Object>>> comments(@RequestParam(defaultValue = "false") boolean refresh,
                                                              Authentication authentication) {
        return ResponseEntity.ok(engagement.comments(resolveUser(authentication).getId(), refresh));
    }

    @PostMapping("/comments/reply")
    public ResponseEntity<Map<String, Object>> reply(@RequestBody Map<String, String> body, Authentication authentication) {
        return run(() -> engagement.reply(resolveUser(authentication).getId(), body.get("pageId"), body.get("commentId"), body.get("message")));
    }

    @PostMapping("/comments/hide")
    public ResponseEntity<Map<String, Object>> hide(@RequestBody Map<String, Object> body, Authentication authentication) {
        return run(() -> engagement.hide(resolveUser(authentication).getId(), String.valueOf(body.get("pageId")),
                String.valueOf(body.get("commentId")), !Boolean.FALSE.equals(body.get("hidden"))));
    }

    @GetMapping("/top-posts")
    public ResponseEntity<List<Map<String, Object>>> topPosts(@RequestParam(defaultValue = "7") int days,
                                                              @RequestParam(defaultValue = "false") boolean refresh,
                                                              Authentication authentication) {
        return ResponseEntity.ok(engagement.topPosts(resolveUser(authentication).getId(), days, refresh));
    }

    @DeleteMapping("/posts")
    public ResponseEntity<Map<String, Object>> deletePost(@RequestParam String pageId, @RequestParam String postId,
                                                          Authentication authentication) {
        return run(() -> engagement.deletePost(resolveUser(authentication).getId(), pageId, postId));
    }

    private interface Call {
        Map<String, Object> run() throws Exception;
    }

    private ResponseEntity<Map<String, Object>> run(Call c) {
        try {
            return ResponseEntity.ok(c.run());
        } catch (Exception e) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "message", String.valueOf(e.getMessage())));
        }
    }

    private User resolveUser(Authentication authentication) {
        if (authentication != null && authentication.getName() != null) {
            return userRepository.findByEmail(authentication.getName())
                    .orElseGet(() -> userRepository.findFirstByOrderByIdAsc().orElseThrow());
        }
        return userRepository.findByEmail("admin@gmail.com")
                .orElseGet(() -> userRepository.findFirstByOrderByIdAsc().orElseThrow());
    }
}
