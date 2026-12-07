package com.autopost.saas.scheduler;

import com.autopost.saas.service.ContentHubService;
import lombok.RequiredArgsConstructor;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Mỗi 5 phút kiểm tra đã tới hẹn quét Kho Tin Tự Động chưa (lượt quét chạy ở luồng riêng). */
@Component
@RequiredArgsConstructor
public class ContentHubScheduler {

    private final ContentHubService contentHubService;

    @Scheduled(fixedRate = 300_000, initialDelay = 150_000)
    public void tick() {
        contentHubService.runIfDue();
    }
}
