package com.autopost.saas.service;

import org.springframework.stereotype.Component;

import java.util.concurrent.ConcurrentHashMap;

/**
 * Cache bản "lite" đã dựng sẵn của từng bài trong Hộp bài (JSON thiếu dấu '}' cuối, chưa gồm các trường động
 * inboxId/status/sourceId/laneId/foundAt). Trước đây mỗi lần mở Hộp bài backend parse lại toàn bộ payload
 * (~73MB / 20K bài). Khoá theo id + lần đổi gần nhất (updatedAt), không đo độ dài payload vì MySQL phải đọc cả cột nặng; mọi chỗ ghi payload gọi invalidate(id) cho chắc.
 */
@Component
public class InboxLiteCache {

    public record Entry(Object version, String jsonPrefix) {}

    private final ConcurrentHashMap<Long, Entry> map = new ConcurrentHashMap<>();

    public String get(Long id, Object version) {
        Entry e = map.get(id);
        return e != null && java.util.Objects.equals(e.version(), version) ? e.jsonPrefix() : null;
    }

    public void put(Long id, Object version, String jsonPrefix) {
        map.put(id, new Entry(version, jsonPrefix));
    }

    public void invalidate(Long id) {
        if (id != null) map.remove(id);
    }

    public void retainOnly(java.util.Set<Long> ids) {
        map.keySet().retainAll(ids);
    }

    public int size() {
        return map.size();
    }
}
