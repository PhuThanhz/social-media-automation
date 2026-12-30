package com.autopost.saas.service;

import com.autopost.saas.repository.PostQueueRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class PublishedLinksTest {

    @Mock PostQueueRepository postQueueRepository;
    @InjectMocks PostQueueService service;

    @Test
    void returnsLinksOfTheUserAndSkipsEmptyFields() {
        LocalDateTime at = LocalDateTime.of(2026, 12, 30, 9, 0);
        when(postQueueRepository.findPublishedLinks(eq(7L), any())).thenReturn(List.<Object[]>of(
                new Object[]{1L, "Tiêu đề", "https://a.vn/1", null, "", "page:PERSONAL_COOKIE:3", null, at, null}));
        var rows = service.getPublishedLinks(7L, 30);
        assertThat(rows).hasSize(1);
        assertThat(rows.get(0)).containsEntry("source", "https://a.vn/1").containsEntry("at", at).doesNotContainKeys("post", "groupPosts", "groups", "type");
    }

    @Test
    void zeroDaysMeansEverything() {
        ArgumentCaptor<LocalDateTime> since = ArgumentCaptor.captor();
        service.getPublishedLinks(7L, 0);
        verify(postQueueRepository).findPublishedLinks(eq(7L), since.capture());
        assertThat(since.getValue().getYear()).isEqualTo(2000);
    }
}
