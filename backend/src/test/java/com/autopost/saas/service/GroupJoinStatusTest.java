package com.autopost.saas.service;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static org.junit.jupiter.api.Assertions.assertEquals;

/** Bấm "Xin vào nhóm" khi đã là thành viên thì không được ghi "Chờ duyệt". */
class GroupJoinStatusTest {

    @ParameterizedTest
    @ValueSource(strings = {"JOINED", "ALREADY_MEMBER"})
    void memberIsRecordedAsJoined(String workerStatus) {
        assertEquals("JOINED", GroupHealthService.healthStatusAfterJoin(workerStatus));
    }

    @ParameterizedTest
    @ValueSource(strings = {"REQUEST_SENT", "ALREADY_REQUESTED"})
    void sentRequestIsRecordedAsPending(String workerStatus) {
        assertEquals("PENDING_APPROVAL", GroupHealthService.healthStatusAfterJoin(workerStatus));
    }

    @Test
    void successWithoutStatusStaysPending() {
        assertEquals("PENDING_APPROVAL", GroupHealthService.healthStatusAfterJoin(null));
    }
}
