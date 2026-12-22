package com.autopost.saas.service;

import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class StoryGraphTest {

    @Test
    void outcomeOfGraphStoryCall() {
        assertThat(PostQueueService.storyGraphOutcome(Map.of("post_id", "1_2"))).isEqualTo("OK");
        assertThat(PostQueueService.storyGraphOutcome(Map.of("success", true))).isEqualTo("OK");
        assertThat(PostQueueService.storyGraphOutcome(Map.of("success", false, "pending", true, "error", "x"))).isEqualTo("PENDING");
        assertThat(PostQueueService.storyGraphOutcome(Map.of("success", false, "error", "boom"))).isEqualTo("FAILED");
        assertThat(PostQueueService.storyGraphOutcome(null)).isEqualTo("FAILED");
    }

    @Test
    void tokenProblemsAreClassified() {
        assertThat(PostQueueService.storyTokenProblem("Error validating access token: Session has expired")).isEqualTo("EXPIRED");
        assertThat(PostQueueService.storyTokenProblem("(#200) Requires pages_manage_posts permission")).isEqualTo("PERMISSION");
        assertThat(PostQueueService.storyTokenProblem("Không tải được video từ URL")).isNull();
    }

    @Test
    void localMediaDetection() {
        assertThat(FacebookGraphApiService.isLocalMedia("http://localhost:8081/uploads/a.jpg")).isTrue();
        assertThat(FacebookGraphApiService.isLocalMedia("/Users/x/a.jpg")).isTrue();
        assertThat(FacebookGraphApiService.isLocalMedia("https://cdn.example.com/a.jpg")).isFalse();
    }
}
