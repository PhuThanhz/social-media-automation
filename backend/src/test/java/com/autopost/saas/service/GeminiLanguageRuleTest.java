package com.autopost.saas.service;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class GeminiLanguageRuleTest {
    @Test void recycledPostsKeepTheirLanguage() {
        assertTrue(GeminiService.languageRule(true).contains("GIỮ NGUYÊN ngôn ngữ"));
        assertFalse(GeminiService.languageRule(true).contains("- Viết bằng tiếng Việt"));
        assertTrue(GeminiService.languageRule(false).startsWith("- Viết bằng tiếng Việt"));
    }
}
