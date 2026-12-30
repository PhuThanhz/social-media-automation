package com.autopost.saas.controller;

import com.autopost.saas.entity.ViralInboxItem;
import com.autopost.saas.repository.*;
import com.autopost.saas.service.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.*;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.LocalDateTime;
import java.util.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class InboxChangesTest {
    @Mock ViralSourceRepository sourceRepository;
    @Mock ViralInboxItemRepository inboxRepository;
    @Mock ViralSourceScanService scanService;
    @Mock RedditService redditService;
    @Mock RssFeedService rssFeedService;
    @Mock GoogleTrendsService googleTrendsService;
    @Mock GeminiService geminiService;
    @Mock SocialAccountRepository socialAccountRepository;
    @Mock FacebookPageAccessRepository pageAccessRepository;
    @Mock TelegramInboxService telegramInboxService;
    @Spy InboxLiteCache inboxLiteCache = new InboxLiteCache();
    @InjectMocks ViralSourceController controller;

    private static Object[] head(long id, String status) {
        return new Object[]{id, status, 3L, "Nguồn", LocalDateTime.of(2026, 12, 22, 10, 0), LocalDateTime.of(2026, 12, 22, 10, 5)};
    }

    private JsonNode call(String since) throws Exception {
        return new ObjectMapper().readTree(controller.inboxChanges(since).getBody().toString());
    }

    @Test
    void returnsNewItemsAndRemovedIds() throws Exception {
        when(inboxRepository.findLiteHeadsChangedSince(any(), any())).thenReturn(List.of(head(1, "NEW"), head(2, "DISMISSED"), head(3, "QUEUED")));
        when(inboxRepository.findAllById(any())).thenReturn(List.of(ViralInboxItem.builder().id(1L)
                .payload("{\"url\":\"https://a.vn/1\",\"title\":\"Tin \\\"mới\\\"\",\"content\":\"dài\"}").build()));
        JsonNode r = call(LocalDateTime.now().minusMinutes(15).toString());
        assertThat(r.path("full").asBoolean()).isFalse();
        assertThat(r.path("items")).hasSize(1);
        assertThat(r.path("items").get(0).path("inboxId").asLong()).isEqualTo(1);
        assertThat(r.path("items").get(0).path("contentLen").asInt()).isEqualTo(3);
        assertThat(r.path("items").get(0).has("content")).isFalse();
        assertThat(r.path("removedIds").toString()).isEqualTo("[2,3]");
        assertThat(LocalDateTime.parse(r.path("serverTime").asText())).isNotNull();
    }

    @Test
    void asksForFullReloadWhenTooOldOrTooMany() throws Exception {
        assertThat(call(LocalDateTime.now().minusDays(2).toString()).path("full").asBoolean()).isTrue();
        verifyNoInteractions(inboxRepository);
        when(inboxRepository.findLiteHeadsChangedSince(any(), any())).thenReturn(Collections.nCopies(5001, head(1, "NEW")));
        assertThat(call(LocalDateTime.now().toString()).path("full").asBoolean()).isTrue();
    }

    @Test
    void readsPayloadAgainOnlyWhenItemChanged() throws Exception {
        Object[] before = head(1, "NEW");
        Object[] after = head(1, "NEW");
        after[5] = LocalDateTime.of(2026, 12, 22, 11, 0);
        when(inboxRepository.findLiteHeadsChangedSince(any(), any())).thenReturn(List.<Object[]>of(before), List.<Object[]>of(before), List.<Object[]>of(after));
        when(inboxRepository.findAllById(any())).thenReturn(
                List.of(ViralInboxItem.builder().id(1L).payload("{\"title\":\"A\"}").build()),
                List.of(ViralInboxItem.builder().id(1L).payload("{\"title\":\"B\"}").build()));
        String since = LocalDateTime.now().toString();
        assertThat(call(since).path("items").get(0).path("title").asText()).isEqualTo("A");
        assertThat(call(since).path("items").get(0).path("title").asText()).isEqualTo("A");
        verify(inboxRepository, times(1)).findAllById(any());
        // Cùng độ dài nhưng nội dung đổi → vẫn phải đọc lại
        assertThat(call(since).path("items").get(0).path("title").asText()).isEqualTo("B");
    }

    @Test
    void rejectsBadTime() {
        assertThat(controller.inboxChanges("abc").getStatusCode().value()).isEqualTo(400);
    }
}
