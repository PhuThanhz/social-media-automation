package com.autopost.saas.controller;

import com.autopost.saas.entity.ContentLane;
import com.autopost.saas.entity.ViralSource;
import com.autopost.saas.repository.ContentLaneRepository;
import com.autopost.saas.repository.ViralSourceRepository;
import com.autopost.saas.service.ViralSourceScanService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDateTime;
import java.util.*;

/** Tuyến content của trang Săn bài Viral: CRUD + gán nguồn + quét riêng từng tuyến. */
@RestController
@RequestMapping("/api/content-lanes")
@CrossOrigin(originPatterns = "*")
@RequiredArgsConstructor
public class ContentLaneController {

    private final ContentLaneRepository laneRepository;
    private final ViralSourceRepository sourceRepository;
    private final ViralSourceScanService scanService;

    @GetMapping
    public List<ContentLane> list() {
        return laneRepository.findAllByOrderBySortOrderAscIdAsc();
    }

    @PostMapping
    public ResponseEntity<?> create(@RequestBody Map<String, Object> body) {
        String name = str(body.get("name"));
        if (name == null) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Thiếu tên tuyến"));
        ContentLane lane = ContentLane.builder().name(name).sortOrder(nextSortOrder()).build();
        apply(lane, body);
        lane = laneRepository.save(lane);
        assignSources(lane.getId(), body.get("sourceIds"));
        return ResponseEntity.ok(lane);
    }

    @PutMapping("/{id}")
    public ResponseEntity<?> update(@PathVariable Long id, @RequestBody Map<String, Object> body) {
        return laneRepository.findById(id).map(lane -> {
            apply(lane, body);
            ContentLane saved = laneRepository.save(lane);
            if (body.containsKey("sourceIds")) assignSources(id, body.get("sourceIds"));
            return ResponseEntity.ok((Object) saved);
        }).orElse(ResponseEntity.notFound().build());
    }

    /** Xoá tuyến: nguồn của tuyến về "Chưa xếp tuyến", không xoá nguồn hay bài. */
    @DeleteMapping("/{id}")
    @Transactional
    public ResponseEntity<?> delete(@PathVariable Long id) {
        List<ViralSource> sources = sourceRepository.findByLaneId(id);
        sources.forEach(s -> s.setLaneId(null));
        sourceRepository.saveAll(sources);
        laneRepository.deleteById(id);
        return ResponseEntity.ok(Map.of("success", true, "released", sources.size()));
    }

    /** Quét ngay toàn bộ nguồn của tuyến (chạy nền như "Quét tất cả ngay"). */
    @PostMapping("/{id}/scan")
    public ResponseEntity<?> scan(@PathVariable Long id) {
        return laneRepository.findById(id).map(lane -> {
            boolean started = scanService.startScanLane(lane, "bấm tay");
            Map<String, Object> status = new LinkedHashMap<>(scanService.getStatus());
            status.put("started", started);
            return ResponseEntity.ok((Object) status);
        }).orElse(ResponseEntity.notFound().build());
    }

    /**
     * Chuyển tuyến đang lưu trong trình duyệt (Bước 1) lên CSDL: [{name, sourceIds:[...]}].
     * Tuyến trùng tên thì dùng lại, chỉ gán thêm nguồn.
     */
    @PostMapping("/import")
    public ResponseEntity<?> importLanes(@RequestBody List<Map<String, Object>> list) {
        Map<String, ContentLane> byName = new HashMap<>();
        laneRepository.findAll().forEach(l -> byName.put(l.getName().trim().toLowerCase(), l));
        int created = 0;
        Map<String, Long> ids = new LinkedHashMap<>();
        for (Map<String, Object> body : list) {
            String name = str(body.get("name"));
            if (name == null) continue;
            ContentLane lane = byName.get(name.toLowerCase());
            if (lane == null) {
                lane = laneRepository.save(ContentLane.builder().name(name).sortOrder(nextSortOrder()).build());
                byName.put(name.toLowerCase(), lane);
                created++;
            }
            assignSources(lane.getId(), body.get("sourceIds"));
            if (body.get("key") != null) ids.put(body.get("key").toString(), lane.getId());
        }
        return ResponseEntity.ok(Map.of("success", true, "created", created, "ids", ids, "lanes", list()));
    }

