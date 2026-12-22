package com.autopost.saas.service.telegram;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class TelegramDownloaderTest {

    private final TelegramApi api = mock(TelegramApi.class);
    private final TelegramSupport support = mock(TelegramSupport.class);
    private final ThreadsMediaFetcher threads = mock(ThreadsMediaFetcher.class);
    private final TelegramDownloader downloader = new TelegramDownloader(api, support, threads);

    @org.junit.jupiter.api.BeforeEach
    void noFastPath() {
        when(threads.fetch(any())).thenReturn(java.util.Optional.empty());
    }

    private void post(List<String> media, List<String> kinds) {
        when(support.postLocal(eq("/api/queue/preview-url"), any()))
                .thenReturn(Map.of("success", true, "item", Map.of("mediaUrls", media, "mediaKinds", kinds)));
    }

    @Test
    @SuppressWarnings("unchecked")
    void sendsVideoAndPhotoAndNeverCreatesPosts() throws Exception {
        post(List.of("https://cdn/v", "https://cdn/i"), List.of("video", "image"));
        when(support.fetchMedia(eq("https://cdn/v"), anyLong())).thenReturn(new TelegramSupport.Fetched(new byte[10], "video/mp4"));
        when(support.fetchMedia(eq("https://cdn/i"), anyLong())).thenReturn(new TelegramSupport.Fetched(new byte[10], "image/jpeg"));

        assertThat(downloader.download("t", 1L, "https://www.threads.com/@a/post/X")).isNull();

        ArgumentCaptor<List<TelegramApi.Upload>> sent = ArgumentCaptor.forClass(List.class);
        verify(api).sendMedia(eq("t"), eq(1L), sent.capture());
        assertThat(sent.getValue()).extracting(TelegramApi.Upload::kind).containsExactly("video", "photo");
        verify(support, times(1)).postLocal(any(), any());
    }

    @Test
    void reportsOversizedFileAndStillSendsTheRest() throws Exception {
        post(List.of("https://cdn/big", "https://cdn/ok"), List.of("video", "video"));
        when(support.fetchMedia(eq("https://cdn/big"), anyLong())).thenThrow(new IllegalStateException("quá lớn (80MB)"));
        when(support.fetchMedia(eq("https://cdn/ok"), anyLong())).thenReturn(new TelegramSupport.Fetched(new byte[10], "video/mp4"));

        assertThat(downloader.download("t", 1L, "https://x.y/z")).contains("File 1/2").contains("50MB");
        verify(api, times(1)).sendMedia(any(), anyLong(), any());
    }

    @Test
    void splitsWhenAlbumWouldExceedTelegramLimit() throws Exception {
        post(List.of("https://cdn/1", "https://cdn/2"), List.of("video", "video"));
        when(support.fetchMedia(any(), anyLong()))
                .thenReturn(new TelegramSupport.Fetched(new byte[30 * 1024 * 1024], "video/mp4"));

        assertThat(downloader.download("t", 1L, "https://x.y/z")).isNull();
        verify(api, times(2)).sendMedia(any(), anyLong(), any());
    }

    @Test
    void textOnlyPostGivesClearMessage() {
        post(List.of(), List.of());
        assertThat(downloader.download("t", 1L, "https://x.y/z")).contains("không có video");
        verify(api, never()).sendMedia(any(), anyLong(), any());
    }

    @Test
    void threadsFastPathSkipsBrowserScraper() throws Exception {
        when(threads.fetch(any())).thenReturn(java.util.Optional.of(new ThreadsMediaFetcher.Result(
                List.of(new ThreadsMediaFetcher.Media(true, "https://cdn/v", 720, 1280)), "Mèo <3 & chó", false)));
        when(support.fetchMedia(eq("https://cdn/v"), anyLong()))
                .thenThrow(new java.io.IOException("đứt mạng"))
                .thenReturn(new TelegramSupport.Fetched(new byte[10], "video/mp4"));

        assertThat(downloader.download("t", 1L, "https://www.threads.com/@a/post/X")).isNull();
        verify(support, never()).postLocal(any(), any());
        verify(api).sendMessage("t", 1L, "Mèo &lt;3 &amp; chó", null);
        verify(api).sendMedia(any(), anyLong(), any());
    }

    @Test
    void deletedThreadsPostIsReportedPlainly() {
        when(threads.fetch(any())).thenReturn(java.util.Optional.of(new ThreadsMediaFetcher.Result(List.of(), "", true)));
        assertThat(downloader.download("t", 1L, "https://www.threads.com/@a/post/X")).contains("không còn tồn tại");
    }

    @Test
    void longCaptionIsSplitWithoutLosingText() {
        String caption = "một hai ba bốn ".repeat(600).strip();
        List<String> parts = TelegramDownloader.splitCaption(caption);
        assertThat(parts).hasSizeGreaterThan(1).allMatch(p -> p.length() <= 4000);
        assertThat(String.join(" ", parts)).isEqualTo(caption);
        assertThat(TelegramDownloader.splitCaption("  ")).isEmpty();
    }
}
