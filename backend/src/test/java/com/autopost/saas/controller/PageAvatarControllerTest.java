package com.autopost.saas.controller;

import com.autopost.saas.entity.*;
import com.autopost.saas.repository.*;
import org.junit.jupiter.api.Test;
import org.springframework.http.*;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.server.ResponseStatusException;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

class PageAvatarControllerTest {
    final UserRepository users = mock(UserRepository.class);
    final SocialAccountRepository accounts = mock(SocialAccountRepository.class);
    final PageAvatarController controller = new PageAvatarController(users, accounts);
    final MockRestServiceServer server = MockRestServiceServer.bindTo(
            (RestTemplate)ReflectionTestUtils.getField(controller,"graph")).build();
    final SocialAccount page = SocialAccount.builder().platform("FACEBOOK_PAGE")
            .accountType("PAGE_TOKEN").platformAccountId("123").accessToken("test").build();
    final PageAvatarController.Change request = new PageAvatarController.Change("123","https://example.org/avatar.jpg");

    PageAvatarControllerTest() {
        when(users.findByEmail("user")).thenReturn(Optional.of(User.builder().id(1L).build()));
        when(accounts.findByIdAndUserId(2L,1L)).thenReturn(Optional.of(page));
    }

    @Test void submitsOnlyToMetaAndChecksSuccess() {
        server.expect(requestTo("https://graph.facebook.com/v24.0/123/picture"))
            .andExpect(method(HttpMethod.POST)).andExpect(header("Authorization","Bearer test"))
            .andExpect(content().formDataContains(Map.of("picture",request.picture())))
            .andRespond(withSuccess("{\"success\":true}",MediaType.APPLICATION_JSON));
        server.expect(anything()).andRespond(withBadRequest().contentType(MediaType.APPLICATION_JSON)
            .body("{\"error\":{\"code\":324}}"));
        server.expect(anything()).andRespond(withSuccess("{}",MediaType.APPLICATION_JSON));
        assertEquals("OK",controller.change(2L,request,()->"user").state());
        assertEquals(324,controller.change(2L,request,()->"user").code());
        assertEquals("UNKNOWN",controller.change(2L,request,()->"user").state());
        server.verify();
    }

    @Test void refusesWrongAccountAndInvalidImages() {
        assertThrows(ResponseStatusException.class,()->controller.change(2L,request,null));
        assertThrows(ResponseStatusException.class,()->controller.change(3L,request,()->"user"));
        assertThrows(ResponseStatusException.class,()->controller.change(2L,
            new PageAvatarController.Change("123","file:///test.jpg"),()->"user"));
        page.setPlatformAccountId("456");
        assertThrows(ResponseStatusException.class,()->controller.change(2L,request,()->"user"));
        page.setPlatformAccountId("123");
        page.setAccountType("PERSONAL_COOKIE");
        assertThrows(ResponseStatusException.class,()->controller.change(2L,request,()->"user"));
        server.verify();
    }
}
