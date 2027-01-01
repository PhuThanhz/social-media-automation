package com.autopost.saas.service;

import com.autopost.saas.entity.PostQueue;
import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.repository.FacebookPageAccessRepository;
import com.autopost.saas.repository.PostQueueGroupResultRepository;
import com.autopost.saas.repository.PostQueueRepository;
import com.autopost.saas.repository.SocialAccountRepository;
import org.junit.jupiter.api.Test;

import java.util.Collections;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** 19/12: Trang vẫn trong Nhóm, chỉ Via Phu Thanh bị đẩy ra → chuyển bài sang Via đăng được (Thành An). */
class PostQueueServiceGroupBlockHoldTest {

    private static final String PAGE = "99900000000015";
    private static final String GROUPS = "GROUP_ONLY:factsknowledgehub";
    private static final String BLOCKED =
            "Lỗi Playwright Worker: 500 : {\"success\":false,\"error\":\"PAGE_NOT_IN_GROUP: Nick này không dùng được Trang \\\"Làm Phước Sáu\\\" trong Nhóm factsknowledgehub — với nick này Trang coi như chưa gia nhập Nhóm.\"}";

    private final PostQueueRepository repo = mock(PostQueueRepository.class);
    private final SocialAccountRepository socialAccountRepository = mock(SocialAccountRepository.class);
    private final PostQueueService service = spy(new PostQueueService(
            repo, socialAccountRepository, mock(PostQueueGroupResultRepository.class),
            mock(FacebookGraphApiService.class), mock(GeminiService.class), mock(FacebookPageAccessRepository.class),
            mock(WorkerRouterService.class), new ViaCookieFollowService(socialAccountRepository),
            new NickThrottleService(), mock(SocialAccountService.class)));

    private static SocialAccount conn(long id) {
        SocialAccount a = new SocialAccount();
        a.setId(id);
        a.setPlatformAccountId(PAGE);
        a.setAccountType("PERSONAL_COOKIE");
        a.setPageName("Làm Phước Sáu");
        a.setTokenStatus("OK");
        return a;
    }

    private static PostQueue post(String target, String groups) {
        PostQueue p = new PostQueue();
        p.setId(18514L);
        p.setTargetFanpageId(target);
        p.setTargetGroupNames(groups);
        return p;
    }

    private static List<Object[]> outcome(String status, String err) {
        return Collections.singletonList(new Object[]{status, err});
    }

    @Test
    void movesPostsToViaThatAlreadyPostedInThisGroup() {
        SocialAccount phuThanh = conn(228), huynh = conn(223), thanhAn = conn(247);
        doReturn(List.of(phuThanh, huynh, thanhAn)).when(service).findCandidatePostingAccountsForPage(any(), eq(PAGE), isNull());
        when(repo.latestGroupOutcomeForConnection(anyString(), eq(GROUPS))).thenReturn(List.of());
        when(repo.latestGroupOutcomeForConnection(eq("247"), eq(GROUPS))).thenReturn(outcome("PUBLISHED", null));
        when(repo.moveGroupPostsToVia(eq(18514L), eq(PAGE + ":PERSONAL_COOKIE:228"), eq(GROUPS), eq(PAGE + ":PERSONAL_COOKIE:247")))
                .thenReturn(13);

        PostQueueService.ViaGroupReroute r = service.rerouteIfViaBlockedFromGroup(
                post(PAGE + ":PERSONAL_COOKIE:228", GROUPS), BLOCKED, phuThanh, 1L);

        assertThat(r.alt().getId()).isEqualTo(247L);
        assertThat(r.moved()).isEqualTo(13);
        assertThat(service.isViaBlockedForGroup(phuThanh, GROUPS)).isTrue();
        assertThat(service.isViaBlockedForGroup(thanhAn, GROUPS)).isFalse();
        verify(repo, never()).holdPendingForPageGroup(anyLong(), anyString(), anyString(), anyString());
    }

    @Test
    void holdsWhenNoOtherViaCanUseThePageInThisGroup() {
        SocialAccount phuThanh = conn(228), thanhAn = conn(247);
        doReturn(List.of(phuThanh, thanhAn)).when(service).findCandidatePostingAccountsForPage(any(), eq(PAGE), isNull());
        when(repo.latestGroupOutcomeForConnection(eq("247"), eq(GROUPS)))
                .thenReturn(outcome("FAILED", "Lỗi danh tính Page \"Làm Phước Sáu\": chưa tham gia hoặc chưa được duyệt trong Nhóm này."));
        when(repo.holdPendingForPageGroup(eq(18514L), eq(GROUPS), eq(PAGE + ":"), anyString())).thenReturn(5);

        PostQueueService.ViaGroupReroute r = service.rerouteIfViaBlockedFromGroup(
                post(PAGE + ":PERSONAL_COOKIE:228", GROUPS), BLOCKED, phuThanh, 1L);

        assertThat(r.alt()).isNull();
        assertThat(r.held()).isEqualTo(5);
    }

    @Test
    void ignoresOtherErrorsAndNonGroupOnlyPosts() {
        SocialAccount phuThanh = conn(228);
        assertThat(service.rerouteIfViaBlockedFromGroup(post(PAGE + ":PERSONAL_COOKIE:228", GROUPS),
                "Không thể mở Modal tạo bài viết trên giao diện Facebook sau 4 lần thử!", phuThanh, 1L)).isNull();
        assertThat(service.rerouteIfViaBlockedFromGroup(post(PAGE + ":PERSONAL_COOKIE:228", "999000000000016"),
                BLOCKED, phuThanh, 1L)).isNull();
        assertThat(service.isViaBlockedForGroup(phuThanh, "999000000000016")).isFalse();
    }

