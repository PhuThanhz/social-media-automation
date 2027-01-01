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
import java.util.List;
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

    final MockRestServiceServer slowServer = MockRestServiceServer.bindTo(
            (RestTemplate) ReflectionTestUtils.getField(gateway, "slow")).build();
    final byte[] bytes = new byte[]{1, 2, 3};

    @Test void schedulesUnpublishedPhotosAndConfirmsExactTime() {
        for (String id : new String[]{"567", "568"})
            server.expect(requestTo("https://graph.facebook.com/v24.0/123/photos"))
                    .andExpect(method(org.springframework.http.HttpMethod.POST))
                    .andExpect(content().multipartDataContains(java.util.Map.of("published","false","temporary","true")))
                    .andRespond(withSuccess("{\"id\":\"" + id + "\"}", MediaType.APPLICATION_JSON));
        server.expect(requestTo("https://graph.facebook.com/v24.0/123/feed"))
                .andExpect(content().formDataContains(java.util.Map.of("published","false",
                        "scheduled_publish_time",Long.toString(at),"attached_media[0]","{\"media_fbid\":\"567\"}",
                        "attached_media[1]","{\"media_fbid\":\"568\"}")))
                .andRespond(withSuccess("{\"id\":\"123_456\"}", MediaType.APPLICATION_JSON));
        server.expect(anything()).andRespond(withSuccess("{\"is_published\":false,\"scheduled_publish_time\":"+at+"}",MediaType.APPLICATION_JSON));
        var photo = new FacebookScheduleGateway.MediaFile(bytes, "photo.jpg", false);
        assertEquals("123_456", gateway.schedule("123","token","test",List.of(photo, photo),at));
        assertEquals("CONFIRMED", gateway.check("123_456","token",at,false));
        server.verify();
    }

    @Test void schedulesVideoAndReadsIsoScheduleTime() {
        slowServer.expect(requestTo("https://graph-video.facebook.com/v24.0/123/videos"))
                .andExpect(content().multipartDataContains(java.util.Map.of("published","false",
                        "scheduled_publish_time",Long.toString(at),"description","clip")))
                .andRespond(withSuccess("{\"id\":\"999\"}", MediaType.APPLICATION_JSON));
        String iso = java.time.OffsetDateTime.ofInstant(Instant.ofEpochSecond(at), java.time.ZoneOffset.UTC)
                .format(java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ssxx"));
        server.expect(requestTo("https://graph.facebook.com/v24.0/999?fields=published,scheduled_publish_time"))
                .andRespond(withSuccess("{\"published\":false,\"scheduled_publish_time\":\"" + iso + "\"}", MediaType.APPLICATION_JSON));
        var video = new FacebookScheduleGateway.MediaFile(bytes, "video.mp4", true);
        var photo = new FacebookScheduleGateway.MediaFile(bytes, "photo.jpg", false);
        assertEquals("999", gateway.schedule("123","token","clip",List.of(photo, video),at));
        assertEquals("CONFIRMED", gateway.check("999","token",at,true));
        slowServer.verify();
        server.verify();
    }

    @Test void neverConfirmsWrongTimeOrMissingStatus() {
        for(String result : new String[]{"{\"is_published\":false,\"scheduled_publish_time\":1}", "{}", "{\"is_published\":true}"})
            server.expect(anything()).andRespond(withSuccess(result, MediaType.APPLICATION_JSON));
        assertEquals("UNKNOWN", gateway.check("123_456","token",at,false));
        assertEquals("UNKNOWN", gateway.check("123_456","token",at,false));
        assertEquals("PUBLISHED", gateway.check("123_456","token",at,false));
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

    @Test void brokenMediaLinkFailsBeforeReservingAndReportsWhy() {
        var users = mock(UserRepository.class);
        var accounts = mock(SocialAccountRepository.class);
        var receipts = mock(FacebookScheduleRepository.class);
        var graph = mock(FacebookScheduleGateway.class);
        var controller = new FacebookScheduleController(users, accounts, receipts, graph);
        when(users.findByEmail("user")).thenReturn(Optional.of(User.builder().id(1L).build()));
        when(accounts.findByIdAndUserId(2L,1L)).thenReturn(Optional.of(SocialAccount.builder().id(2L)
                .platform("FACEBOOK_PAGE").accountType("PAGE_TOKEN").platformAccountId("123").accessToken("token").build()));
        when(graph.download(anyString(), anyBoolean())).thenThrow(new IllegalArgumentException("Không tải được ảnh: 404"));
        var request = new FacebookScheduleController.Request(2L, at, "", "",
                List.of(new FacebookScheduleController.MediaRef("https://cdn.example.org/a.jpg", "image")));
        var error = assertThrows(ResponseStatusException.class, () -> controller.schedule(request, () -> "user"));
        assertEquals(422, error.getStatusCode().value());
        assertEquals("Không tải được ảnh: 404", controller.rejected(error).getBody().get("message"));
        verify(receipts, never()).saveAndFlush(any());
        verify(graph, never()).schedule(any(), any(), any(), any(), anyLong());
    }

    private final FacebookScheduleRepository rows = mock(FacebookScheduleRepository.class);
    private final FacebookScheduleGateway fb = mock(FacebookScheduleGateway.class);

    private FacebookScheduleController withRow(FacebookSchedule row) {
        var users = mock(UserRepository.class);
        var accounts = mock(SocialAccountRepository.class);
        when(users.findByEmail("user")).thenReturn(Optional.of(User.builder().id(1L).build()));
        when(accounts.findByIdAndUserId(2L,1L)).thenReturn(Optional.of(SocialAccount.builder().id(2L)
                .platform("FACEBOOK_PAGE").accountType("PAGE_TOKEN").platformAccountId("123").accessToken("token").build()));
        when(rows.findByIdAndOwnerId(9L,1L)).thenReturn(Optional.of(row));
        when(rows.save(any())).thenAnswer(i -> i.getArgument(0));
        return new FacebookScheduleController(users, accounts, rows, fb);
    }

    private FacebookSchedule row(String state, long publishAt) {
        var r = new FacebookSchedule();
        r.setId(9L); r.setOwnerId(1L); r.setAccountId(2L); r.setPageId("123"); r.setRemoteId("123_456");
        r.setState(state); r.setPublishAt(publishAt); r.setMessage("cũ"); r.setFingerprint("x");
        return r;
    }

    @Test void deletesWaitingPostOnFacebookThenLocally() {
        var r = row("CONFIRMED", at);
        var c = withRow(r);
        when(fb.check("123_456","token",at,false)).thenReturn("CONFIRMED");
        assertEquals(true, c.delete(9L, false, () -> "user").get("remote"));
        var order = inOrder(fb, rows);
        order.verify(fb).delete("123_456","token");
        order.verify(rows).delete(r);
    }

    @Test void neverDeletesPublishedPostsOnFacebook() {
        for (var r : List.of(row("PUBLISHED", at), row("UNKNOWN", at - 7200), row("REJECTED", at)))
            assertEquals(false, withRow(r).delete(9L, false, () -> "user").get("remote"));
        // Facebook vừa đăng sớm hơn máy biết: không xoá gì cả, chỉ sửa trạng thái
        var early = row("CONFIRMED", at);
        var c = withRow(early);
        when(fb.check("123_456","token",at,false)).thenReturn("PUBLISHED");
        assertThrows(ResponseStatusException.class, () -> c.delete(9L, false, () -> "user"));
        assertEquals("PUBLISHED", early.getState());
        verify(rows, never()).delete(early);
        verify(fb, never()).delete(any(), any());
    }

    @Test void failedRemoteDeleteKeepsTheRowUnlessOnlyListIsChosen() {
        var r = row("CONFIRMED", at);
        var c = withRow(r);
        when(fb.check("123_456","token",at,false)).thenReturn("CONFIRMED");
        doThrow(new IllegalStateException()).when(fb).delete(any(), any());
        assertThrows(ResponseStatusException.class, () -> c.delete(9L, false, () -> "user"));
        verify(rows, never()).delete(any());
        assertEquals(false, c.delete(9L, true, () -> "user").get("remote"));
        verify(rows).delete(r);
    }

    @Test void newTimeIsSavedOnlyWhenFacebookConfirmsIt() {
        var r = row("CONFIRMED", at);
        var c = withRow(r);
        long later = at + 3600;
        when(fb.check("123_456","token",at,false)).thenReturn("CONFIRMED");
        when(fb.check("123_456","token",later,false)).thenReturn("UNKNOWN", "CONFIRMED");
        var edit = new FacebookScheduleController.Edit("mới", later);
        assertThrows(ResponseStatusException.class, () -> c.edit(9L, edit, () -> "user"));
        assertEquals(at, r.getPublishAt());
        assertEquals("mới", r.getMessage());
        c.edit(9L, edit, () -> "user");
        assertEquals(later, r.getPublishAt());
        verify(fb, times(2)).update("123_456","token",false,"mới",later);
        assertThrows(ResponseStatusException.class, () -> c.edit(9L, new FacebookScheduleController.Edit(null, 5L), () -> "user"));
    }

    @Test void publishNowNeedsConfirmationFromFacebook() {
        var r = row("CONFIRMED", at);
        var c = withRow(r);
        when(fb.check("123_456","token",at,false)).thenReturn("CONFIRMED", "CONFIRMED", "CONFIRMED", "PUBLISHED");
        assertThrows(ResponseStatusException.class, () -> c.publishNow(9L, () -> "user"));
        assertEquals("CONFIRMED", r.getState());
        assertEquals("PUBLISHED", c.publishNow(9L, () -> "user").getState());
    }

    @Test void gatewaySendsEditAndReadsAlbum() {
        server.expect(requestTo("https://graph.facebook.com/v24.0/9")).andExpect(method(org.springframework.http.HttpMethod.POST))
                .andExpect(content().formData(org.springframework.util.CollectionUtils.toMultiValueMap(
                        java.util.Map.of("description", List.of("clip"), "scheduled_publish_time", List.of(Long.toString(at))))))
                .andRespond(withSuccess("{\"success\":true}", MediaType.APPLICATION_JSON));
        server.expect(method(org.springframework.http.HttpMethod.GET)).andRespond(withSuccess(
                "{\"message\":\"m\",\"permalink_url\":\"https://www.facebook.com/p\",\"attachments\":{\"data\":[{\"subattachments\":{\"data\":["
                + "{\"media\":{\"image\":{\"src\":\"https://a/1.jpg\"}}},{\"media\":{\"image\":{\"src\":\"https://a/2.jpg\"}}}]}}]}}", MediaType.APPLICATION_JSON));
        server.expect(method(org.springframework.http.HttpMethod.DELETE)).andRespond(withSuccess("{\"success\":false}", MediaType.APPLICATION_JSON));
        gateway.update("9", "token", true, "clip", at);
        assertEquals(List.of("https://a/1.jpg","https://a/2.jpg"), gateway.read("123_456", "token", false).images());
        assertThrows(IllegalStateException.class, () -> gateway.delete("123_456", "token"));
        server.verify();
    }
}
