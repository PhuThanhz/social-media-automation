package com.autopost.saas.scheduler;

import com.autopost.saas.entity.PostQueue;
import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.repository.PostQueueRepository;
import com.autopost.saas.repository.SocialAccountRepository;
import com.autopost.saas.service.NickThrottleService;
import com.autopost.saas.service.PostQueueService;
import com.autopost.saas.service.PostingWindowService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.after;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Bài trùng bị giữ không được làm nick nghỉ như vừa đăng (24/12: 4 bài trùng làm nick đứng im 20 phút). */
class CampaignSchedulerDuplicateSkipTest {
    private final PostQueueRepository posts = mock(PostQueueRepository.class);
    private final PostQueueService service = mock(PostQueueService.class);
    private final NickThrottleService throttle = new NickThrottleService();
    private final SocialAccount nick = SocialAccount.builder().id(1L).platform("FACEBOOK_PAGE").platformAccountId("trang")
            .pageName("trang").accountType("PERSONAL_COOKIE").accessToken("c_user=1; xs=a").tokenStatus("OK").build();
    private CampaignScheduler scheduler;

    @BeforeEach
    void setUp() {
        SocialAccountRepository accounts = mock(SocialAccountRepository.class);
        when(accounts.findById(1L)).thenReturn(Optional.of(nick));
        PostingWindowService window = mock(PostingWindowService.class);
        when(window.get()).thenReturn(new PostingWindow(false, LocalTime.of(8, 0), LocalTime.of(22, 0), 240));
        scheduler = new CampaignScheduler(null, posts, null, accounts, null, service, null, null, null, window, throttle, null);
    }

    private void tick(long postId) {
        PostQueue post = PostQueue.builder().id(postId).status("PENDING").scheduledAt(LocalDateTime.now().minusHours(1))
                .targetGroupNames("GROUP_ONLY:" + postId).targetFanpageId("trang:PERSONAL_COOKIE:1").build();
        when(posts.findByStatusAndScheduledAtBeforeOrderByScheduledAtAscIdAsc(anyString(), any())).thenReturn(List.of(post));
        scheduler.executePublishing();
    }

    private int starts() {
        return throttle.startsInLastHour(NickThrottleService.nickKey(nick), System.currentTimeMillis());
    }

    @Test
    void baiTrungBiGiuThiDangNgayBaiKe() throws Exception {
        when(service.consumeSkippedAsDuplicate(1L)).thenReturn(true);
        tick(1L);
        verify(service, timeout(3000)).consumeSkippedAsDuplicate(1L);
        for (int i = 0; i < 100 && starts() > 0; i++) Thread.sleep(20);
        assertThat(starts()).as("không tính vào số bài mỗi giờ").isZero();
        Thread.sleep(100); // chờ luồng đăng nhả khoá của nick

        tick(2L);
        verify(service, timeout(3000)).publishPostNow(2L);
    }

    @Test
    void baiDangThatThiNickVanPhaiNghi() throws Exception {
        tick(1L);
        verify(service, timeout(3000)).consumeSkippedAsDuplicate(1L);
        Thread.sleep(100);
        tick(2L);
        verify(service, after(300).never()).publishPostNow(2L);
        assertThat(starts()).isEqualTo(1);
    }
}
