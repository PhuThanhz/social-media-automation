package com.autopost.saas.service;

import com.autopost.saas.entity.PostQueue;
import com.autopost.saas.exception.GraphApiException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.content;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withBadRequest;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class GraphMixedMediaTest {

    private static final String BASE = "https://graph.facebook.com/v1/P";

    @TempDir
    Path dir;
    private FacebookGraphApiService graph;
    private MockRestServiceServer server;

    @BeforeEach
    void setUp() {
        graph = new FacebookGraphApiService();
        ReflectionTestUtils.setField(graph, "graphApiVersion", "v1");
        server = MockRestServiceServer.bindTo((RestTemplate) ReflectionTestUtils.getField(graph, "restTemplate")).build();
    }

    private String localPhoto() throws Exception {
        return Files.write(dir.resolve("cat.jpg"), "JPEGDATA".getBytes()).toString();
    }

    @Test
    void localPhotoIsSentAsFileThenAttachedToPost() throws Exception {
        server.expect(requestTo(BASE + "/photos"))
                .andExpect(content().contentTypeCompatibleWith(MediaType.MULTIPART_FORM_DATA))
                .andExpect(content().string(containsString("JPEGDATA")))
                .andRespond(withSuccess("{\"id\":\"77\"}", MediaType.APPLICATION_JSON));
        server.expect(requestTo(BASE + "/feed"))
                .andExpect(content().string(containsString("77")))
                .andRespond(withSuccess("{\"id\":\"P_1\"}", MediaType.APPLICATION_JSON));

        assertThat(graph.publishPhoto("P", "tok", "hi", localPhoto())).containsEntry("id", "P_1");
        server.verify();
    }

    @Test
    void publicPhotoStillUsesUrl() {
        server.expect(requestTo(BASE + "/photos"))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_FORM_URLENCODED))
                .andExpect(content().string(containsString("url=https")))
                .andRespond(withSuccess("{\"id\":\"88\"}", MediaType.APPLICATION_JSON));

        assertThat(graph.uploadUnpublishedPhoto("P", "tok", "https://cdn.example.com/a.jpg")).isEqualTo("88");
        server.verify();
    }

    @Test
    void localPhotoKeepsGraphErrorCode() throws Exception {
        String photo = localPhoto();
        server.expect(requestTo(BASE + "/photos")).andRespond(withBadRequest()
                .body("{\"error\":{\"message\":\"expired\",\"code\":190}}").contentType(MediaType.APPLICATION_JSON));

        assertThatThrownBy(() -> graph.uploadUnpublishedPhoto("P", "tok", photo))
                .isInstanceOfSatisfying(GraphApiException.class, e -> assertThat(e.isInvalidToken()).isTrue());
    }

    @Test
    void laterPartFailureBecomesWarningAndKeepsFirstPostId() {
        PostQueue post = new PostQueue();
        String warning = PostQueueService.publishMediaParts(post, List.of(
                () -> { post.setFbPostId("video"); return null; },
                () -> { throw new GraphApiException("token", 190, -1, null); },
                () -> { post.setFbPostId("album"); return "chậm"; }));

        assertThat(warning).contains("phần 2/3").contains("token").contains("chậm");
        assertThat(post.getFbPostId()).isEqualTo("video");
    }

    @Test
    void firstPartFailureIsThrownAndStopsTheRest() {
        AtomicInteger later = new AtomicInteger();
        assertThatThrownBy(() -> PostQueueService.publishMediaParts(new PostQueue(), List.of(
                () -> { throw new GraphApiException("token", 190, -1, null); },
                () -> { later.incrementAndGet(); return null; })))
                .isInstanceOf(GraphApiException.class);
        assertThat(later).hasValue(0);
    }
}