    private static final String SAME_IMAGE = "fna.fbcdn.net/v/t39.99422-6/937097270_9990000000000017_9990000000000000018_n.png?oh=1";

    private void publishedEarlier(String groups) {
        when(repo.findRecentContentInGroup(eq(groups), any(), any())).thenReturn(Collections.singletonList(
                new Object[]{18244L, "GAN TRỜI RỒI", "https://scontent.fhan4-1." + SAME_IMAGE, java.time.LocalDateTime.of(2026, 12, 17, 19, 20)}));
    }

    private static PostQueue repost(String groups) {
        PostQueue p = post(PAGE + ":PERSONAL_COOKIE:223", groups);
        p.setStatus("PENDING");
        p.setContent("caption khác");
        p.setMediaUrls("https://scontent.fsgn5-3." + SAME_IMAGE);
        return p;
    }

    @Test
    void holdsSameContentInSameGroupUntilUserApproves() {
        publishedEarlier("GROUP_ONLY:999000000000019");
        PostQueue p = repost("GROUP_ONLY:999000000000019");
        assertThat(service.holdIfRepostInGroup(p)).isTrue();
        assertThat(p.getStatus()).isEqualTo("PENDING_APPROVAL");
        assertThat(p.getErrorMessage()).contains("#18244").contains("19:20 17/12");
        // người dùng bấm Duyệt: ghi chú còn nguyên → không giữ lại lần nữa
        p.setStatus("PENDING");
        assertThat(service.holdIfRepostInGroup(p)).isFalse();
    }

    @Test
    void heldDuplicateIsReportedAsNotSentExactlyOnce() {
        publishedEarlier("GROUP_ONLY:999000000000019");
        PostQueue p = repost("GROUP_ONLY:999000000000019");
        when(repo.acquireLease(eq(p.getId()), any(), any(), any(), any())).thenReturn(1);
        when(repo.findByIdWithCampaignAndUser(p.getId())).thenReturn(java.util.Optional.of(p));

        assertThat(service.publishPostNow(p.getId())).isFalse();
        assertThat(p.getStatus()).isEqualTo("PENDING_APPROVAL");
        assertThat(service.consumeSkippedAsDuplicate(p.getId())).isTrue();
        assertThat(service.consumeSkippedAsDuplicate(p.getId())).isFalse();
    }

    /** Link đã đăng trong nhóm thì huỷ; lấy từ Kho xào lại thì qua được, nhưng đăng gần đây vẫn giữ chờ duyệt. */
    @Test
    void recycledPostIsNotCancelledAsDuplicateLink() {
        publishedEarlier("GROUP_ONLY:999000000000019");
        for (Boolean recycled : new Boolean[]{null, true}) {
            PostQueue p = repost("GROUP_ONLY:999000000000019");
            p.setOriginalUrl("https://www.threads.com/@a/post/abc");
            p.setRecycled(recycled);
            when(repo.acquireLease(eq(p.getId()), any(), any(), any(), any())).thenReturn(1);
            when(repo.findByIdWithCampaignAndUser(p.getId())).thenReturn(java.util.Optional.of(p));
            when(repo.existsActiveOrPublishedDuplicate(any(), any(), any())).thenReturn(true);
            assertThat(service.publishPostNow(p.getId())).isFalse();
            assertThat(p.getStatus()).isEqualTo(recycled == null ? "CANCELLED" : "PENDING_APPROVAL");
        }
    }

    @Test
    void repostAllowedInExemptGroup() {
        publishedEarlier("GROUP_ONLY:263510030791508");
        assertThat(service.holdIfRepostInGroup(repost("GROUP_ONLY:263510030791508"))).isFalse();
    }

    @Test
    void networkDownRequeuesInsteadOfFailing() {
        PostQueue p = post(PAGE + ":PERSONAL_COOKIE:228", GROUPS);
        p.setStatus("PROCESSING");
        assertThat(service.requeueIfNetworkDown(p, "Lỗi Playwright Worker: 500 : {\"error\":\"Chỉ tải được 0/1 media. Đã dừng đăng Group\"}")).isFalse();
        assertThat(p.getStatus()).isEqualTo("PROCESSING");
        assertThat(service.requeueIfNetworkDown(p, "Lỗi Playwright Worker: 500 : {\"error\":\"MAY_MAT_MANG: Chỉ tải được 0/1 media.\"}")).isTrue();
        assertThat(p.getStatus()).isEqualTo("PENDING");
        assertThat(p.getScheduledAt()).isAfter(java.time.LocalDateTime.now().plusMinutes(2));
    }

    @Test
    void sendsOnlyVerifiedFacebookNamesOfThePage() {
        FacebookPageAccessRepository access = mock(FacebookPageAccessRepository.class);
        PostQueueService s = new PostQueueService(repo, socialAccountRepository, mock(PostQueueGroupResultRepository.class),
                mock(FacebookGraphApiService.class), mock(GeminiService.class), access, mock(WorkerRouterService.class),
                new ViaCookieFollowService(socialAccountRepository), new NickThrottleService(), mock(SocialAccountService.class));
        when(access.findByPageIdAndActiveTrue(PAGE)).thenReturn(List.of(
                com.autopost.saas.entity.FacebookPageAccess.builder().pageName("Trang Mới").verificationStatus("VERIFIED").build(),
                com.autopost.saas.entity.FacebookPageAccess.builder().pageName("Tự khai").verificationStatus("DISCOVERED").build()));
        assertThat(s.facebookPageNames(PAGE)).containsExactly("Trang Mới");
        assertThat(s.facebookPageNames(null)).isEmpty();
    }
}
