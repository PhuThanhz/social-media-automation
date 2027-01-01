package com.autopost.saas.controller;

import com.autopost.saas.entity.ViralSource;
import com.autopost.saas.repository.ViralSourceRepository;
import com.autopost.saas.service.ViralSourceScanService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.util.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class ContinuousSourceTest {

    @Mock ViralSourceRepository sourceRepository;
    @Mock com.autopost.saas.repository.ContentLaneRepository laneRepository;
    @InjectMocks ViralSourceController controller;
    private final List<ViralSource> db = new ArrayList<>();

    @BeforeEach
    void setUp() {
        when(sourceRepository.findAll()).thenAnswer(i -> new ArrayList<>(db));
        when(sourceRepository.findById(any())).thenAnswer(i -> db.stream().filter(s -> s.getId().equals(i.getArgument(0))).findFirst());
        when(sourceRepository.findByUrl(anyString())).thenAnswer(i -> db.stream().filter(s -> s.getUrl().equals(i.getArgument(0))).findFirst());
        when(sourceRepository.save(any())).thenAnswer(i -> {
            ViralSource s = i.getArgument(0);
            if (s.getId() == null) s.setId(100L + db.size());
            if (!db.contains(s)) db.add(s);
            return s;
        });
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> add(Long laneId, String... urls) {
        Map<String, Object> body = new HashMap<>();
        body.put("urls", List.of(urls));
        body.put("laneId", laneId);
        return (List<Map<String, Object>>) ((Map<String, Object>) controller.addContinuous(body).getBody()).get("results");
    }

    @Test
    void existingGroupKeepsNameAndLane() {
        db.add(ViralSource.builder().id(1L).name("Tên tôi đặt").url("https://www.facebook.com/groups/daomeo/").type("GROUP").laneId(7L).autoScan(false).build());
        List<Map<String, Object>> r = add(9L, "https://m.facebook.com/groups/daomeo?ref=share");
        assertThat(r.get(0).get("status")).isEqualTo("ENABLED");
        assertThat(db).hasSize(1);
        assertThat(db.get(0).getName()).isEqualTo("Tên tôi đặt");
        assertThat(db.get(0).getLaneId()).isEqualTo(7L);
        assertThat(db.get(0).getContinuous()).isTrue();
        assertThat(add(null, "https://www.facebook.com/groups/daomeo").get(0).get("status")).isEqualTo("ALREADY");
    }

    @Test
    void newGroupAndPageGetLaneAndPlaceholderName() {
        List<Map<String, Object>> r = add(9L, "https://www.facebook.com/groups/123456/?sorting_setting=CHRONOLOGICAL", "facebook.com/beatvn.network");
        assertThat(r).extracting(x -> x.get("status")).containsExactly("ADDED", "ADDED");
        assertThat(db).extracting(ViralSource::getType).containsExactly("GROUP", "PAGE");
        assertThat(db).extracting(ViralSource::getName).containsExactly("Group 123456", "Fanpage beatvn.network");
        assertThat(db).allMatch(s -> s.getLaneId() == 9L && Boolean.TRUE.equals(s.getContinuous()));
    }

    @Test
    void singlePostsAndUnknownLinksAreRejected() {
        List<Map<String, Object>> r = add(null,
                "https://www.facebook.com/groups/daomeo/posts/123/",
                "https://www.facebook.com/beatvn.network/posts/pfbid0abc",
                "https://www.facebook.com/reel/123",
                "https://www.facebook.com/share/g/abc/",
                "https://www.threads.net/@meo/post/ABC",
                "https://vnexpress.net/bai-viet-1.html",
                "htp:/facebook.com/sai link");
        assertThat(r).allMatch(x -> "ERROR".equals(x.get("status")) && x.get("error") != null);
        assertThat(db).isEmpty();
    }

    @Test
    void plainTextBecomesThreadsKeyword() {
        List<Map<String, Object>> r = add(9L, "Mèo  con", "mèo con", "@meo.cute");
        assertThat(r).extracting(x -> x.get("status")).containsExactly("ADDED", "ALREADY", "ADDED");
        assertThat(db).extracting(ViralSource::getUrl).containsExactly(
                "https://www.threads.net/search?q=m%C3%A8o+con&serp_type=default", "https://www.threads.net/@meo.cute");
        assertThat(db.get(0).getName()).isEqualTo("Threads: Mèo con");
        assertThat(db).allMatch(s -> "THREADS".equals(s.getType()) && Boolean.TRUE.equals(s.getContinuous()));
    }

    @Test
    void hashtagBecomesTikTokTag() {
        List<Map<String, Object>> r = add(13L, "#Mèo con", "https://www.tiktok.com/tag/m%C3%A8ocon?lang=vi", "#meocute", "#a/b");
        assertThat(r).extracting(x -> x.get("status")).containsExactly("ADDED", "ALREADY", "ADDED", "ERROR");
        assertThat(db).extracting(ViralSource::getUrl).containsExactly("https://www.tiktok.com/tag/m%C3%A8ocon", "https://www.tiktok.com/tag/meocute");
        assertThat(db).extracting(ViralSource::getName).containsExactly("TikTok #mèocon", "TikTok #meocute");
        assertThat(db).allMatch(s -> "TIKTOK_TAG".equals(s.getType()) && s.getLaneId() == 13L && Boolean.TRUE.equals(s.getContinuous()));
    }

    @Test
    void patchTurnsOffPausesAndRemoves() {
        db.add(ViralSource.builder().id(1L).name("A").url("u").type("GROUP").autoScan(true).build());
        controller.patch(1L, Map.of("continuous", false));
        assertThat(db.get(0).getContinuous()).isFalse();
        Map<String, Object> remove = new HashMap<>();
        remove.put("continuous", null);
        controller.patch(1L, remove);
        assertThat(db.get(0).getContinuous()).isNull();
        assertThat(db.get(0).getAutoScan()).isTrue();
    }

    @Test
    void placeholderNameReadsProfileId() {
        assertThat(ViralSourceScanService.placeholderName("https://www.facebook.com/profile.php?id=61550")).isEqualTo("Fanpage 61550");
    }

    @Test
    void lineCanNameItsLane() {
        when(laneRepository.findAll()).thenReturn(List.of(
                com.autopost.saas.entity.ContentLane.builder().id(5L).name("Tin tức giải trí").build(),
                com.autopost.saas.entity.ContentLane.builder().id(7L).name("Kinh tế").build()));
        db.add(ViralSource.builder().id(1L).name("Cũ").url("https://www.facebook.com/groups/cu").type("GROUP").laneId(5L).build());
        List<Map<String, Object>> r = add(9L,
                "https://www.facebook.com/groups/moi | tin tức  GIẢI TRÍ",
                "https://www.facebook.com/groups/khongghi",
                "https://www.facebook.com/groups/cu|Kinh tế",
                "https://www.facebook.com/groups/sai | Không có");
        assertThat(r).extracting(x -> x.get("status")).containsExactly("ADDED", "ADDED", "ENABLED", "ERROR");
        assertThat(db).extracting(ViralSource::getLaneId).containsExactly(7L, 5L, 9L);
        assertThat(r.get(3).get("error").toString()).contains("Không có");
    }

    @Test
    void sameLinkTwiceInOnePasteIsOneSource() {
        List<Map<String, Object>> r = add(9L, "https://www.facebook.com/groups/a", "https://www.facebook.com/groups/a/?ref=share");
        assertThat(r).extracting(x -> x.get("status")).containsExactly("ADDED", "ALREADY");
        assertThat(db).hasSize(1);
    }
}
