package com.autopost.saas.desktop;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class DesktopHealthReportTest {

    @Test
    void redactHidesCookiesTokensAndPasswords() {
        String s = DesktopHealthReport.redact(
                "cookie c_user=100023403136194; xs=48%3Aabc; token=EAAGabcdefghijklmnopqrstuvwxyz123 password: hunter22 jwt eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0NTY3.SflKxwRJSMeKK");
        assertFalse(s.contains("100023403136194"));
        assertFalse(s.contains("48%3Aabc"));
        assertFalse(s.contains("EAAGabcdefghijklmnop"));
        assertFalse(s.contains("hunter22"));
        assertFalse(s.contains("SflKxwRJSMeKK"));
        assertTrue(s.contains("c_user=***"));
    }

    @Test
    void topErrorsGroupsMessagesThatOnlyDifferByNumbers() {
        List<Map<String, Object>> top = DesktopHealthReport.topErrors(List.of(
                "Không tìm thấy nút Đăng (post 12)",
                "Không tìm thấy nút Đăng (post 345)",
                "FB_RATE_LIMITED: 1675004",
                "Không tìm thấy nút Đăng (post 9)"), 5);
        assertEquals(2, top.size());
        assertEquals(3, top.get(0).get("count"));
        assertEquals(1, top.get(1).get("count"));
    }
}
