package com.autopost.saas.controller;

import com.autopost.saas.entity.ContentArticle;
import com.autopost.saas.entity.ContentTopic;
import com.autopost.saas.repository.ContentArticleRepository;
import com.autopost.saas.repository.ContentTopicRepository;
import com.autopost.saas.service.ContentHubService;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.*;

/** API "Kho Tin Tự Động": chủ đề nội dung, bộ chủ đề mẫu, quét bài và hộp bài chờ duyệt. */
@RestController
@RequestMapping("/api/content-hub")
@CrossOrigin(originPatterns = "*")
@RequiredArgsConstructor
public class ContentHubController {

    private final ContentTopicRepository topicRepository;
    private final ContentArticleRepository articleRepository;
    private final ContentHubService contentHubService;

    /** 34 tỉnh, thành phố sau sắp xếp đơn vị hành chính (hiệu lực 01/07/2025). */
    static final List<String> PROVINCES_34 = List.of(
            "Hà Nội", "Huế", "Lai Châu", "Điện Biên", "Sơn La", "Lạng Sơn", "Quảng Ninh", "Thanh Hóa",
            "Nghệ An", "Hà Tĩnh", "Cao Bằng", "Tuyên Quang", "Lào Cai", "Thái Nguyên", "Phú Thọ", "Bắc Ninh",
            "Hưng Yên", "Hải Phòng", "Ninh Bình", "Quảng Trị", "Đà Nẵng", "Quảng Ngãi", "Gia Lai", "Khánh Hòa",
            "Lâm Đồng", "Đắk Lắk", "TP Hồ Chí Minh", "Đồng Nai", "Tây Ninh", "Cần Thơ", "Vĩnh Long",
            "Đồng Tháp", "Cà Mau", "An Giang");

