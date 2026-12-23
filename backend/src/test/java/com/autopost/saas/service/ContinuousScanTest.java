package com.autopost.saas.service;

import com.autopost.saas.controller.VideoToolController;
import com.autopost.saas.entity.AppSetting;
import com.autopost.saas.entity.ViralInboxItem;
import com.autopost.saas.entity.ViralSource;
import com.autopost.saas.repository.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.http.ResponseEntity;

import java.time.LocalDateTime;
import java.util.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class ContinuousScanTest {

    @Mock ViralSourceRepository sourceRepository;
    @Mock ContentLaneRepository laneRepository;
    @Mock ViralInboxItemRepository inboxRepository;
    @Mock AppSettingRepository appSettingRepository;
    @Mock VideoToolController videoToolController;
    @Mock RedditService redditService;
    @Mock RssFeedService rssFeedService;
    @Mock ImageCacheService imageCacheService;
    @Mock ArticleExtractorService articleExtractor;
    @Mock GoogleTrendsService googleTrendsService;
    @Mock InboxLiteCache inboxLiteCache;
    @Mock SocialAccountRepository socialAccountRepository;
    @Mock FacebookPageAccessRepository pageAccessRepository;
    @InjectMocks ViralSourceScanService service;

    private static final String CAPTION = "Giá vàng hôm nay tăng mạnh, chuyên gia nói gì về xu hướng cuối năm của thị trường trong nước";

    @BeforeEach
    void setUp() {
        when(inboxRepository.save(any())).thenAnswer(i -> i.getArgument(0));
    }

    private static ViralSource source(long id, String type, Boolean continuous) {
        return ViralSource.builder().id(id).name("S" + id).url("https://www.facebook.com/s" + id).type(type).continuous(continuous).autoScan(true).build();
    }

    private void hunterReturns(Map<String, Object>... items) {
        when(videoToolController.huntFacebookGroup(any())).thenReturn(ResponseEntity.ok(new HashMap<>(Map.of("success", true, "items", List.of(items)))));
    }

    @Test
    void onlyChosenSourcesAreTargets() {
        assertThat(ViralSourceScanService.isTargetSource(source(1, "GROUP", true))).isTrue();
        assertThat(ViralSourceScanService.isTargetSource(source(2, "RSS", true))).isTrue();
        assertThat(ViralSourceScanService.isTargetSource(source(3, "PAGE", null))).isFalse();
        assertThat(ViralSourceScanService.isTargetSource(source(4, "GROUP", false))).isFalse();
        assertThat(ViralSourceScanService.isTargetSource(source(5, "TELEGRAM", true))).isFalse();
    }

    @Test
    void scheduledScanStillCoversOtherPages() {
        when(appSettingRepository.findById(anyString())).thenAnswer(i -> switch ((String) i.getArgument(0)) {
            case ViralSourceScanService.KEY_ENABLED -> Optional.of(new AppSetting(i.getArgument(0), "true"));
            case ViralSourceScanService.KEY_TARGET_MINUTES -> Optional.of(new AppSetting(i.getArgument(0), "15"));
            default -> Optional.empty();
        });
        when(laneRepository.findAllByOrderBySortOrderAscIdAsc()).thenReturn(List.of());
        when(sourceRepository.findByAutoScanTrue()).thenReturn(List.of(source(1, "GROUP", true), source(2, "PAGE", null)));
        hunterReturns();
        service.runIfDue();
        ArgumentCaptor<Map<String, Object>> req = ArgumentCaptor.captor();
        verify(videoToolController, after(1500).times(1)).huntFacebookGroup(req.capture());
        assertThat(req.getValue().get("groupUrl")).isEqualTo("https://www.facebook.com/s2");
    }

    @Test
    void samePostWithDifferentLinkIsNotSavedTwice() {
        when(inboxRepository.findBySourceIdOrderByFoundAtDesc(eq(1L), any())).thenReturn(List.of(
                ViralInboxItem.builder().postUrl("https://www.facebook.com/s1/posts/pfbidOLD").payload("{\"caption\":\"" + CAPTION + "\"}").build()));
        when(inboxRepository.findExistingUrls(any())).thenReturn(Set.of());
        hunterReturns(
                Map.of("url", "https://www.facebook.com/s1/posts/pfbidNEW", "caption", CAPTION),
                Map.of("url", "https://www.facebook.com/s1/posts/known", "caption", "ngắn", "isKnown", true),
                Map.of("url", "https://www.facebook.com/s1/posts/fresh", "caption", "Một bài hoàn toàn khác về chứng khoán và lãi suất ngân hàng"));
        assertThat(service.scanSourceNow(source(1, "PAGE", true))).isEqualTo(1);
        ArgumentCaptor<Map<String, Object>> req = ArgumentCaptor.captor();
        verify(videoToolController).huntFacebookGroup(req.capture());
        assertThat(req.getValue()).containsEntry("limit", 48).containsEntry("sortViral", false).containsKeys("knownUrls", "knownSnippets");
    }

    @Test
    void ownPostsInGroupAreSkipped() {
        when(socialAccountRepository.findAll()).thenReturn(List.of(com.autopost.saas.entity.SocialAccount.builder().pageName("Làm Phước Bốn").build()));
        when(inboxRepository.findExistingUrls(any())).thenReturn(Set.of());
        hunterReturns(
                Map.of("url", "https://www.facebook.com/groups/1/posts/1", "caption", CAPTION, "author", "làm phước bốn "),
                Map.of("url", "https://www.facebook.com/groups/1/posts/2", "caption", "Bài của thành viên khác trong nhóm về kinh tế", "author", "Hoàn Vũ"));
        assertThat(service.scanSourceNow(source(1, "GROUP", true))).isEqualTo(1);
    }

    @Test
    void normalSourceRequestIsUnchanged() {
        when(inboxRepository.findExistingUrls(any())).thenReturn(Set.of());
        hunterReturns(Map.of("url", "https://www.facebook.com/s1/posts/a", "caption", CAPTION));
        assertThat(service.scanSourceNow(source(1, "PAGE", null))).isEqualTo(1);
        ArgumentCaptor<Map<String, Object>> req = ArgumentCaptor.captor();
        verify(videoToolController).huntFacebookGroup(req.capture());
        assertThat(req.getValue()).containsEntry("limit", 20).containsEntry("sortViral", true).doesNotContainKey("knownUrls");
    }

    private static Map<String, Object> body(String stop, int items, int known) {
        List<Map<String, Object>> list = new java.util.ArrayList<>();
        for (int i = 0; i < items; i++) {
            Map<String, Object> it = new HashMap<>(Map.of("url", "https://www.facebook.com/s1/posts/" + i, "caption", "ngắn " + i));
            if (i >= items - known) it.put("isKnown", true);
            list.add(it);
        }
        return new HashMap<>(Map.of("success", true, "stopReason", stop, "items", list));
    }

    private ViralSource scannedBefore() {
        ViralSource s = source(1, "PAGE", true);
        when(sourceRepository.findById(1L)).thenReturn(java.util.Optional.of(s));
        when(inboxRepository.findExistingUrls(any())).thenReturn(Set.of());
        when(inboxRepository.findBySourceIdOrderByFoundAtDesc(any(), any())).thenReturn(List.of(
                com.autopost.saas.entity.ViralInboxItem.builder().postUrl("https://www.facebook.com/s1/posts/old").payload("{}").build()));
        return s;
    }

    @Test
    void scansDeeperWhenLastScanIsNotReached() {
        ViralSource s = scannedBefore();
        when(videoToolController.huntFacebookGroup(any()))
                .thenReturn(ResponseEntity.ok(body("", 48, 0)), ResponseEntity.ok(body("REACHED_KNOWN", 60, 5)));
        assertThat(service.scanSourceNow(s)).isEqualTo(55);
        ArgumentCaptor<Map<String, Object>> req = ArgumentCaptor.captor();
        verify(videoToolController, org.mockito.Mockito.times(2)).huntFacebookGroup(req.capture());
        assertThat(req.getAllValues().get(1)).containsEntry("limit", 100);
        assertThat(s.getLastReadCount()).isEqualTo(60);
        assertThat(s.getLastScanNote()).isNull();
    }

    @Test
    void warnsWhenPostsMayBeMissing() {
        ViralSource s = scannedBefore();
        when(videoToolController.huntFacebookGroup(any())).thenReturn(ResponseEntity.ok(body("NO_MORE_POSTS", 6, 0)));
        service.scanSourceNow(s);
        assertThat(s.getLastScanStatus()).isEqualTo("OK");
        assertThat(s.getLastScanNote()).contains("có thể sót");
    }

    @Test
    void parallelIsCappedByUsableNicks() {
        when(appSettingRepository.findById(ViralSourceScanService.KEY_TARGET_PARALLEL))
                .thenReturn(java.util.Optional.of(new com.autopost.saas.entity.AppSetting(ViralSourceScanService.KEY_TARGET_PARALLEL, "4")));
        when(videoToolController.usableScanNickCount()).thenReturn(3, 0);
        assertThat(service.effectiveParallel(9)).isEqualTo(3);
        assertThat(service.effectiveParallel(9)).isEqualTo(1);
    }

    private void settings(Map<String, String> on) {
        when(appSettingRepository.findById(anyString())).thenAnswer(i -> Optional.ofNullable(on.get((String) i.getArgument(0)))
                .map(v -> new AppSetting(i.getArgument(0), v)));
    }

    @Test
    void scheduledLaneScanLeavesNewsToFastLoopButManualDoesNot() throws Exception {
        settings(Map.of(ViralSourceScanService.KEY_ENABLED, "true"));
        ViralSource news = ViralSource.builder().id(7L).name("Báo").url("https://bao.vn/rss").type("RSS").autoScan(true).build();
        ViralSource hub = ViralSource.builder().id(8L).name("Hub").url("http://localhost:1200/telegram/channel/x").type("RSS").autoScan(true).build();
        when(sourceRepository.findByLaneId(5L)).thenReturn(List.of(news, hub));
        when(rssFeedService.fetch(anyString(), anyInt())).thenReturn(List.of());
        com.autopost.saas.entity.ContentLane lane = com.autopost.saas.entity.ContentLane.builder().id(5L).name("T").autoScan(true).build();
        assertThat(service.startScanLane(lane, "định kỳ tuyến")).isTrue();
        verify(rssFeedService, timeout(3000)).fetch(eq(hub.getUrl()), anyInt());
        for (int i = 0; i < 50 && service.isRunning(); i++) Thread.sleep(50);
        verify(rssFeedService, never()).fetch(eq(news.getUrl()), anyInt());
        assertThat(service.startScanLane(lane, "bấm tay")).isTrue();
        verify(rssFeedService, timeout(3000)).fetch(eq(news.getUrl()), anyInt());
    }

    @Test
    void quietTargetIsSkippedByScheduleButNotByHand() {
        settings(Map.of(ViralSourceScanService.KEY_TARGET_MINUTES, "15"));
        ViralSource s = scannedBefore();
        when(sourceRepository.findByContinuousTrue()).thenReturn(List.of(s));
        when(videoToolController.huntFacebookGroup(any())).thenAnswer(i -> ResponseEntity.ok(body("REACHED_KNOWN", 5, 5)));
        service.scanSourceNow(s);
        service.scanSourceNow(s);
        assertThat(service.startTargetScan("định kỳ")).isTrue();
        verify(videoToolController, after(700).times(2)).huntFacebookGroup(any());
        assertThat(service.startTargetScan("bấm tay")).isTrue();
        verify(videoToolController, timeout(3000).times(3)).huntFacebookGroup(any());
    }

    private ViralInboxItem rescanUnderNewLink(int oldLikes, int newLikes) {
        ViralInboxItem old = ViralInboxItem.builder().id(99L).status("NEW").postUrl("https://www.facebook.com/s1/posts/pfbidOLD")
                .payload("{\"caption\":\"" + CAPTION + "\",\"reactions\":" + oldLikes + ",\"previewCover\":\"/uploads/viral/a.jpg\"}").build();
        when(inboxRepository.findBySourceIdOrderByFoundAtDesc(eq(1L), any())).thenReturn(List.of(old));
        when(inboxRepository.findExistingUrls(any())).thenReturn(Set.of());
        when(inboxRepository.findById(99L)).thenReturn(Optional.of(old));
        hunterReturns(Map.of("url", "https://www.facebook.com/s1/posts/pfbidNEW", "caption", CAPTION, "reactions", newLikes, "isKnown", true));
        assertThat(service.scanSourceNow(source(1, "PAGE", true))).isZero();
        return old;
    }

    @Test
    void knownPostUnderNewLinkRefreshesOldStats() {
        assertThat(rescanUnderNewLink(10, 500).getPayload()).contains("\"reactions\":500").contains("statsAt");
    }

    @Test
    void repostWithFewerReactionsDoesNotLowerStats() {
        assertThat(rescanUnderNewLink(500, 3).getPayload()).contains("\"reactions\":500").doesNotContain("statsAt");
    }
}
