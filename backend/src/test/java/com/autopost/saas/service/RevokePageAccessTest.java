package com.autopost.saas.service;

import com.autopost.saas.entity.FacebookPageAccess;
import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.entity.User;
import com.autopost.saas.repository.FacebookPageAccessRepository;
import com.autopost.saas.repository.SocialAccountRepository;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class RevokePageAccessTest {

    private final User owner = User.builder().id(1L).build();
    private final SocialAccountRepository repo = mock(SocialAccountRepository.class);
    private final FacebookPageAccessRepository accessRepo = mock(FacebookPageAccessRepository.class);
    private final SocialAccountService service = new SocialAccountService(repo, null, accessRepo, null, null, null);

    @Test
    void deletingWrongCoAdminConnectionMarksAccessNoAccess() {
        SocialAccount real = page(172L, "c_user=999000000000009");
        SocialAccount wrong = page(209L, "c_user=99900000000020");
        SocialAccount viaProfile = SocialAccount.builder().id(175L).user(owner).platform("FACEBOOK_PROFILE")
                .platformAccountId("99900000000020").accessToken("c_user=99900000000020").build();
        when(repo.findByUserId(1L)).thenReturn(List.of(real, wrong, viaProfile));
        FacebookPageAccess access = FacebookPageAccess.builder().personalProfileId("99900000000020")
                .pageId("99900000000021").verificationStatus("VERIFIED").active(true).build();
        when(accessRepo.findByUserIdAndPersonalProfileIdAndPageId(1L, "99900000000020", "99900000000021"))
                .thenReturn(Optional.of(access));

        service.revokePageAccessIfLastConnection(wrong);

        assertThat(access.isActive()).isFalse();
        assertThat(access.getVerificationStatus()).isEqualTo("NO_ACCESS");
        // source_account_id NOT NULL: bản ghi gắn sang nick Via để không làm hỏng giao dịch xoá
        assertThat(access.getSourceAccount()).isSameAs(viaProfile);
        verify(accessRepo).save(access);
    }

    @Test
    void keepsAccessWhenAnotherConnectionOfSameNickAndPageRemains() {
        SocialAccount a = page(10L, "c_user=111");
        SocialAccount b = page(11L, "xs=1; c_user=111");
        when(repo.findByUserId(1L)).thenReturn(List.of(a, b));

        service.revokePageAccessIfLastConnection(a);

        verify(accessRepo, never()).save(any());
    }

    private SocialAccount page(Long id, String cookie) {
        return SocialAccount.builder().id(id).user(owner).platform("FACEBOOK_PAGE").accountType("PERSONAL_COOKIE")
                .platformAccountId("99900000000021").pageName("Về Nhà Đi Meow").accessToken(cookie).build();
    }
}
