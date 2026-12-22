package com.autopost.saas.service.telegram;

import com.autopost.saas.service.AccountAlertEvent;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class AccountAlertTextTest {

    @Test
    void identityAlertNamesPageAndAction() {
        String t = TelegramBotService.accountAlertText(new AccountAlertEvent(247L, "Làm Phước Sáu", "IDENTITY_VERIFY",
                "[368] Bạn cần xác nhận danh tính", 17965L, "page:1"));
        assertThat(t).contains("xác nhận danh tính").contains("Làm Phước Sáu").contains("#17965").contains("điện thoại");
    }

    @Test
    void escapesHtml() {
        String t = TelegramBotService.accountAlertText(new AccountAlertEvent(1L, "<b>x</b>", "COOKIE_EXPIRED", "a<b", null, "nick:1"));
        assertThat(t).doesNotContain("<b>x</b>").contains("&lt;b&gt;x");
    }
}