    // ───────────── Chủ đề ─────────────
    @GetMapping("/topics")
    public List<Map<String, Object>> topics() {
        List<Map<String, Object>> out = new ArrayList<>();
        for (ContentTopic t : topicRepository.findAllByOrderByGroupNameAscNameAsc()) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", t.getId());
            m.put("name", t.getName());
            m.put("groupName", t.getGroupName());
            m.put("keywords", t.getKeywords());
            m.put("feedUrls", t.getFeedUrls());
            m.put("targetPageIds", t.getTargetPageIds());
            m.put("autoScan", !Boolean.FALSE.equals(t.getAutoScan()));
            m.put("lastScannedAt", t.getLastScannedAt());
            m.put("lastScanStatus", t.getLastScanStatus());
            m.put("lastScanError", t.getLastScanError());
            m.put("lastNewCount", t.getLastNewCount());
            m.put("newCount", articleRepository.countByTopicIdAndStatus(t.getId(), "NEW"));
            out.add(m);
        }
        return out;
    }

    @PostMapping("/topics")
    public ResponseEntity<?> createTopic(@RequestBody Map<String, Object> body) {
        String name = str(body.get("name"));
        if (name == null) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Thiếu tên chủ đề"));
        ContentTopic t = new ContentTopic();
        apply(t, body);
        if (ContentHubService.lines(t.getKeywords()).isEmpty() && ContentHubService.lines(t.getFeedUrls()).isEmpty()) {
            t.setKeywords(name); // không nhập gì thì lấy luôn tên chủ đề làm từ khóa
        }
        return ResponseEntity.ok(topicRepository.save(t));
    }

    @PutMapping("/topics/{id}")
    public ResponseEntity<?> updateTopic(@PathVariable Long id, @RequestBody Map<String, Object> body) {
        return topicRepository.findById(id)
                .<ResponseEntity<?>>map(t -> {
                    apply(t, body);
                    return ResponseEntity.ok(topicRepository.save(t));
                })
                .orElse(ResponseEntity.notFound().build());
    }

    @DeleteMapping("/topics/{id}")
    public ResponseEntity<?> deleteTopic(@PathVariable Long id) {
        articleRepository.deleteByTopicId(id);
        topicRepository.deleteById(id);
        return ResponseEntity.ok(Map.of("success", true));
    }

    /** Tạo nhanh bộ chủ đề mẫu: HEALTH (kênh sức khỏe) hoặc PROVINCES (34 tỉnh thành). Bỏ qua chủ đề trùng tên. */
    @PostMapping("/presets/{preset}")
    public ResponseEntity<?> createPreset(@PathVariable String preset) {
        List<ContentTopic> created = new ArrayList<>();
        switch (preset.toUpperCase(Locale.ROOT)) {
            case "HEALTH" -> {
                addIfMissing(created, "Sức khỏe", "Sức khỏe",
                        "sức khỏe\nbác sĩ cảnh báo\ndinh dưỡng\nphòng bệnh",
                        "https://vnexpress.net/rss/suc-khoe.rss\nhttps://tuoitre.vn/rss/suc-khoe.rss\nhttps://dantri.com.vn/rss/suc-khoe.rss");
            }
            case "PROVINCES" -> {
                for (String p : PROVINCES_34) {
                    String kw = "TP Hồ Chí Minh".equals(p) ? "\"TP.HCM\" OR \"TP Hồ Chí Minh\"" : "\"" + p + "\"";
                    addIfMissing(created, p, "Tỉnh thành", kw, null);
                }
            }
            default -> {
                return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Bộ mẫu không hợp lệ (HEALTH | PROVINCES)"));
            }
        }
        return ResponseEntity.ok(Map.of("success", true, "created", created.size()));
    }

    // ───────────── Quét ─────────────
    @GetMapping("/status")
    public Map<String, Object> status() {
        return contentHubService.getStatus();
    }

    @PutMapping("/settings")
    public Map<String, Object> settings(@RequestBody Map<String, Object> body) {
        Boolean enabled = body.get("enabled") != null ? Boolean.parseBoolean(body.get("enabled").toString()) : null;
        Integer hours = null;
        try {
            if (body.get("intervalHours") != null) hours = Integer.parseInt(body.get("intervalHours").toString());
        } catch (NumberFormatException ignored) { }
        contentHubService.updateSettings(enabled, hours);
        return contentHubService.getStatus();
    }

    /** Body: { topicIds?: number[] } — bỏ trống = quét mọi chủ đề bật tự động. */
    @PostMapping("/scan")
    public Map<String, Object> scan(@RequestBody(required = false) Map<String, Object> body) {
        List<Long> ids = null;
        if (body != null && body.get("topicIds") instanceof List<?> l && !l.isEmpty()) {
            ids = new ArrayList<>();
            for (Object o : l) {
                try { ids.add(Long.parseLong(o.toString())); } catch (NumberFormatException ignored) { }
            }
        }
        boolean started = contentHubService.startScan(ids, ids == null ? "bấm tay - tất cả" : "bấm tay");
        Map<String, Object> m = new LinkedHashMap<>(contentHubService.getStatus());
        m.put("started", started);
        return m;
    }

    // ───────────── Bài viết ─────────────
    @GetMapping("/articles")
    public List<ContentArticle> articles(@RequestParam(defaultValue = "NEW") String status,
                                         @RequestParam(required = false) Long topicId,
                                         @RequestParam(defaultValue = "200") int limit) {
        return articleRepository.findForReview(status, topicId, PageRequest.of(0, Math.max(1, Math.min(limit, 500))));
    }

    /** Body: { ids: number[], status: QUEUED | DISMISSED | NEW } */
    @PostMapping("/articles/mark")
    public ResponseEntity<?> mark(@RequestBody Map<String, Object> body) {
        String status = str(body.get("status"));
        if (!"QUEUED".equals(status) && !"DISMISSED".equals(status) && !"NEW".equals(status)) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", "status phải là QUEUED, DISMISSED hoặc NEW"));
        }
        List<Long> ids = new ArrayList<>();
        if (body.get("ids") instanceof List<?> l) {
            for (Object o : l) {
                try { ids.add(Long.parseLong(o.toString())); } catch (NumberFormatException ignored) { }
            }
        }
        List<ContentArticle> items = articleRepository.findAllById(ids);
        items.forEach(a -> a.setStatus(status));
        articleRepository.saveAll(items);
        return ResponseEntity.ok(Map.of("success", true, "updated", items.size(), "newCount", articleRepository.countByStatus("NEW")));
    }

    // ───────────── Tiện ích ─────────────
    private void addIfMissing(List<ContentTopic> created, String name, String group, String keywords, String feeds) {
        if (topicRepository.findFirstByNameIgnoreCase(name).isPresent()) return;
        created.add(topicRepository.save(ContentTopic.builder()
                .name(name).groupName(group).keywords(keywords).feedUrls(feeds).autoScan(true).build()));
    }

    private static void apply(ContentTopic t, Map<String, Object> body) {
        if (body.containsKey("name") && str(body.get("name")) != null) t.setName(trim(str(body.get("name")), 150));
        if (body.containsKey("groupName")) t.setGroupName(trim(str(body.get("groupName")), 80));
        if (body.containsKey("keywords")) t.setKeywords(str(body.get("keywords")));
        if (body.containsKey("feedUrls")) t.setFeedUrls(str(body.get("feedUrls")));
        if (body.containsKey("autoScan") && body.get("autoScan") != null) {
            t.setAutoScan(Boolean.parseBoolean(body.get("autoScan").toString()));
        }
        if (body.containsKey("targetPageIds")) {
            Object raw = body.get("targetPageIds");
            String joined = raw instanceof List<?> l
                    ? String.join(",", l.stream().map(String::valueOf).toList())
                    : str(raw);
            t.setTargetPageIds(trim(joined, 2000));
        }
        if (t.getAutoScan() == null) t.setAutoScan(true);
    }

    private static String str(Object o) {
        if (o == null) return null;
        String s = o.toString().trim();
        return s.isEmpty() ? null : s;
    }

    private static String trim(String s, int max) {
        return s == null || s.length() <= max ? s : s.substring(0, max);
    }
}
