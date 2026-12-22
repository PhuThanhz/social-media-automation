package com.autopost.saas.service;

import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.entity.User;
import com.autopost.saas.repository.SocialAccountRepository;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class ViaNamedAfterPageTest {

    private final User owner = User.builder().id(1L).build();
    private final SocialAccountRepository repo = mock(SocialAccountRepository.class);
    private final SocialAccountService service = new SocialAccountService(repo, null, null, null, null, null);

    ViaNamedAfterPageTest() {
        when(repo.findByUserIdAndPlatform(1L, "FACEBOOK_PAGE")).thenReturn(List.of(acc(1L, "FACEBOOK_PAGE", "900", "Làm Phước Năm")));
    }

    @Test
    void newViaNeverTakesAPageName() {
        SocialAccount via = acc(null, "FACEBOOK_PROFILE", "99900000000022", "Làm Phước Năm");
        service.fixViaNamedAfterPage(via);
        assertThat(via.getPageName()).isEqualTo("Nick …0022");
    }

    @Test
    void renewingCookieKeepsTheOldViaName() {
        when(repo.findPageNameById(7L)).thenReturn("Nick An");
        SocialAccount via = acc(7L, "FACEBOOK_PROFILE", "99900000000023", "Làm Phước Năm");
        service.fixViaNamedAfterPage(via);
        assertThat(via.getPageName()).isEqualTo("Nick An");
    }

    @Test
    void realViaNamesAndPagesAreUntouched() {
        SocialAccount via = acc(8L, "FACEBOOK_PROFILE", "111", "Nick Bình");
        SocialAccount page = acc(9L, "FACEBOOK_PAGE", "900", "Làm Phước Năm");
        service.fixViaNamedAfterPage(via);
        service.fixViaNamedAfterPage(page);
        assertThat(via.getPageName()).isEqualTo("Nick Bình");
        assertThat(page.getPageName()).isEqualTo("Làm Phước Năm");
    }

    private SocialAccount acc(Long id, String platform, String uid, String name) {
        return SocialAccount.builder().id(id).user(owner).platform(platform).platformAccountId(uid).pageName(name).build();
    }
}
