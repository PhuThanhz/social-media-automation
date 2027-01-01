package com.autopost.saas.service;

import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.entity.User;
import com.autopost.saas.repository.FacebookPageAccessRepository;
import com.autopost.saas.repository.SocialAccountRepository;
import com.autopost.saas.util.FacebookPostIds;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/** Sự cố 29/12: thêm Trang vào Via thứ hai đã lấy mất kết nối của Via đang giữ Trang đó. */
class SavePageConnectionTest {

    private final User owner = User.builder().id(1L).build();
    private final SocialAccountRepository accounts = mock(SocialAccountRepository.class);
    private final SocialAccountService service = new SocialAccountService(accounts, null,
            mock(FacebookPageAccessRepository.class), null, null, null);
    private final SocialAccount ofViaA = page(1L, "PERSONAL_COOKIE", "c_user=111; xs=a", 10L);
    private final SocialAccount ofViaB = page(2L, "PERSONAL_COOKIE", "c_user=222; xs=b", 20L);

    @BeforeEach
    void setUp() {
        when(accounts.save(any())).thenAnswer(i -> i.getArgument(0));
        when(accounts.findByUserIdAndPlatformAndPlatformAccountId(any(), any(), any())).thenReturn(Optional.of(ofViaA));
    }

    @Test
    void addingPageToAnotherViaCreatesItsOwnConnection() {
        when(accounts.findByUserId(1L)).thenReturn(List.of(ofViaA, ofViaB));

        SocialAccount saved = service.saveAccount(page(null, "PERSONAL_COOKIE", "c_user=333; xs=c", 30L));

        assertThat(saved.getId()).isNull();
        assertThat(saved.getPostingIdentityAccountId()).isEqualTo(30L);
        assertThat(ofViaA.getAccessToken()).isEqualTo("c_user=111; xs=a");
        assertThat(ofViaA.getPostingIdentityAccountId()).isEqualTo(10L);
    }

    @Test
    void addingPageAgainToSameViaUpdatesThatConnection() {
        when(accounts.findByUserId(1L)).thenReturn(List.of(ofViaA, ofViaB));

        SocialAccount saved = service.saveAccount(page(null, "PERSONAL_COOKIE", "c_user=222; xs=moi", null));

        assertThat(saved).isSameAs(ofViaB);
        assertThat(ofViaB.getAccessToken()).isEqualTo("c_user=222; xs=moi");
        assertThat(ofViaB.getPostingIdentityAccountId()).isEqualTo(20L);
    }

    @Test
    void graphTokenAndCookieConnectionsNeverReplaceEachOther() {
        SocialAccount graph = page(3L, "PAGE_TOKEN", "EAAGcu", null);
        when(accounts.findByUserId(1L)).thenReturn(List.of(ofViaA, graph));

        assertThat(service.saveAccount(page(null, "PAGE_TOKEN", "EAAGmoi", null))).isSameAs(graph);
        assertThat(ofViaA.getAccountType()).isEqualTo("PERSONAL_COOKIE");
        assertThat(service.saveAccount(page(null, "PERSONAL_COOKIE", "c_user=333; xs=c", 30L)).getId()).isNull();
        assertThat(graph.getAccessToken()).isEqualTo("EAAGmoi");
    }

    @Test
    void factsGroupAllowsReposts() {
        assertThat(FacebookPostIds.isDuplicateExemptGroup("GROUP_ONLY:factsknowledgehub")).isTrue();
        assertThat(FacebookPostIds.isDuplicateExemptGroup("GROUP_ONLY:123456")).isFalse();
    }

    private SocialAccount page(Long id, String type, String token, Long viaId) {
        return SocialAccount.builder().id(id).user(owner).platform("FACEBOOK_PAGE").accountType(type)
                .platformAccountId("900").pageName("Trang Thử").accessToken(token).postingIdentityAccountId(viaId).tokenStatus("OK").build();
    }
}
