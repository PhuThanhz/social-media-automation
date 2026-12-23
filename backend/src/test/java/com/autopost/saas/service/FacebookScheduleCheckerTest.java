package com.autopost.saas.service;

import com.autopost.saas.entity.*;
import com.autopost.saas.repository.*;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.client.HttpClientErrorException;
import java.nio.charset.StandardCharsets;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class FacebookScheduleCheckerTest {
    final FacebookScheduleRepository receipts = mock(FacebookScheduleRepository.class);
    final SocialAccountRepository accounts = mock(SocialAccountRepository.class);
    final FacebookScheduleGateway graph = mock(FacebookScheduleGateway.class);
    final FacebookScheduleChecker checker = new FacebookScheduleChecker(receipts, accounts, graph);
    final long now = 1_800_000_000L;

    FacebookSchedule row(long id, long account) {
        FacebookSchedule r = new FacebookSchedule();
        r.setId(id); r.setAccountId(account); r.setPageId("9" + account); r.setRemoteId("r" + id);
        r.setState("CONFIRMED"); r.setPublishAt(now - 3600);
        return r;
    }

    void account(long id, String token, String status) {
        when(accounts.findById(id)).thenReturn(Optional.of(SocialAccount.builder().id(id)
                .platformAccountId("9" + id).accessToken(token).tokenStatus(status).build()));
    }

    void due(FacebookSchedule... rows) {
        when(receipts.findDue(anyLong(), anyLong(), any())).thenReturn(List.of(rows));
    }

    static HttpClientErrorException meta(int code) {
        return HttpClientErrorException.create(HttpStatus.BAD_REQUEST, "x", null,
                ("{\"error\":{\"code\":" + code + "}}").getBytes(StandardCharsets.UTF_8), StandardCharsets.UTF_8);
    }

    @Test void marksPublishedAndDoesNotRepeatUnpublishedRows() {
        account(1, "tok", "OK");
        due(row(1, 1), row(2, 1));
        when(graph.check(eq("r1"), any(), anyLong(), anyBoolean())).thenReturn("PUBLISHED");
        when(graph.check(eq("r2"), any(), anyLong(), anyBoolean())).thenReturn("UNKNOWN");
        assertEquals(2, checker.run(now));
        verify(receipts).updateState(1L, "PUBLISHED");
        verify(receipts).updateState(2L, "UNKNOWN");
        due(row(2, 1));
        assertEquals(0, checker.run(now + 300));
        assertEquals(1, checker.run(now + FacebookScheduleChecker.RETRY_SECONDS));
    }

    @Test void deadTokenIsAskedOnceKeepsStateAndResumesWithNewToken() {
        account(1, "dead", "UNKNOWN");
        due(row(1, 1), row(2, 1), row(3, 1));
        when(graph.check(any(), eq("dead"), anyLong(), anyBoolean())).thenThrow(meta(190));
        when(graph.check(any(), eq("fresh"), anyLong(), anyBoolean())).thenReturn("PUBLISHED");
        assertEquals(1, checker.run(now));
        assertEquals(0, checker.run(now + 300));
        verify(receipts, never()).updateState(any(), any());
        account(1, "fresh", "OK");
        assertEquals(3, checker.run(now + 600));
        verify(receipts, times(3)).updateState(any(), eq("PUBLISHED"));
    }

    @Test void stopsWhenMetaIsOverloadedAndSkipsExpiredAccounts() {
        account(1, "a", "EXPIRED");
        account(2, "b", "OK");
        due(row(1, 1), row(2, 2), row(3, 2));
        when(graph.check(any(), any(), anyLong(), anyBoolean())).thenThrow(meta(4));
        assertEquals(1, checker.run(now));
        verify(receipts, never()).updateState(any(), any());
    }

    @Test void capsEachRun() {
        account(1, "a", "OK");
        FacebookSchedule[] rows = new FacebookSchedule[FacebookScheduleChecker.PER_RUN + 10];
        for (int i = 0; i < rows.length; i++) rows[i] = row(i + 1, 1);
        due(rows);
        when(graph.check(any(), any(), anyLong(), anyBoolean())).thenReturn("PUBLISHED");
        assertEquals(FacebookScheduleChecker.PER_RUN, checker.run(now));
    }
}
