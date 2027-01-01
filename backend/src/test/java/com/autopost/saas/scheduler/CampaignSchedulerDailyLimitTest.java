package com.autopost.saas.scheduler;

import com.autopost.saas.entity.PostQueue;
import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.repository.PostQueueRepository;
import com.autopost.saas.repository.SocialAccountRepository;
import com.autopost.saas.service.NickThrottleService;
import com.autopost.saas.service.PostQueueService;
import com.autopost.saas.service.PostingWindowService;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Page đủ chỉ tiêu ngày không được làm kẹt Page khác dùng chung Via (22/12: đứng im từ 17:36). */
class CampaignSchedulerDailyLimitTest {

    @Test
    void pageDuChiTieuDuocDoiHetVaNhuongLuotChoPageKhac() {
        PostQueueRepository posts = mock(PostQueueRepository.class);
        SocialAccountRepository accounts = mock(SocialAccountRepository.class);
        PostQueueService service = mock(PostQueueService.class);
        PostingWindowService window = mock(PostingWindowService.class);
        NickThrottleService throttle = mock(NickThrottleService.class);
        when(window.get()).thenReturn(new PostingWindow(false, LocalTime.of(8, 0), LocalTime.of(22, 0), 240));

        SocialAccount full = account(1L, "du-chi-tieu");
        SocialAccount free = account(2L, "con-luot");
        when(accounts.findById(1L)).thenReturn(Optional.of(full));
        when(accounts.findById(2L)).thenReturn(Optional.of(free));
        when(service.isAtDailyLimit(argThat(a -> a != null && a.getId() == 1L))).thenReturn(true);
        when(service.deferToNextDay(anyLong())).thenReturn(true);

        LocalDateTime due = LocalDateTime.now().minusHours(3);
        List<PostQueue> pending = new ArrayList<>();
        for (long id = 1; id <= 30; id++) pending.add(post(id, due.plusSeconds(id), full, "GROUP_ONLY:" + id));
        pending.add(post(99L, due.plusHours(1), free, "GROUP_ONLY:99"));
        when(posts.findByStatusAndScheduledAtBeforeOrderByScheduledAtAscIdAsc(anyString(), any())).thenReturn(pending);

        CampaignScheduler scheduler = new CampaignScheduler(null, posts, null, accounts, null, service,
                null, null, null, window, throttle, null);
        scheduler.executePublishing();

        verify(service, times(30)).deferToNextDay(anyLong());
        verify(service, never()).deferToNextDay(99L);
        verify(service, timeout(3000)).publishPostNow(99L);
        verify(throttle, times(1)).recordStart(any(), anyLong());
        verify(service, times(1)).isAtDailyLimit(argThat(a -> a != null && a.getId() == 1L));
    }

    @Test
    void mayMatMangThiGiuNguyenBaiCho() {
        PostQueueRepository posts = mock(PostQueueRepository.class);
        PostQueueService service = mock(PostQueueService.class);
        PostingWindowService window = mock(PostingWindowService.class);
        com.autopost.saas.service.NetworkStatusService network = mock(com.autopost.saas.service.NetworkStatusService.class);
        when(window.get()).thenReturn(new PostingWindow(false, LocalTime.of(8, 0), LocalTime.of(22, 0), 240));
        when(posts.findByStatusAndScheduledAtBeforeOrderByScheduledAtAscIdAsc(anyString(), any()))
                .thenReturn(List.of(post(1L, LocalDateTime.now().minusHours(1), account(1L, "a"), "GROUP_ONLY:1")));
        when(network.isOnline()).thenReturn(false);

        CampaignScheduler scheduler = new CampaignScheduler(null, posts, null, mock(SocialAccountRepository.class), null, service,
                null, null, null, window, mock(NickThrottleService.class), null);
        scheduler.networkStatus = network;
        scheduler.executePublishing();

        verify(service, never()).publishPostNow(anyLong());
        verify(service, never()).isAtDailyLimit(any());
    }

    private static SocialAccount account(Long id, String page) {
        return SocialAccount.builder().id(id).platform("FACEBOOK_PAGE").platformAccountId(page).pageName(page)
                .accountType("PERSONAL_COOKIE").accessToken("c_user=1; xs=a").tokenStatus("OK").build();
    }

    private static PostQueue post(Long id, LocalDateTime at, SocialAccount acc, String group) {
        return PostQueue.builder().id(id).status("PENDING").scheduledAt(at).targetGroupNames(group)
                .targetFanpageId(acc.getPlatformAccountId() + ":PERSONAL_COOKIE:" + acc.getId()).build();
    }
}