    private void apply(ContentLane lane, Map<String, Object> body) {
        if (str(body.get("name")) != null) lane.setName(str(body.get("name")));
        if (body.containsKey("keywords")) lane.setKeywords(str(body.get("keywords")));
        if (body.containsKey("targetFanpageId")) lane.setTargetFanpageId(str(body.get("targetFanpageId")));
        if (body.containsKey("targetFanpageName")) lane.setTargetFanpageName(str(body.get("targetFanpageName")));
        if (body.containsKey("studioChannelId")) lane.setStudioChannelId(str(body.get("studioChannelId")));
        if (body.containsKey("studioChannelName")) lane.setStudioChannelName(str(body.get("studioChannelName")));
        if (body.containsKey("autoScan") && body.get("autoScan") != null) lane.setAutoScan(Boolean.parseBoolean(body.get("autoScan").toString()));
        if (body.containsKey("reviewMedia")) {
            String media = str(body.get("reviewMedia"));
            lane.setReviewMedia("MEDIA".equals(media) || "VIDEO".equals(media) ? media : null);
        }
        if (body.containsKey("rawOnly")) lane.setRawOnly(body.get("rawOnly") != null && Boolean.parseBoolean(body.get("rawOnly").toString()));
        if (body.containsKey("captionLang")) {
            String lang = str(body.get("captionLang"));
            lane.setCaptionLang("VI".equals(lang) || "EN".equals(lang) ? lang : null);
        }
        if (body.containsKey("keywordMinLikes")) lane.setKeywordMinLikes(intIn(body.get("keywordMinLikes"), 0, 1_000_000));
        if (body.containsKey("reviewLimit")) lane.setReviewLimit(intIn(body.get("reviewLimit"), 5, 300));
        if (body.containsKey("sortOrder") && body.get("sortOrder") != null) {
            try { lane.setSortOrder(Integer.parseInt(body.get("sortOrder").toString())); } catch (NumberFormatException ignored) {}
        }
        if (body.containsKey("scanIntervalHours")) {
            Integer before = lane.getScanIntervalHours();
            Integer hours = null;
            try {
                if (body.get("scanIntervalHours") != null) hours = Math.max(1, Integer.parseInt(body.get("scanIntervalHours").toString()));
            } catch (NumberFormatException ignored) {}
            lane.setScanIntervalHours(hours);
            // Vừa đặt lịch riêng: đếm từ bây giờ, lần quét đầu sau đúng 1 chu kỳ (muốn quét liền thì bấm "Quét tuyến")
            if (hours != null && before == null && lane.getLastScanAt() == null) lane.setLastScanAt(LocalDateTime.now());
        }
    }

    private static Integer intIn(Object o, int min, int max) {
        try {
            return o == null ? null : Math.max(min, Math.min(max, Integer.parseInt(o.toString().trim())));
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private void assignSources(Long laneId, Object raw) {
        if (!(raw instanceof List<?> l)) return;
        List<Long> ids = new ArrayList<>();
        for (Object o : l) {
            try { ids.add(Long.parseLong(o.toString())); } catch (NumberFormatException ignored) {}
        }
        List<ViralSource> sources = sourceRepository.findAllById(ids);
        sources.forEach(s -> s.setLaneId(laneId));
        sourceRepository.saveAll(sources);
    }

    private int nextSortOrder() {
        return laneRepository.findAll().stream().mapToInt(l -> l.getSortOrder() == null ? 0 : l.getSortOrder()).max().orElse(0) + 1;
    }

    private static String str(Object o) {
        if (o == null) return null;
        String s = o.toString().trim();
        return s.isEmpty() ? null : s;
    }
}
