package com.autopost.saas.scheduler;

import com.autopost.saas.entity.PostQueue;
import com.autopost.saas.repository.PostQueueRepository;
import com.autopost.saas.service.PostingWindowService;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Duration;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

/** Nút "Đăng cả đêm": chạy từ bây giờ, bỏ qua khung giờ, không chen sát bài đang chờ trong cùng nhóm. */
class CampaignSchedulerNightPlanTest {

    private final PostQueueRepository repo = mock(PostQueueRepository.class);

    private CampaignScheduler scheduler() {
        CampaignScheduler s = mock(CampaignScheduler.class, withSettings().defaultAnswer(CALLS_REAL_METHODS));
        ReflectionTestUtils.setField(s, "postQueueRepository", repo);
        return s;
    }

    private PostQueue post(long id, String group, LocalDateTime at) {
        return PostQueue.builder().id(id).status("PENDING").targetGroupNames("GROUP_ONLY:" + group).scheduledAt(at).build();
    }

    @Test
    void emptyQueueStartsNowWithChosenGap() {
        LocalDateTime later = LocalDateTime.now().plusHours(1);
        PostQueue a = post(1, "dem", later), b = post(2, "dem", later), c = post(3, "dem", later);
        when(repo.findByStatusOrderByIdAsc("PENDING")).thenReturn(List.of(a, b, c));

        var result = scheduler().planNight(List.of(1L, 2L, 3L), 300);

        assertThat(a.getScheduledAt()).isBefore(LocalDateTime.now().plusMinutes(1));
        assertThat(Duration.between(a.getScheduledAt(), b.getScheduledAt())).isEqualTo(Duration.ofMinutes(5));
        assertThat(Duration.between(b.getScheduledAt(), c.getScheduledAt())).isEqualTo(Duration.ofMinutes(5));
        assertThat(result).containsEntry("updated", 3).containsEntry("firstAt", a.getScheduledAt()).containsEntry("lastAt", c.getScheduledAt());
    }

    @Test
    void fillsGapsWithoutMovingOrCrowdingWaitingPostsOfSameGroup() {
        LocalDateTime busyAt = LocalDateTime.now().plusMinutes(7).withNano(0);
        PostQueue old = post(9, "dem", busyAt), otherGroup = post(8, "khac", LocalDateTime.now().plusSeconds(30));
        PostQueue a = post(11, "dem", null), b = post(12, "dem", null);
        when(repo.findByStatusOrderByIdAsc("PENDING")).thenReturn(List.of(otherGroup, old, a, b));

        scheduler().planNight(List.of(11L, 12L), 300);

        assertThat(old.getScheduledAt()).isEqualTo(busyAt);
        assertThat(a.getScheduledAt()).isBefore(LocalDateTime.now().plusMinutes(1));
        assertThat(b.getScheduledAt()).isEqualTo(busyAt.plusMinutes(5));
    }

    @Test
    void everyTargetGroupMustAllowNightPosting() {
        List<String> night = List.of("dem");
        assertThat(PostingWindowService.onlyNightGroups("GROUP_ONLY:dem", night)).isTrue();
        assertThat(PostingWindowService.onlyNightGroups("GROUP_ONLY:dem,GROUP_ONLY:khac", night)).isFalse();
        assertThat(PostingWindowService.onlyNightGroups(null, night)).isFalse();
        assertThat(PostingWindowService.onlyNightGroups("GROUP_ONLY:dem", List.of())).isFalse();
    }
}
