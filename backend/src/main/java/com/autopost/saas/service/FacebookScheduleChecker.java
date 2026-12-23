package com.autopost.saas.service;

import com.autopost.saas.entity.FacebookSchedule;
import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.repository.FacebookScheduleRepository;
import com.autopost.saas.repository.SocialAccountRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.PageRequest;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.client.HttpClientErrorException;

import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Lịch gửi thẳng lên Meta đã qua giờ → tự hỏi lại Meta bài đã lên chưa, khỏi phải bấm "Kiểm tra" từng dòng.
 * Chỉ đọc từ Meta và cập nhật trạng thái biên nhận, không bao giờ đăng bài.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class FacebookScheduleChecker {
    static final int PER_RUN = 40;
    static final long GRACE_SECONDS = 180;
    static final long RETRY_SECONDS = 6 * 3600;
    static final long MAX_AGE_SECONDS = 30L * 86400;

    private final FacebookScheduleRepository receipts;
    private final SocialAccountRepository accounts;
    private final FacebookScheduleGateway graph;

    /** Biên nhận / token vừa hỏi không được → nghỉ tới mốc này. Token mới có khoá khác nên được hỏi ngay. */
    private final Map<String, Long> retryAt = new ConcurrentHashMap<>();

    @Scheduled(fixedDelay = 300_000, initialDelay = 90_000)
    public void checkDue() {
        try {
            run(Instant.now().getEpochSecond());
        } catch (Exception e) {
            log.warn("[LichMeta] Không tự kiểm tra được lịch: {}", e.getMessage());
        }
    }

    int run(long now) {
        retryAt.values().removeIf(t -> t <= now);
        int asked = 0, published = 0;
        Map<Long, Optional<SocialAccount>> cache = new HashMap<>();
        for (FacebookSchedule row : receipts.findDue(now - MAX_AGE_SECONDS, now - GRACE_SECONDS, PageRequest.of(0, 2000))) {
            if (asked >= PER_RUN) break;
            SocialAccount account = cache.computeIfAbsent(row.getAccountId(), accounts::findById).orElse(null);
            if (account == null || account.getAccessToken() == null || account.getAccessToken().isBlank()
                    || "EXPIRED".equals(account.getTokenStatus())
                    || !Objects.equals(account.getPlatformAccountId(), row.getPageId())) continue;
            String tokenKey = "t" + account.getId() + ":" + account.getAccessToken().hashCode();
            String rowKey = "r" + row.getId() + ":" + account.getAccessToken().hashCode();
            if (retryAt.containsKey(tokenKey) || retryAt.containsKey(rowKey)) continue;
            asked++;
            try {
                String state = graph.check(row.getRemoteId(), account.getAccessToken(), row.getPublishAt(), "VIDEO".equals(row.getKind()));
                if (!state.equals(row.getState())) receipts.updateState(row.getId(), state);
                if ("PUBLISHED".equals(state)) published++;
                else retryAt.put(rowKey, now + RETRY_SECONDS);
            } catch (HttpClientErrorException e) {
                // Giữ nguyên trạng thái: không hỏi được khác với "bài không lên"
                int code = errorCode(e);
                if (code == 4 || code == 17 || code == 32 || code == 613) break; // Meta báo quá tải → để lượt sau
                retryAt.put(code == 190 ? tokenKey : rowKey, now + RETRY_SECONDS);
            } catch (RuntimeException network) {
                break;
            }
        }
        if (asked > 0) log.info("[LichMeta] Đã hỏi Meta {} lịch qua giờ, {} bài xác nhận đã đăng", asked, published);
        return asked;
    }

    static int errorCode(HttpClientErrorException e) {
        try {
            return new com.fasterxml.jackson.databind.ObjectMapper().readTree(e.getResponseBodyAsString())
                    .path("error").path("code").asInt(0);
        } catch (Exception ignored) {
            return 0;
        }
    }
}
