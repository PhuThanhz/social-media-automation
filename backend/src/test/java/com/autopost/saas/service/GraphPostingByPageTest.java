package com.autopost.saas.service;

import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.entity.User;
import com.autopost.saas.repository.SocialAccountRepository;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class GraphPostingByPageTest {

    private final User owner = User.builder().id(1L).build();
    private final SocialAccountRepository repo = mock(SocialAccountRepository.class);
    private final SocialAccountService service = new SocialAccountService(repo, null, null, null, null, null);

    private SocialAccount page(Long id, String pageId, String graphId, Boolean on) {
        return SocialAccount.builder().id(id).user(owner).platform("FACEBOOK_PAGE").accountType("PERSONAL_COOKIE")
                .platformAccountId(pageId).pageName("Trang " + pageId).accessToken("c_user=" + id).graphPageId(graphId).graphPosting(on).build();
    }

    private void given(SocialAccount... all) {
        when(repo.findByUserId(1L)).thenReturn(List.of(all));
        for (SocialAccount a : all) when(repo.findByIdAndUserId(a.getId(), 1L)).thenReturn(Optional.of(a));
        when(repo.findByAccountTypeAndPlatformAccountId("PAGE_TOKEN", "G1")).thenReturn(List.of(
                SocialAccount.builder().id(99L).user(owner).accountType("PAGE_TOKEN").platformAccountId("G1").accessToken("t").tokenStatus("OK").build()));
    }

    @Test
    void oneSwitchCoversEveryViaOfThePage() {
        SocialAccount old = page(1L, "P1", "G1", null), fresh = page(2L, "P1", null, null), other = page(3L, "P2", null, null);
        given(old, fresh, other);
        service.setGraphPosting(1L, 2L, true); // bấm từ Via mới, chưa biết ID Graph
        assertThat(List.of(old.getGraphPosting(), fresh.getGraphPosting())).containsOnly(true);
        assertThat(fresh.getGraphPageId()).isEqualTo("G1");
        assertThat(other.getGraphPosting()).isNull();
        service.setGraphPosting(1L, 1L, false);
        assertThat(List.of(old.getGraphPosting(), fresh.getGraphPosting())).containsOnly(false);
    }

    @Test
    void pausedPageWithTheSameNameDoesNotBlockButActiveOneDoes() {
        SocialAccount real = page(1L, "P1", "G1", null), twin = page(2L, "P2", "G1", null);
        given(real, twin);
        assertThatThrownBy(() -> service.setGraphPosting(1L, 1L, true)).hasMessageContaining("cùng tên");
        twin.setPaused(true);
        service.setGraphPosting(1L, 1L, true);
        assertThat(real.getGraphPosting()).isTrue();
        assertThat(twin.getGraphPosting()).isNull();
        assertThatThrownBy(() -> service.setGraphPosting(1L, 2L, true)).hasMessageContaining("cùng tên"); // không bật ngược từ page trùng tên
    }

    @Test
    void viaAddedLaterFollowsThePageButManualOffStays() {
        SocialAccount on = page(1L, "P1", "G1", true), fresh = page(2L, "P1", null, null), off = page(3L, "P1", "G1", false), plain = page(4L, "P2", null, null);
        assertThat(SocialAccountService.inheritGraphPosting(List.of(on, fresh, off, plain))).containsExactly(fresh);
        assertThat(fresh.getGraphPageId()).isEqualTo("G1");
        assertThat(off.getGraphPosting()).isFalse();
        assertThat(plain.getGraphPosting()).isNull();
        // hai ID Graph khác nhau trên cùng Trang → không đoán
        assertThat(SocialAccountService.inheritGraphPosting(List.of(on, page(5L, "P1", "G2", null)))).isEmpty();
    }
}
