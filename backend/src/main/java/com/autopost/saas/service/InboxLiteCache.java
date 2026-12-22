package com.autopost.saas.service;

import org.springframework.stereotype.Component;

import java.util.concurrent.ConcurrentHashMap;

/**
 * Cache bản "lite" đã dựng sẵn của từng bài trong Hộp bài (JSON thiếu dấu '}' cuối, chưa gồm các trường động
 * inboxId/status/sourceId/laneId/foundAt). Trước đây mỗi lần mở Hộp bài backend parse lại toàn bộ payload
 * (~73MB / 20K bài). Khoá theo id + độ dài payload; mọi chỗ ghi payload gọi invalidate(id) cho chắc.
 */
@Component
public class InboxLiteCache {

    public record Entry(int payloadLen, String jsonPrefix) {}

    private final ConcurrentHashMap<Long, Entry> map = new ConcurrentHashMap<>();

    public String get(Long id, int payloadLen) {
        Entry e = map.get(id);
        return e != null && e.payloadLen() == payloadLen ? e.jsonPrefix() : null;
    }

    public void put(Long id, int payloadLen, String jsonPrefix) {
        map.put(id, new Entry(payloadLen, jsonPrefix));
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
