package com.autopost.saas.scheduler;

import com.autopost.saas.service.ViralSourceScanService;
import lombok.RequiredArgsConstructor;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Mỗi 5 phút kiểm tra đã tới hẹn quét Kho Nguồn Săn bài Viral chưa (lượt quét chạy ở luồng riêng). */
@Component
@RequiredArgsConstructor
public class ViralSourceScanScheduler {

    private final ViralSourceScanService scanService;

    @Scheduled(fixedRate = 300_000, initialDelay = 120_000)
    public void tick() {
        scanService.runIfDue();
    }

    /** Fanpage/group mục tiêu: kiểm tra mỗi phút, quét theo chu kỳ phút khách chọn (vd 30'). */
    @Scheduled(fixedDelay = 60_000, initialDelay = 100_000)
    public void targetTick() {
        scanService.runTargetsIfDue();
    }

    /** Báo (RSS + tin theo từ khoá) quét riêng mỗi 10 phút — tin mới vào hộp sau ~10 phút thay vì chờ lịch tuyến. */
    @Scheduled(fixedDelay = 600_000, initialDelay = 90_000)
    public void newsTick() {
        scanService.runNewsFast();
    }
}
