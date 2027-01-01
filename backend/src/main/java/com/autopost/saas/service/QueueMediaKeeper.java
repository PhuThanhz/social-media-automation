package com.autopost.saas.service;

import com.autopost.saas.repository.PostQueueRepository;
import com.autopost.saas.util.ExpiringMediaCache;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.Set;

/**
 * Link ảnh Facebook/Threads chết sau vài ngày. Bài chờ lâu trong hàng đợi mà bài gốc lại bị xoá thì không còn chỗ nào
 * lấy ảnh ("Chỉ tải được 0/4 media"). Mỗi giờ lưu sẵn về máy ảnh/video của bài chờ sắp hết hạn trong 2 ngày tới.
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class QueueMediaKeeper {

    static final Duration AHEAD = Duration.ofHours(48);
    /** Mỗi lượt tải tối đa, phần còn lại để lượt sau. */
    static final int MAX_PER_RUN = 80;
    private static final int KEEP_DAYS = 3;

    private final PostQueueRepository postQueueRepository;

    @Scheduled(initialDelay = 180_000, fixedDelay = 3_600_000)
    public void keepWaitingMedia() {
        try {
            Set<String> waiting = new LinkedHashSet<>();
            for (String raw : postQueueRepository.findWaitingMediaUrls()) waiting.addAll(urlsOf(raw));
            long saved = waiting.stream().filter(u -> ExpiringMediaCache.expiresWithin(u, AHEAD))
                    .limit(MAX_PER_RUN).filter(ExpiringMediaCache::keepForQueue).count();
            int removed = ExpiringMediaCache.pruneQueue(waiting, KEEP_DAYS);
            if (saved > 0 || removed > 0) {
                log.info("💾 [QueueMedia] {} ảnh/video sắp hết hạn của bài chờ đã có bản lưu trên máy, dọn {} file cũ", saved, removed);
            }
        } catch (Exception e) {
            log.warn("⚠️ [QueueMedia] Không lưu được ảnh bài chờ: {}", e.getMessage());
        }
    }

    /** media_urls là JSON ["a","b"] hoặc các link cách nhau dấu phẩy. */
    static Set<String> urlsOf(String raw) {
        Set<String> out = new LinkedHashSet<>();
        if (raw == null) return out;
        Arrays.stream(raw.split(",(?=\\s*\"?https?://)"))
                .map(s -> s.trim().replaceAll("^[\\[\"']+|[\\]\"']+$", "").trim())
                .filter(s -> s.startsWith("http")).forEach(out::add);
        return out;
    }
}
