package com.autopost.saas.service;

import com.autopost.saas.controller.SocialAccountController;
import com.autopost.saas.dto.FacebookPageAccessDto;
import com.autopost.saas.entity.FacebookPageAccess;
import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.entity.User;
import com.autopost.saas.repository.FacebookPageAccessRepository;
import com.autopost.saas.repository.SocialAccountRepository;
import com.autopost.saas.repository.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

/** Sự cố 28/12: quét Trang của 1 Via đã kéo kết nối của nick khác sang và dựng lại kết nối người dùng vừa xoá. */
class PageScanOwnershipTest {

    private static final String NEW_COOKIE = "c_user=111; xs=moi";
    private final User owner = User.builder().id(1L).build();
    private final SocialAccountRepository accounts = mock(SocialAccountRepository.class);
    private final FacebookPageAccessRepository accessRepo = mock(FacebookPageAccessRepository.class);
    private final FacebookPageAuditService service = new FacebookPageAuditService(accessRepo, accounts);
    private final SocialAccount via = SocialAccount.builder().id(265L).user(owner).platform("FACEBOOK_PROFILE")
            .accountType("PERSONAL_PROFILE_COOKIE").platformAccountId("111").pageName("Nick Bình").tokenStatus("OK").accessToken(NEW_COOKIE).build();

    @BeforeEach
    void setUp() {
        ReflectionTestUtils.setField(service, "workerBaseUrl", "http://worker");
        when(accounts.findByIdAndUserId(265L, 1L)).thenReturn(Optional.of(via));
        when(accessRepo.save(any())).thenAnswer(i -> i.getArgument(0));
        RestTemplate rest = (RestTemplate) ReflectionTestUtils.getField(service, "auditRestTemplate");
        MockRestServiceServer.bindTo(rest).build().expect(requestTo("http://worker/api/scan-managed-pages")).andRespond(withSuccess("""
                {"success":true,"personalProfileId":"111","profileName":"Những người bạn có thể biết","scanComplete":true,
                 "pages":[{"pageId":"900","name":"Trang Thử","verificationStatus":"VERIFIED"}]}""", MediaType.APPLICATION_JSON));
    }

    @Test
    void scanNeverTakesOverConnectionsOfAnotherNickEvenWhenExpired() {
        SocialAccount expired = page(164L, "PERSONAL_COOKIE", "c_user=222; xs=cu", 165L, "EXPIRED");
        SocialAccount graph = page(300L, "PAGE_TOKEN", "EAAGtoken", null, "OK");
        SocialAccount own = page(266L, "PERSONAL_COOKIE", "c_user=111; xs=cu", 265L, "EXPIRED");
        when(accounts.findByUserId(1L)).thenReturn(List.of(via, expired, graph, own));

        service.scanManagedPages(1L, 265L, false);

        assertThat(expired.getAccessToken()).isEqualTo("c_user=222; xs=cu");
        assertThat(expired.getPostingIdentityAccountId()).isEqualTo(165L);
        assertThat(expired.getTokenStatus()).isEqualTo("EXPIRED");
        assertThat(graph.getAccessToken()).isEqualTo("EAAGtoken");
        assertThat(own.getAccessToken()).isEqualTo(NEW_COOKIE);
        assertThat(own.getTokenStatus()).isEqualTo("OK");
        verify(accounts, never()).save(expired);
        verify(accounts, never()).save(graph);
    }

    @Test
    void pageRemovedByUserStaysRemovedAfterRescan() {
        FacebookPageAccess removed = FacebookPageAccess.builder().pageId("900").personalProfileId("111").verificationStatus("NO_ACCESS")
                .verificationMessage(SocialAccountService.REMOVED_BY_USER_PREFIX + " page này của nick — không tự tạo lại.").active(false).build();
        when(accessRepo.findByUserIdAndPersonalProfileIdAndPageId(1L, "111", "900")).thenReturn(Optional.of(removed));

        service.scanManagedPages(1L, 265L, false);

        assertThat(removed.getVerificationStatus()).isEqualTo("NO_ACCESS");
        assertThat(removed.isActive()).isFalse();

        service.restoreRemovedPage(1L, 265L, "900");
        assertThat(removed.getVerificationStatus()).isEqualTo("DISCOVERED");
    }

    @Test
    void scanKeepsTheNickNameKnownByTheApp() {
        assertThat(service.scanManagedPages(1L, 265L, false).getProfileName()).isEqualTo("Nick Bình");
    }

    @Test
    void automaticImportTakesOnlyVerifiedPagesButPickedPagesAreAllowed() {
        assertThat(imported(List.of(dto("900", "VERIFIED"), dto("901", "DISCOVERED")), Map.of())).containsExactly("900");
        assertThat(imported(List.of(dto("900", "VERIFIED"), dto("901", "DISCOVERED")),
                Map.of("pageIds", List.of("901"), "includeUnverified", true))).containsExactly("901");
        assertThat(imported(IntStream.range(0, 31).mapToObj(i -> dto("9" + i, "VERIFIED")).toList(), Map.of())).isEmpty();
    }

    private List<String> imported(List<FacebookPageAccessDto> found, Map<String, Object> body) {
        SocialAccountService accountService = mock(SocialAccountService.class);
        FacebookPageAuditService audit = mock(FacebookPageAuditService.class);
        UserRepository users = mock(UserRepository.class);
        when(users.findByEmail(any())).thenReturn(Optional.of(owner));
        when(accountService.getAccountsByUserId(1L)).thenReturn(new ArrayList<>(List.of(via)));
        when(audit.getManagedPages(1L, 265L)).thenReturn(found);
        new SocialAccountController(accountService, audit, null, null, users, null, null).importManagedPages(265L, body, null);
        ArgumentCaptor<SocialAccount> saved = ArgumentCaptor.forClass(SocialAccount.class);
        verify(accountService, atLeast(0)).saveAccount(saved.capture());
        return saved.getAllValues().stream().map(SocialAccount::getPlatformAccountId).toList();
    }

    private static FacebookPageAccessDto dto(String pageId, String status) {
        return FacebookPageAccessDto.builder().pageId(pageId).pageName("Trang " + pageId).verificationStatus(status).build();
    }

    private SocialAccount page(Long id, String type, String token, Long identity, String status) {
        return SocialAccount.builder().id(id).user(owner).platform("FACEBOOK_PAGE").accountType(type).platformAccountId("900")
                .pageName("Trang Thử").accessToken(token).postingIdentityAccountId(identity).tokenStatus(status).build();
    }
}
