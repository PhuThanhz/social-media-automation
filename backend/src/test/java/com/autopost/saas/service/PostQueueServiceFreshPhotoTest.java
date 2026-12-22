package com.autopost.saas.service;

import com.autopost.saas.exception.GraphApiException;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.Base64;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PostQueueServiceFreshPhotoTest {

    private static final List<String> OLD = List.of("https://cdn/old.jpg");
    private static final List<String> FRESH = List.of("https://cdn/new.jpg");

    @Test
    void retriesOnceWithFreshPhotosWhenFacebookRejectsImage() {
        List<List<String>> calls = new ArrayList<>();
        String result = PostQueueService.withFreshPhotosOnFail(1L, OLD, () -> FRESH, urls -> {
            calls.add(urls);
            if (urls.equals(OLD)) throw new GraphApiException("Missing or invalid image file", 324, -1, null);
            return "ok";
        });
        assertThat(result).isEqualTo("ok");
        assertThat(calls).containsExactly(OLD, FRESH);
    }

    @Test
    void retriesOnlyOnce() {
        List<List<String>> calls = new ArrayList<>();
        assertThatThrownBy(() -> PostQueueService.withFreshPhotosOnFail(1L, OLD, () -> FRESH, urls -> {
            calls.add(urls);
            throw new GraphApiException("Missing or invalid image file", 324, -1, null);
        })).isInstanceOf(GraphApiException.class);
        assertThat(calls).hasSize(2);
    }

    @Test
    void doesNotRetryOtherErrors() {
        List<List<String>> calls = new ArrayList<>();
        assertThatThrownBy(() -> PostQueueService.withFreshPhotosOnFail(1L, OLD, () -> FRESH, urls -> {
            calls.add(urls);
            throw new GraphApiException("Invalid OAuth access token", 190, -1, null);
        })).hasMessageContaining("OAuth");
        assertThat(calls).containsExactly(OLD);
    }

    @Test
    void failsWithClearMessageWhenNoFreshPhotos() {
        assertThatThrownBy(() -> PostQueueService.withFreshPhotosOnFail(1L, OLD, List::of, urls -> {
            throw new GraphApiException("Missing or invalid image file", 324, -1, null);
        })).hasMessageContaining("hết hạn");
    }

    @Test
    void detectsVideoCoverFrame() {
        String cover = Base64.getUrlEncoder().encodeToString("{\"vencode_tag\":\"VIDEO.cover_frame\"}".getBytes());
        String photo = Base64.getUrlEncoder().encodeToString("{\"vencode_tag\":\"CAROUSEL_ITEM.regular_photo\"}".getBytes());
        assertThat(PostQueueService.isVideoCoverFrameUrl("https://cdn/a.jpg?x=1&efg=" + cover)).isTrue();
        assertThat(PostQueueService.isVideoCoverFrameUrl("https://cdn/a.jpg?efg=" + photo)).isFalse();
        assertThat(PostQueueService.isVideoCoverFrameUrl("https://cdn/a.jpg")).isFalse();
    }
}
