package com.autopost.saas.controller;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static com.autopost.saas.controller.VideoToolController.shouldTryAnotherNick;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ScanNickRetryTest {
    private static final Map<String, Object> MANUAL = Map.of("readTimes", true);

    @Test
    void nickThayMotBaiThiThuNickKhac() {
        assertTrue(shouldTryAnotherNick(MANUAL, 1, 20, false));
        assertTrue(shouldTryAnotherNick(MANUAL, 0, 20, true));
        assertFalse(shouldTryAnotherNick(MANUAL, 12, 20, false));
    }

    @Test
    void xinItBaiHoacLocNgayThiKhongQuetLai() {
        assertFalse(shouldTryAnotherNick(MANUAL, 1, 1, false));
        assertFalse(shouldTryAnotherNick(MANUAL, 1, 20, true));
        assertFalse(shouldTryAnotherNick(Map.of(), 0, 20, false));
    }

    @Test
    void caoLienTucItBaiMoiLaBinhThuong() {
        Map<String, Object> known = Map.of("readTimes", true, "knownUrls", List.of("x"));
        assertFalse(shouldTryAnotherNick(known, 1, 40, false));
        assertTrue(shouldTryAnotherNick(known, 0, 40, false));
    }
}
