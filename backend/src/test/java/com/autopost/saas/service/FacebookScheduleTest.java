package com.autopost.saas.service;

import com.autopost.saas.controller.FacebookScheduleController;
import com.autopost.saas.entity.*;
import com.autopost.saas.repository.*;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.server.ResponseStatusException;
import java.time.Instant;
import java.util.Optional;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

class FacebookScheduleTest {
    final long at = Instant.now().getEpochSecond() + 3600;
    final FacebookScheduleGateway gateway = new FacebookScheduleGateway();
    final MockRestServiceServer server = MockRestServiceServer.bindTo(
            (RestTemplate) ReflectionTestUtils.getField(gateway, "http")).build();

    @Test void schedulesUnpublishedPhotoAndConfirmsExactTime() {
        server.expect(requestTo("https://graph.facebook.com/v24.0/123/photos"))
                .andExpect(content().formDataContains(java.util.Map.of("published","false")))
                .andRespond(withSuccess("{\"id\":\"567\"}", MediaType.APPLICATION_JSON));
        server.expect(requestTo("https://graph.facebook.com/v24.0/123/feed"))
                .andExpect(content().formDataContains(java.util.Map.of("published","false",
                        "scheduled_publish_time",Long.toString(at),"attached_media[0]","{\"media_fbid\":\"567\"}")))
                .andRespond(withSuccess("{\"id\":\"123_456\"}", MediaType.APPLICATION_JSON));
        server.expect(anything()).andRespond(withSuccess("{\"is_published\":false,\"scheduled_publish_time\":"+at+"}",MediaType.APPLICATION_JSON));
        assertEquals("123_456", gateway.schedule("123","token","test","https://example.org/image.jpg",at));
        assertEquals("CONFIRMED", gateway.check("123_456","token",at));
        server.verify();
    }

    @Test void neverConfirmsWrongTimeOrMissingStatus() {
        for(String result : new String[]{"{\"is_published\":false,\"scheduled_publish_time\":1}", "{}", "{\"is_published\":true}"})
            server.expect(anything()).andRespond(withSuccess(result, MediaType.APPLICATION_JSON));
        assertEquals("UNKNOWN", gateway.check("123_456","token",at));
        assertEquals("UNKNOWN", gateway.check("123_456","token",at));
        assertEquals("PUBLISHED", gateway.check("123_456","token",at));
    }

    @Test void rejectsLocalTargetsPastTimesAndDuplicateRequests() {
        var users = mock(UserRepository.class);
        var accounts = mock(SocialAccountRepository.class);
        var receipts = mock(FacebookScheduleRepository.class);
        var graph = mock(FacebookScheduleGateway.class);
        var controller = new FacebookScheduleController(users, accounts, receipts, graph);
        when(users.findByEmail("user")).thenReturn(Optional.of(User.builder().id(1L).build()));
        var page = SocialAccount.builder().id(2L).platform("FACEBOOK_GROUP").accountType("PAGE_TOKEN")
                .platformAccountId("123").accessToken("token").build();
        when(accounts.findByIdAndUserId(2L,1L)).thenReturn(Optional.of(page));
        var request = new FacebookScheduleController.Request(2L,at,"text","");
        assertThrows(ResponseStatusException.class, () -> controller.schedule(request, () -> "user"));
        page.setPlatform("FACEBOOK_PAGE");
        assertThrows(ResponseStatusException.class, () -> controller.schedule(
                new FacebookScheduleController.Request(2L,0,"text",""), () -> "user"));
        when(receipts.saveAndFlush(any())).thenThrow(new DataIntegrityViolationException("duplicate"));
        assertEquals(409,assertThrows(ResponseStatusException.class,
                () -> controller.schedule(request, () -> "user")).getStatusCode().value());
        verifyNoInteractions(graph);
    }
}
