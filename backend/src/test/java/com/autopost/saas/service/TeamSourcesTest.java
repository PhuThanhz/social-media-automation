package com.autopost.saas.service;

import com.autopost.saas.entity.AppSetting;
import com.autopost.saas.entity.ContentLane;
import com.autopost.saas.entity.ViralSource;
import com.autopost.saas.repository.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

/** Nguồn cào của nhóm đi theo code: máy mới có đủ, máy đang dùng không bị ghi đè. */
class TeamSourcesTest {

    private final Map<String, ViralSource> sources = new LinkedHashMap<>();
    private final Map<String, String> settings = new HashMap<>();
    private final List<ContentLane> savedLanes = new ArrayList<>();
    private SourceTemplateService service;
    private AppSettingRepository settingRepository;
    private JsonNode file;

    @BeforeEach
    void setUp() throws Exception {
        file = new ObjectMapper().readTree(getClass().getResourceAsStream("/team-sources.json"));
        ContentLaneRepository lanes = mock(ContentLaneRepository.class);
        List<ContentLane> saved = savedLanes;
        when(lanes.findAll()).thenReturn(saved);
        when(lanes.save(any())).thenAnswer(i -> {
            ContentLane l = i.getArgument(0);
            if (l.getId() == null) { l.setId(saved.size() + 1L); saved.add(l); }
            return l;
        });
        ViralSourceRepository repo = mock(ViralSourceRepository.class);
        when(repo.findByUrl(anyString())).thenAnswer(i -> Optional.ofNullable(sources.get(i.<String>getArgument(0))));
        when(repo.save(any())).thenAnswer(i -> {
            ViralSource s = i.getArgument(0);
            sources.put(s.getUrl(), s);
            return s;
        });
        settingRepository = mock(AppSettingRepository.class);
        when(settingRepository.findById(anyString())).thenAnswer(i -> Optional.ofNullable(settings.get(i.<String>getArgument(0))).map(v -> new AppSetting(i.getArgument(0), v)));
        when(settingRepository.save(any())).thenAnswer(i -> {
            AppSetting a = i.getArgument(0);
            settings.put(a.getKey(), a.getValue());
            return a;
        });
        service = new SourceTemplateService(lanes, repo, mock(ContentTopicRepository.class), null, null);
    }

    private String firstUrl() {
        return file.path("lanes").get(0).path("sources").get(0).path("url").asText();
    }

    @Test
    void newMachineGetsEverySourceReadyToScan() {
        assertThat(service.ensureTeamSources(settingRepository)).isNotNull();
        assertThat(sources.values()).isNotEmpty().allMatch(s -> Boolean.TRUE.equals(s.getContinuous()) && Boolean.TRUE.equals(s.getAutoScan()));
        assertThat(Integer.parseInt(settings.get(ViralSourceScanService.KEY_TARGET_MINUTES))).isPositive();
        assertThat(service.ensureTeamSources(settingRepository)).isNull(); // mỗi phiên bản nạp một lần
    }

    @Test
    void oldMachineWithScanOffStartsScanningOnlyTheFirstTime() {
        settings.put(ViralSourceScanService.KEY_TARGET_MINUTES, "0");
        service.ensureTeamSources(settingRepository);
        assertThat(settings.get(ViralSourceScanService.KEY_TARGET_MINUTES)).isNotEqualTo("0");
    }

    @Test
    void keepsWhatTheUserChose() {
        settings.put("source_template.team_applied", "ban-cu");
        settings.put(ViralSourceScanService.KEY_TARGET_MINUTES, "0");
        sources.put(firstUrl(), ViralSource.builder().url(firstUrl()).name("x").autoScan(false).continuous(false).laneId(9L).build());
        String offUrl = file.path("off").path(0).asText();
        if (!offUrl.isEmpty()) sources.put(offUrl, ViralSource.builder().url(offUrl).name("y").autoScan(true).lastScannedAt(LocalDateTime.now()).build());
        service.ensureTeamSources(settingRepository);
        assertThat(sources.get(firstUrl()).getContinuous()).isFalse();
        assertThat(sources.get(firstUrl()).getLaneId()).isEqualTo(9L);
        assertThat(settings.get(ViralSourceScanService.KEY_TARGET_MINUTES)).isEqualTo("0");
        if (!offUrl.isEmpty()) assertThat(sources.get(offUrl).getAutoScan()).isTrue();
    }

    @Test
    void turnsOnDefaultSourceThatWasNotContinuousYet() {
        sources.put(firstUrl(), ViralSource.builder().url(firstUrl()).name("x").autoScan(true).build());
        service.ensureTeamSources(settingRepository);
        assertThat(sources.get(firstUrl()).getContinuous()).isTrue();
    }

    @Test
    void catLanesComeWithTheirRules() {
        service.ensureTeamSources(settingRepository);
        for (var e : Map.of("Mèo tiếng Việt", "VI", "Mèo tiếng Anh", "EN").entrySet()) {
            ContentLane lane = savedLanes.stream().filter(l -> e.getKey().equals(l.getName())).findFirst().orElseThrow();
            assertThat(lane.getCaptionLang()).isEqualTo(e.getValue());
            assertThat(lane.getReviewMedia()).isEqualTo("VIDEO");
            assertThat(lane.getRawOnly()).isTrue();
            assertThat(lane.getKeywordMinLikes()).isEqualTo(1000);
            assertThat(sources.values()).anyMatch(s -> lane.getId().equals(s.getLaneId()) && "TIKTOK_TAG".equals(s.getType()));
            // kênh TikTok: link công khai trong file, lưu vào máy thành feed
            assertThat(sources.values()).anyMatch(s -> lane.getId().equals(s.getLaneId()) && s.getUrl().startsWith(RssFeedService.RSSHUB_BASE + "/tiktok/user/@"));
        }
        assertThat(savedLanes).anyMatch(l -> l.getCaptionLang() == null && l.getRawOnly() == null);
    }

    /** Kho code công khai: file này chỉ được có link page/group, không có gì của nick. */
    @Test
    void fileHasNoAccountSecrets() {
        assertThat(file.toString().toLowerCase()).doesNotContain("cookie", "c_user", "token", "password", "localhost", "127.0.0.1");
    }
}
