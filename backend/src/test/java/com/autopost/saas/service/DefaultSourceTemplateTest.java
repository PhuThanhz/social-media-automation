package com.autopost.saas.service;

import org.junit.jupiter.api.Test;

import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

/** Bộ nguồn cắm sẵn trong app: phải dùng được trên máy khách ngay khi mở. */
class DefaultSourceTemplateTest {

    @SuppressWarnings("unchecked")
    @Test
    void nguonSachVaDuNhieu() {
        Map<String, Object> t = new SourceTemplateService(null, null, null, null, null).defaultTemplate();
        List<Map<String, Object>> all = new ArrayList<>((List<Map<String, Object>>) t.get("unassignedSources"));
        for (Map<String, Object> lane : (List<Map<String, Object>>) t.get("lanes")) {
            List<Map<String, Object>> sources = (List<Map<String, Object>>) lane.get("sources");
            assertTrue(sources.size() >= 10, lane.get("name") + " quá ít nguồn");
            all.addAll(sources);
        }
        Set<String> urls = new HashSet<>();
        for (Map<String, Object> s : all) {
            String url = s.get("url").toString();
            assertTrue(url.startsWith("https://") || url.startsWith("http://"), url);
            assertFalse(url.contains("localhost") || url.contains("127.0.0.1"), "Nguồn chỉ có trên máy phát triển: " + url);
            assertTrue(urls.add(url), "Trùng nguồn: " + url);
            assertTrue(url.length() <= 500 && s.get("name").toString().length() <= 255);
        }
        assertTrue(all.size() >= 200);
    }
}
