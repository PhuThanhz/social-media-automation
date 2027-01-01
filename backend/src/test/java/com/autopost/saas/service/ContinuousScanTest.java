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
    @Mock TikTokTagService tikTokTagService;
    @Mock InboxLiteCache inboxLiteCache;
    @Mock SocialAccountRepository socialAccountRepository;
    @Mock FacebookPageAccessRepository pageAccessRepository;
    @Mock org.springframework.context.ApplicationEventPublisher events;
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
        ViralSource s = source(1, "PAGE", true);
        s.setLastScannedAt(java.time.LocalDateTime.now().minusHours(1));
        assertThat(service.scanSourceNow(s)).isEqualTo(1);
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
        s.setLastScannedAt(java.time.LocalDateTime.now().minusHours(1));
        when(sourceRepository.findById(1L)).thenReturn(java.util.Optional.of(s));
        when(inboxRepository.findExistingUrls(any())).thenReturn(Set.of());
        when(inboxRepository.findBySourceIdOrderByFoundAtDesc(any(), any())).thenReturn(List.of(
                com.autopost.saas.entity.ViralInboxItem.builder().postUrl("https://www.facebook.com/s1/posts/old").payload("{}").build()));
        return s;
    }

    @Test
    void firstScanTakesOneHundredEvenWhenPeekAlreadySavedAPost() {
        ViralSource s = scannedBefore();
        s.setLastScannedAt(null);
        when(videoToolController.huntFacebookGroup(any())).thenReturn(ResponseEntity.ok(body("", 100, 0)));
        assertThat(service.scanSourceNow(s)).isEqualTo(100);
        ArgumentCaptor<Map<String, Object>> req = ArgumentCaptor.captor();
        verify(videoToolController).huntFacebookGroup(req.capture()); // một lượt là đủ
        assertThat(req.getValue()).containsEntry("limit", 100).containsEntry("sortViral", false).doesNotContainKey("knownUrls");
        assertThat(s.getLastScanNote()).isNull();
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

    @Test
    void mostOverdueSourceGoesFirst() {
        ViralSource recent = source(1, "PAGE", true), old = source(2, "PAGE", true), never = source(3, "GROUP", true);
        recent.setLastScannedAt(LocalDateTime.now().minusMinutes(20));
        old.setLastScannedAt(LocalDateTime.now().minusMinutes(50));
        assertThat(service.mostOverdueFirst(List.of(recent, old, never))).extracting(ViralSource::getId).containsExactly(3L, 2L, 1L);
    }

    @Test
    void sourcesWaitWithoutErrorWhenNicksAreSpent() {
        ViralSource s = scannedBefore();
        LocalDateTime lastScan = s.getLastScannedAt();
        when(sourceRepository.findByContinuousTrue()).thenReturn(List.of(s));
        when(videoToolController.scanNicksSpent()).thenReturn(true);
        assertThat(service.startTargetScan("bấm tay")).isTrue();
        verify(videoToolController, timeout(3000)).scanNicksSpent();
        for (int i = 0; i < 50 && Boolean.TRUE.equals(service.getStatus().get("targetRunning")); i++) {
            try { Thread.sleep(20); } catch (InterruptedException e) { throw new IllegalStateException(e); }
        }
        verify(videoToolController, never()).huntFacebookGroup(any());
        assertThat(s.getLastScannedAt()).isEqualTo(lastScan);
        assertThat(s.getLastScanStatus()).isNull();
        assertThat(service.getStatus()).containsEntry("targetWaiting", 1);
    }

    @Test
    void onlyAutomaticScansAreMarkedBackground() {
        ViralSource s = scannedBefore();
        when(sourceRepository.findByContinuousTrue()).thenReturn(List.of(s));
        when(videoToolController.huntFacebookGroup(any())).thenAnswer(i -> ResponseEntity.ok(body("REACHED_KNOWN", 5, 5)));
        service.scanSourceNow(s);
        service.startTargetScan("bấm tay");
        ArgumentCaptor<Map<String, Object>> req = ArgumentCaptor.captor();
        verify(videoToolController, timeout(3000).times(2)).huntFacebookGroup(req.capture());
        assertThat(req.getAllValues().get(0)).doesNotContainKey("background");
        assertThat(req.getAllValues().get(1)).containsEntry("background", true);
    }

    @Test
    void lowNickAlertIsSentOncePerDrop() {
        Map<String, String> db = new HashMap<>();
        settings(db);
        when(appSettingRepository.save(any())).thenAnswer(i -> {
            AppSetting a = i.getArgument(0);
            db.put("viral_scan_nick_level", a.getValue());
            return a;
        });
        when(sourceRepository.findByContinuousTrue()).thenReturn(List.of(source(1, "GROUP", true)));
        when(videoToolController.healthyScanNickCount()).thenReturn(3, 1, 1, 0, 0, 1, 4, 1);
        for (int i = 0; i < 8; i++) service.checkScanNicks();
        ArgumentCaptor<Object> ev = ArgumentCaptor.captor();
        verify(events, times(3)).publishEvent(ev.capture());
        assertThat(ev.getAllValues()).extracting(e -> ((AccountAlertEvent) e).dedupeKey())
                .containsExactly("scan-nick:1", "scan-nick:0", "scan-nick:1");
    }

    @Test
    void oldItemsExpireByKindAndTelegramIsKept() {
        ViralSource news = ViralSource.builder().id(7L).url("https://bao.vn/rss").type("RSS").build();
        ViralSource hub = ViralSource.builder().id(8L).url("http://localhost:1200/tiktok/user/x").type("RSS").build();
        when(sourceRepository.findAll()).thenReturn(List.of(news, hub, source(1, "GROUP", true), source(9, "TELEGRAM", null)));
        service.expireOldItems();
        ArgumentCaptor<LocalDateTime> before = ArgumentCaptor.captor();
        verify(inboxRepository).expireOlderThan(eq(List.of(7L)), before.capture(), any());
        assertThat(before.getValue()).isBetween(LocalDateTime.now().minusDays(3).minusMinutes(1), LocalDateTime.now().minusDays(3).plusMinutes(1));
        verify(inboxRepository).expireOlderThan(eq(List.of(8L, 1L)), before.capture(), any());
        assertThat(before.getValue()).isBefore(LocalDateTime.now().minusDays(6));
    }

    private static ViralSource keyword(long id) {
        return ViralSource.builder().id(id).name("K" + id).url("https://www.threads.net/search?q=meo" + id).type("THREADS").continuous(true).autoScan(true).build();
    }

    private static Map<String, Object> peeked(String id, String caption, long ageMs) {
        return new HashMap<>(Map.of("postId", id, "url", "https://www.facebook.com/s1/posts/" + id, "caption", caption,
                "postedAt", System.currentTimeMillis() - ageMs, "mediaType", "IMAGE"));
    }

    @Test
    void machineSwitchStopsEveryAutomaticLoop() {
        settings(Map.of(ViralSourceScanService.KEY_MACHINE_ENABLED, "false", ViralSourceScanService.KEY_ENABLED, "true", ViralSourceScanService.KEY_TARGET_MINUTES, "15"));
        when(sourceRepository.findByContinuousTrue()).thenReturn(List.of(source(1, "PAGE", true), keyword(2)));
        when(sourceRepository.findByAutoScanTrue()).thenReturn(List.of(source(3, "PAGE", null)));
        service.runIfDue();
        service.runTargetsIfDue();
        service.runKeywordsIfDue();
        service.runPeekIfDue();
        service.runNewsFast();
        verify(videoToolController, after(700).never()).huntFacebookGroup(any());
        verify(videoToolController, never()).huntThreads(any());
        verify(videoToolController, never()).peekFacebook(any());
        verifyNoInteractions(rssFeedService);
        // Bấm tay vẫn chạy
        when(inboxRepository.findExistingUrls(any())).thenReturn(Set.of());
        hunterReturns(Map.of("url", "https://www.facebook.com/s3/posts/1", "caption", CAPTION));
        assertThat(service.scanSourceNow(source(3, "PAGE", null))).isEqualTo(1);
    }

    @Test
    void keywordScanSkipsBrowserAndFiltersByLane() {
        settings(Map.of(ViralSourceScanService.KEY_TARGET_MINUTES, "15"));
        ViralSource k = keyword(2);
        k.setLaneId(11L);
        when(sourceRepository.findByContinuousTrue()).thenReturn(List.of(k));
        when(laneRepository.findById(11L)).thenReturn(Optional.of(com.autopost.saas.entity.ContentLane.builder().id(11L).reviewMedia("VIDEO").keywordMinLikes(300).build()));
        when(inboxRepository.findExistingUrls(any())).thenReturn(Set.of());
        when(videoToolController.huntThreads(any())).thenReturn(ResponseEntity.ok(new HashMap<>(Map.of("success", true, "items", List.of(
                Map.of("url", "https://www.threads.net/@a/post/A", "caption", "mèo", "mediaType", "VIDEO"),
                Map.of("url", "https://www.threads.net/@a/post/B", "caption", "mèo", "mediaType", "IMAGE"))))));
        assertThat(ViralSourceScanService.isTargetSource(k)).isFalse();
        service.runKeywordsIfDue();
        ArgumentCaptor<Map<String, Object>> req = ArgumentCaptor.captor();
        verify(videoToolController, timeout(3000)).huntThreads(req.capture());
        assertThat(req.getValue()).containsEntry("fastOnly", true).containsEntry("minReactions", 300);
        ArgumentCaptor<ViralInboxItem> saved = ArgumentCaptor.captor();
        verify(inboxRepository, timeout(3000).times(1)).save(saved.capture());
        assertThat(saved.getValue().getPostUrl()).endsWith("/A");
    }

    @Test
    void englishLaneDropsVietnameseCaptionFromChannel() throws Exception {
        ViralSource hub = ViralSource.builder().id(8L).name("Kênh").url("http://localhost:1200/tiktok/user/@x").type("RSS").laneId(14L).continuous(true).autoScan(true).build();
        when(sourceRepository.findById(8L)).thenReturn(Optional.of(hub));
        when(sourceRepository.findByContinuousTrue()).thenReturn(List.of(hub));
        when(laneRepository.findById(14L)).thenReturn(Optional.of(com.autopost.saas.entity.ContentLane.builder().id(14L).captionLang("EN").build()));
        when(inboxRepository.findExistingUrls(any())).thenReturn(Set.of());
        when(rssFeedService.fetch(anyString(), anyInt())).thenReturn(List.of(clip("1", "chúc mừng năm mới", "", 0), clip("2", "so cuteee #cat", "", 0)));
        service.startTargetScan("bấm tay");
        ArgumentCaptor<ViralInboxItem> saved = ArgumentCaptor.captor();
        verify(inboxRepository, after(700).times(1)).save(saved.capture());
        assertThat(saved.getValue().getPostUrl()).endsWith("/2");
    }

    private static ViralSource tag(long id) {
        return ViralSource.builder().id(id).name("TikTok #t" + id).url("https://www.tiktok.com/tag/t" + id).type("TIKTOK_TAG").laneId(13L).continuous(true).autoScan(true).build();
    }

    private static Map<String, Object> clip(String id, String caption, String region, int likes) {
        return new HashMap<>(Map.of("url", "https://www.tiktok.com/@a/video/" + id, "caption", caption, "region", region, "mediaType", "VIDEO", "reactions", likes, "kind", "TIKTOK"));
    }

    @Test
    void channelClipNeedsLikesAndFramedOrAiClipIsDropped() throws Exception {
        ViralSource hub = ViralSource.builder().id(8L).name("Kênh").url("http://localhost:1200/tiktok/user/@x.y").type("RSS").laneId(14L).continuous(true).autoScan(true).build();
        when(sourceRepository.findById(8L)).thenReturn(Optional.of(hub));
        when(sourceRepository.findByContinuousTrue()).thenReturn(List.of(hub));
        when(laneRepository.findById(14L)).thenReturn(Optional.of(com.autopost.saas.entity.ContentLane.builder().id(14L).rawOnly(true).keywordMinLikes(1000).build()));
        when(inboxRepository.findExistingUrls(any())).thenReturn(Set.of());
        Map<String, Object> viral = clip("1", "so cute", "", 0);
        viral.put("previewCover", "/uploads/viral/a.jpg");
        when(rssFeedService.fetch(anyString(), anyInt())).thenReturn(List.of(viral, clip("2", "ít tim", "", 0), clip("3", "chưa có số liệu", "", 0), clip("4", "robot #AICat", "", 0)));
        when(videoToolController.huntTikTokChannel(any())).thenReturn(ResponseEntity.ok(new HashMap<>(Map.of("success", true, "items",
                List.of(Map.of("id", "1", "likes", 5000, "comments", 10, "views", 90000), Map.of("id", "2", "likes", 20), Map.of("id", "4", "likes", 9000))))));
        when(imageCacheService.cache(anyString())).thenAnswer(i -> i.getArgument(0));
        when(imageCacheService.hasFrame("/uploads/viral/a.jpg")).thenReturn(true);
        List<ViralInboxItem> saved = Collections.synchronizedList(new ArrayList<>());
        when(inboxRepository.save(any())).thenAnswer(i -> {
            ViralInboxItem x = i.getArgument(0);
            x.setId(77L);
            saved.add(x);
            return x;
        });
        when(inboxRepository.findById(77L)).thenAnswer(i -> Optional.of(saved.get(0)));
        service.startTargetScan("bấm tay");
        verify(inboxRepository, timeout(2000)).dismissNew(eq(77L), any());
        assertThat(saved).hasSize(1);
        assertThat(saved.get(0).getPostUrl()).endsWith("/1");
        assertThat(saved.get(0).getPayload()).contains("\"reactions\":5000");
        assertThat(saved.get(0).getViralScore()).isEqualTo(5020);
    }

    @Test
    void channelIsReadFromEmbedWhenRssHubIsMissing() throws Exception {
        ViralSource hub = ViralSource.builder().id(8L).name("Kênh").url("http://localhost:1200/tiktok/user/@x.y").type("RSS").laneId(14L).continuous(true).autoScan(true).build();
        when(sourceRepository.findById(8L)).thenReturn(Optional.of(hub));
        when(sourceRepository.findByContinuousTrue()).thenReturn(List.of(hub));
        when(laneRepository.findById(14L)).thenReturn(Optional.of(com.autopost.saas.entity.ContentLane.builder().id(14L).keywordMinLikes(1000).build()));
        when(inboxRepository.findExistingUrls(any())).thenReturn(Set.of());
        when(rssFeedService.fetch(anyString(), anyInt())).thenThrow(new java.net.ConnectException("không có RSSHub"));
        when(tikTokTagService.fetchChannel(eq("@x.y"), eq(1000), any())).thenReturn(List.of(clip("1", "so cute", "", 5000)));
        service.startTargetScan("bấm tay");
        verify(inboxRepository, timeout(2000)).save(argThat(i -> i.getPostUrl().endsWith("/1")));
    }

    @Test
    void tikTokTagKeepsOnlyLaneLanguageAndLikes() throws Exception {
        settings(Map.of(ViralSourceScanService.KEY_TARGET_MINUTES, "15"));
        ViralSource t = tag(2);
        when(sourceRepository.findByContinuousTrue()).thenReturn(List.of(t));
        when(sourceRepository.findById(2L)).thenReturn(Optional.of(t));
        when(laneRepository.findById(13L)).thenReturn(Optional.of(com.autopost.saas.entity.ContentLane.builder().id(13L).reviewMedia("VIDEO").keywordMinLikes(50).captionLang("VI").build()));
        when(inboxRepository.findExistingUrls(any())).thenReturn(Set.of());
        when(tikTokTagService.fetch(anyString(), anyInt())).thenReturn(List.of(clip("1", "Mèo con dễ thương", "VN", 90), clip("2", "Mèo con ít tim", "VN", 9), clip("3", "So cute kitten", "US", 900)));
        service.runKeywordsIfDue();
        ArgumentCaptor<ViralInboxItem> saved = ArgumentCaptor.captor();
        verify(inboxRepository, after(700).times(1)).save(saved.capture());
        assertThat(saved.getValue().getPostUrl()).endsWith("/1");
        verify(tikTokTagService).fetch(t.getUrl(), 3);
        verifyNoInteractions(videoToolController);
    }

    @Test
    void tikTokBlockDoesNotPauseThreads() throws Exception {
        settings(Map.of(ViralSourceScanService.KEY_TARGET_MINUTES, "15"));
        List<ViralSource> all = List.of(tag(2), tag(3), tag(4), keyword(5));
        all.forEach(s -> when(sourceRepository.findById(s.getId())).thenReturn(Optional.of(s)));
        when(sourceRepository.findByContinuousTrue()).thenReturn(all);
        when(tikTokTagService.fetch(anyString(), anyInt())).thenThrow(new IllegalStateException("Dịch vụ đọc TikTok trả lỗi HTTP 403"));
        when(videoToolController.huntThreads(any())).thenReturn(ResponseEntity.ok(new HashMap<>(Map.of("success", true, "items", List.of()))));
        service.runKeywordsIfDue();
        verify(videoToolController, timeout(7000)).huntThreads(any());
        verify(tikTokTagService, times(2)).fetch(anyString(), anyInt());
        assertThat(service.getStatus().get("keywordPausedUntil")).isNotNull();
    }

    @Test
    void wrongTagDoesNotPauseTheOthers() throws Exception {
        settings(Map.of(ViralSourceScanService.KEY_TARGET_MINUTES, "15"));
        List<ViralSource> all = List.of(tag(2), tag(3), tag(4));
        all.forEach(s -> when(sourceRepository.findById(s.getId())).thenReturn(Optional.of(s)));
        when(sourceRepository.findByContinuousTrue()).thenReturn(all);
        when(tikTokTagService.fetch(anyString(), anyInt())).thenThrow(new IllegalStateException(TikTokTagService.NO_TAG + "t"));
        service.runKeywordsIfDue();
        verify(tikTokTagService, timeout(3000).times(3)).fetch(anyString(), anyInt());
    }

    @Test
    void keywordWithoutPostsIsFlagged() {
        ViralSource k = keyword(2);
        when(sourceRepository.findById(2L)).thenReturn(Optional.of(k));
        when(videoToolController.huntThreads(any())).thenReturn(ResponseEntity.ok(new HashMap<>(Map.of("success", true, "items", List.of()))));
        assertThat(service.scanSourceNow(k)).isZero();
        assertThat(k.getLastScanStatus()).isEqualTo("OK");
        assertThat(k.getLastScanNote()).contains("đổi từ khoá");
    }

    @Test
    void peekSavesNewPostOnceAndIgnoresOldPinned() {
        when(inboxRepository.findExistingUrls(any())).thenReturn(Set.of());
        when(videoToolController.peekFacebook(any())).thenReturn(Map.of("success", true, "items",
                List.of(peeked("11", CAPTION, 60_000), peeked("9", "Bài ghim từ tháng trước của page này rất dài dòng", 40L * 86_400_000))));
        ViralSource s = source(1, "PAGE", true);
        assertThat(service.peekOne(s)).isEqualTo(ViralSourceScanService.PeekResult.OK);
        assertThat(service.peekOne(s)).isEqualTo(ViralSourceScanService.PeekResult.OK);
        verify(inboxRepository, times(1)).save(any());
        verify(videoToolController, never()).huntFacebookGroup(any());
        assertThat(service.coveredByPeek(s, System.currentTimeMillis())).isTrue();
        // Group không đăng nhập có thể thấy thiếu bài → nick vẫn quét đủ nhịp
        assertThat(service.coveredByPeek(source(1, "GROUP", true), System.currentTimeMillis())).isFalse();
    }

    @Test
    void repostOfQueuedPostStaysHidden() {
        when(inboxRepository.findExistingUrls(any())).thenReturn(Set.of());
        when(inboxRepository.findByStatusAndFoundAtAfterOrderByFoundAtDesc(eq("QUEUED"), any())).thenReturn(List.of(
                ViralInboxItem.builder().postUrl("https://www.facebook.com/khac/posts/5").payload("{\"caption\":\"" + CAPTION + "\"}").build()));
        when(videoToolController.peekFacebook(any())).thenReturn(Map.of("success", true, "items", List.of(peeked("11", CAPTION, 60_000))));
        service.peekOne(source(1, "PAGE", true));
        ArgumentCaptor<ViralInboxItem> saved = ArgumentCaptor.captor();
        verify(inboxRepository, times(1)).save(saved.capture());
        assertThat(saved.getValue().getStatus()).isEqualTo("DISMISSED");
    }

    @Test
    void nickCatchUpStretchesWithManyPages() {
        assertThat(ViralSourceScanService.peekedNickMinutes(7, 2)).isEqualTo(60);
        assertThat(ViralSourceScanService.peekedNickMinutes(100, 2)).isEqualTo(200);
        assertThat(ViralSourceScanService.peekedNickMinutes(100, 0)).isEqualTo(400);
    }

    @Test
    void twoPeekLanesStopTogetherWhenBlocked() {
        List<ViralSource> pages = new java.util.ArrayList<>();
        for (int i = 1; i <= 22; i++) pages.add(source(i, "PAGE", true));
        when(sourceRepository.findByContinuousTrue()).thenReturn(pages);
        settings(Map.of(ViralSourceScanService.KEY_TARGET_MINUTES, "15"));
        when(videoToolController.peekFacebook(any())).thenReturn(Map.of("success", false, "blocked", true));
        service.runPeekIfDue();
        // Bị chặn liền 4 nguồn thì dừng cả hai luồng, không cố gọi hết danh sách
        verify(videoToolController, timeout(12_000).atLeast(4)).peekFacebook(any());
        verify(videoToolController, org.mockito.Mockito.after(3_000).atMost(5)).peekFacebook(any());
    }

    @Test
    void peekDoesNotDuplicatePostAlreadyScannedByNick() {
        long at = System.currentTimeMillis() - 60_000;
        when(inboxRepository.findBySourceIdOrderByFoundAtDesc(eq(1L), any())).thenReturn(List.of(
                ViralInboxItem.builder().postUrl("https://www.facebook.com/s1/posts/pfbidX").payload("{\"caption\":\"M.N nghĩ sao??\",\"postedAt\":" + at + "}").build()));
        when(inboxRepository.findExistingUrls(any())).thenReturn(Set.of());
        when(videoToolController.peekFacebook(any())).thenReturn(Map.of("success", true, "items", List.of(peeked("12", "M.N nghĩ sao??", 60_000))));
        service.peekOne(source(1, "PAGE", true));
        verify(inboxRepository, never()).save(any());
    }

    @Test
    void privateGroupIsNotTreatedAsBlocked() {
        when(videoToolController.peekFacebook(any())).thenReturn(Map.of("success", false));
        assertThat(service.peekOne(source(1, "GROUP", true))).isEqualTo(ViralSourceScanService.PeekResult.OK);
        when(videoToolController.peekFacebook(any())).thenReturn(Map.of("success", false, "blocked", true));
        assertThat(service.peekOne(source(1, "GROUP", true))).isEqualTo(ViralSourceScanService.PeekResult.SKIPPED);
        assertThat(service.peekOne(source(2, "PAGE", true))).isEqualTo(ViralSourceScanService.PeekResult.BLOCKED);
    }

    /** Facebook đòi đăng nhập với mọi group: page đứng sau vẫn phải được ngó, group nghỉ riêng 30 phút. */
    @Test
    void groupsNeedingLoginDoNotStopPages() throws Exception {
        List<ViralSource> all = new java.util.ArrayList<>();
        for (int i = 1; i <= 5; i++) all.add(source(i, "GROUP", true));
        all.add(source(6, "PAGE", true));
        all.add(source(7, "PAGE", true));
        when(sourceRepository.findByContinuousTrue()).thenReturn(all);
        settings(Map.of(ViralSourceScanService.KEY_TARGET_MINUTES, "15"));
        when(videoToolController.peekFacebook(any())).thenAnswer(i -> Set.of("https://www.facebook.com/s6", "https://www.facebook.com/s7").contains((String) i.getArgument(0))
                ? Map.of("success", true, "items", List.of()) : Map.of("success", false, "blocked", true));
        service.peekGapMs = 0;
        service.runPeekIfDue();
        verify(videoToolController, timeout(3_000)).peekFacebook("https://www.facebook.com/s6");
        verify(videoToolController, timeout(3_000)).peekFacebook("https://www.facebook.com/s7");
        assertThat(service.getStatus().get("peekPaused")).isEqualTo(false);

        // Hết 3 phút: chỉ page tới hẹn lại, group vẫn đang nghỉ
        Map<Long, ?> peeks = (Map<Long, ?>) org.springframework.test.util.ReflectionTestUtils.getField(service, "peeks");
        java.util.concurrent.atomic.AtomicBoolean running = (java.util.concurrent.atomic.AtomicBoolean) org.springframework.test.util.ReflectionTestUtils.getField(service, "peekRunning");
        for (int i = 0; i < 60 && running.get(); i++) Thread.sleep(50);
        peeks.clear();
        service.runPeekIfDue();
        verify(videoToolController, timeout(3_000).times(2)).peekFacebook("https://www.facebook.com/s7");
        verify(videoToolController, times(1)).peekFacebook("https://www.facebook.com/s1");
    }
}
