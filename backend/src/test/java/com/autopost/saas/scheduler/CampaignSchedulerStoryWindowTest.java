package com.autopost.saas.scheduler;

import com.autopost.saas.repository.PostQueueRepository;
import com.autopost.saas.service.PostingWindowService;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/** Ngoài khung giờ đăng chung: bài thường đứng chờ, Story (giờ do người dùng chọn) vẫn được xét. */
class CampaignSchedulerStoryWindowTest {

    private CampaignScheduler scheduler(PostQueueRepository repo, PostingWindow window) {
        CampaignScheduler s = mock(CampaignScheduler.class, withSettings().defaultAnswer(CALLS_REAL_METHODS));
        PostingWindowService ws = mock(PostingWindowService.class);
        when(ws.get()).thenReturn(window);
        ReflectionTestUtils.setField(s, "postQueueRepository", repo);
        ReflectionTestUtils.setField(s, "postingWindowService", ws);
        for (String f : List.of("accountsCurrentlyPublishing", "targetsCurrentlyPublishing", "postIdHoldingAccountLock", "postIdHoldingTargetLock")) {
            ReflectionTestUtils.setField(s, f, new ConcurrentHashMap<String, Long>());
        }
        return s;
    }

    @Test
    void outsideWindowOnlyStoriesAreConsidered() {
        boolean morning = LocalDateTime.now().getHour() < 12;
        PostingWindow closed = morning
                ? new PostingWindow(true, LocalTime.of(13, 0), LocalTime.of(14, 0), 60)
                : new PostingWindow(true, LocalTime.of(1, 0), LocalTime.of(2, 0), 60);
        PostQueueRepository repo = mock(PostQueueRepository.class);
        when(repo.findByStatusAndPostTypeAndScheduledAtBeforeOrderByScheduledAtAscIdAsc(eq("PENDING"), eq("STORY"), any(), any()))
                .thenReturn(List.of());

        scheduler(repo, closed).executePublishing();

        verify(repo).findByStatusAndPostTypeAndScheduledAtBeforeOrderByScheduledAtAscIdAsc(eq("PENDING"), eq("STORY"), any(), any());
        verify(repo, never()).findByStatusAndScheduledAtBeforeOrderByScheduledAtAscIdAsc(any(), any(), any());
    }

    @Test
    void insideWindowAllPostsAreConsidered() {
        PostQueueRepository repo = mock(PostQueueRepository.class);
        when(repo.findByStatusAndScheduledAtBeforeOrderByScheduledAtAscIdAsc(eq("PENDING"), any(), any())).thenReturn(List.of());

        scheduler(repo, PostingWindow.DISABLED).executePublishing();

        verify(repo, never()).findByStatusAndPostTypeAndScheduledAtBeforeOrderByScheduledAtAscIdAsc(any(), any(), any(), any());
    }

    @Test
    void outsideWindowNightGroupPostsAreConsideredButOthersNot() {
        PostQueueRepository repo = mock(PostQueueRepository.class);
        CampaignScheduler s = scheduler(repo, PostingWindow.DISABLED);
        PostingWindowService ws = mock(PostingWindowService.class);
        when(ws.nightGroups()).thenReturn(List.of("factsknowledgehub"));
        ReflectionTestUtils.setField(s, "postingWindowService", ws);
        LocalDateTime t = LocalDateTime.of(2026, 12, 14, 1, 0);
        com.autopost.saas.entity.PostQueue night = com.autopost.saas.entity.PostQueue.builder().id(2L).scheduledAt(t)
                .targetGroupNames("GROUP_ONLY:factsknowledgehub").build();
        com.autopost.saas.entity.PostQueue lookalike = com.autopost.saas.entity.PostQueue.builder().id(3L).scheduledAt(t)
                .targetGroupNames("GROUP_ONLY:factsknowledgehub2").build();
        com.autopost.saas.entity.PostQueue story = com.autopost.saas.entity.PostQueue.builder().id(1L).scheduledAt(t.minusMinutes(1)).postType("STORY").build();
        when(repo.findByStatusAndPostTypeAndScheduledAtBeforeOrderByScheduledAtAscIdAsc(eq("PENDING"), eq("STORY"), any(), any())).thenReturn(List.of(story));
        when(repo.findByStatusAndTargetGroupNamesContainingAndScheduledAtBeforeOrderByScheduledAtAscIdAsc(eq("PENDING"), eq("factsknowledgehub"), any(), any()))
                .thenReturn(List.of(night, lookalike));

        List<com.autopost.saas.entity.PostQueue> out = s.outOfWindowCandidates(t);

        org.assertj.core.api.Assertions.assertThat(out).extracting(com.autopost.saas.entity.PostQueue::getId).containsExactly(1L, 2L);
    }
}
