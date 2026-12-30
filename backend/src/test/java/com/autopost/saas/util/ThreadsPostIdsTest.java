package com.autopost.saas.util;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class ThreadsPostIdsTest {
    @Test
    void sameCodeForEveryLinkForm() {
        assertThat(ThreadsPostIds.code("https://www.threads.com/@a.b/post/DUW88gEATei?xmt=1")).isEqualTo("DUW88gEATei");
        assertThat(ThreadsPostIds.code("https://www.threads.net/@a.b/post/DUW88gEATei")).isEqualTo("DUW88gEATei");
        assertThat(ThreadsPostIds.code("https://www.threads.net/t/DUW88gEATei/")).isEqualTo("DUW88gEATei");
        assertThat(ThreadsPostIds.code("https://www.threads.net/@a.b")).isNull();
        assertThat(ThreadsPostIds.code(null)).isNull();
    }
}
