package com.autopost.saas.service.telegram;

import com.autopost.saas.service.GraphTokenAlertEvent;
import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class TelegramGraphAlertTest {

    @Test
    void samePageAndKindAlertsOnlyOncePerWindow() {
        Map<String, Long> last = new HashMap<>();
        long h = 3600_000L;
        assertThat(TelegramBotService.shouldAlert(last, "215:EXPIRED", 0, 6 * h)).isTrue();
        assertThat(TelegramBotService.shouldAlert(last, "215:EXPIRED", 5 * h, 6 * h)).isFalse();
        assertThat(TelegramBotService.shouldAlert(last, "215:PERMISSION", 5 * h, 6 * h)).isTrue();
        assertThat(TelegramBotService.shouldAlert(last, "215:EXPIRED", 6 * h, 6 * h)).isTrue();
    }

    @Test
    void expiredAlertSaysCookieFallbackAndWhereToRenew() {
        String text = TelegramBotService.graphTokenAlertText(
                new GraphTokenAlertEvent(215L, "Làm Phước Năm (Graph API)", "9990000000000002", "EXPIRED", "Error validating access token"));
        assertThat(text).contains("đã hỏng").contains("Làm Phước Năm").contains("bằng cookie").contains("Kết nối hàng loạt");
    }

    @Test
    void expiringSoonAlertDoesNotClaimFallback() {
        String text = TelegramBotService.graphTokenAlertText(
                new GraphTokenAlertEvent(215L, "Pet Island", "999000000000026", "EXPIRING_SOON", null));
        assertThat(text).contains("sắp hết hạn").doesNotContain("bằng cookie");
    }
}
