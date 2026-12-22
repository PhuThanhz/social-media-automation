package com.autopost.saas.service.telegram;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class ThreadsMediaFetcherTest {

    private static String page(String json) {
        return "<html><script type=\"application/json\" data-sjs>" + json + "</script></html>";
    }

    @Test
    void takesOnlyTheLinkedPostInBestQuality() {
        String html = page("""
                {"items":[
                 {"code":"REPLY","image_versions2":{"candidates":[{"url":"https://cdn/reply","width":900}]}},
                 {"code":"MAIN","caption":{"text":"Chú thích gốc"},"carousel_media":[
                   {"original_width":360,"original_height":632,"video_versions":[{"type":103,"url":"https://cdn/low"},{"type":101,"url":"https://cdn/hd"}],
                    "image_versions2":{"candidates":[{"url":"https://cdn/thumb","width":360}]}},
                   {"video_versions":null,"image_versions2":{"candidates":[{"url":"https://cdn/small","width":320},{"url":"https://cdn/big","width":1170}]}}]}]}
                """);
        assertThat(ThreadsMediaFetcher.parse(html, "MAIN").orElseThrow().caption()).isEqualTo("Chú thích gốc");
        assertThat(ThreadsMediaFetcher.parse(html, "MAIN").orElseThrow().media())
                .extracting(ThreadsMediaFetcher.Media::url).containsExactly("https://cdn/hd", "https://cdn/big");
    }

    @Test
    void usesQuotedPostWhenPostItselfIsTextOnly() {
        String html = page("""
                {"code":"Q","text_post_app_info":{"share_info":{"quoted_post":{"code":"Z","video_versions":[{"type":101,"url":"https://cdn/quoted"}]}}}}
                """);
        assertThat(ThreadsMediaFetcher.parse(html, "Q").orElseThrow().media()).extracting(ThreadsMediaFetcher.Media::url).containsExactly("https://cdn/quoted");
    }

    @Test
    void distinguishesTextOnlyFromNotFound() {
        assertThat(ThreadsMediaFetcher.parse(page("{\"code\":\"T\",\"text_post_app_info\":{}}"), "T").orElseThrow().media()).isEmpty();
        assertThat(ThreadsMediaFetcher.parse("<html></html>", "T")).isEmpty();
    }

    @Test
    void fillsCaptionFromAnotherCopyOfTheSamePost() {
        String html = page("{\"code\":\"M\",\"image_versions2\":{\"candidates\":[{\"url\":\"https://cdn/a\",\"width\":9}]}}")
                + page("{\"code\":\"M\",\"caption\":{\"text\":\"đủ chữ\"},\"image_versions2\":{\"candidates\":[{\"url\":\"https://cdn/b\",\"width\":9}]}}");
        ThreadsMediaFetcher.Result r = ThreadsMediaFetcher.parse(html, "M").orElseThrow();
        assertThat(r.caption()).isEqualTo("đủ chữ");
        assertThat(r.media()).extracting(ThreadsMediaFetcher.Media::url).containsExactly("https://cdn/a");
    }
}
