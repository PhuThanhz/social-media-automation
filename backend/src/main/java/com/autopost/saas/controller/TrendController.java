package com.autopost.saas.controller;

import com.autopost.saas.service.TrendService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/trends")
@RequiredArgsConstructor
public class TrendController {

    private final TrendService trendService;

    @GetMapping
    public ResponseEntity<Map<String, Object>> overview() {
        return ResponseEntity.ok(trendService.overview());
    }

    @PostMapping("/refresh")
    public ResponseEntity<Map<String, Object>> refresh() {
        return ResponseEntity.ok(trendService.refresh());
    }

    @PutMapping("/settings")
    public ResponseEntity<Map<String, Object>> settings(@RequestBody Map<String, Object> body) {
        Boolean enabled = body.get("alertEnabled") instanceof Boolean b ? b : null;
        Long min = body.get("alertMinVolume") instanceof Number n ? n.longValue() : null;
        trendService.saveAlertSettings(enabled, min);
        return ResponseEntity.ok(Map.of("alertEnabled", trendService.alertEnabled(), "alertMinVolume", trendService.alertMinVolume()));
    }

    @PutMapping("/lanes/{laneId}/categories")
    public ResponseEntity<Map<String, Object>> laneCategories(@PathVariable Long laneId, @RequestBody Map<String, List<Integer>> body) throws Exception {
        trendService.saveLaneCategories(laneId, body.getOrDefault("categories", List.of()));
        return ResponseEntity.ok(Map.of("success", true));
    }
}
