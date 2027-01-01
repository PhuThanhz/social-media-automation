package com.autopost.saas.service;

import com.autopost.saas.util.CaptionLang;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TikTokTagServiceTest {

    private final List<String> calls = new ArrayList<>();
    private final Deque<String> answers = new ArrayDeque<>();
    private String embed;
    private final TikTokTagService service = new TikTokTagService() {
        @Override
        String get(String url) {
            calls.add(url);
            return embed;
        }

        @Override
        String post(String path, String form) {
            calls.add(path + "?" + form);
            String a = answers.poll();
            if (a == null) throw new IllegalStateException("Dịch vụ đọc TikTok trả lỗi HTTP 500");
            return a;
        }
    };

    {
        service.gapMs = 0;
    }

    private static final String SEARCH = "{\"code\":0,\"data\":{\"challenge_list\":[{\"id\":\"1\",\"cha_name\":\"mèoconcon\"},{\"id\":\"2\",\"cha_name\":\"MèoCon\"}]}}";

    private static String video(String id, int ageDays, String extra) {
        return "{\"video_id\":\"" + id + "\",\"title\":\"Mèo " + id + "\",\"region\":\"VN\",\"cover\":\"c\",\"play\":\"p\",\"digg_count\":10,\"comment_count\":2,\"share_count\":1,\"play_count\":99,\"create_time\":"
                + (Instant.now().getEpochSecond() - ageDays * 86400L) + ",\"author\":{\"unique_id\":\"bo\",\"nickname\":\"Nhà Bơ\"}" + extra + "}";
    }

    private static String page(boolean more, String... videos) {
        return "{\"code\":0,\"data\":{\"hasMore\":" + more + ",\"cursor\":20,\"videos\":[" + String.join(",", videos) + "]}}";
    }

    @Test
    void readsPagesAndSkipsAdsPhotosOldAndRepeats() throws Exception {
        answers.addAll(List.of(SEARCH, page(true, video("1", 1, ""), video("2", 1, ",\"is_ad\":true"), video("3", 1, ",\"images\":[\"a\"]"), video("4", 90, "")),
                page(false, video("1", 1, ""), video("5", 2, ""))));
        List<Map<String, Object>> items = service.fetch(TikTokTagService.urlOf("mèocon"), 3);
        assertThat(items).extracting(x -> x.get("url")).containsExactly("https://www.tiktok.com/@bo/video/1", "https://www.tiktok.com/@bo/video/5");
        assertThat(items.get(0)).containsEntry("author", "Nhà Bơ (@bo)").containsEntry("reactions", 10).containsEntry("viralScore", 17).containsEntry("mediaType", "VIDEO");
        assertThat(calls).hasSize(3);
        assertThat(calls.get(1)).contains("challenge_id=2");
        // Lần sau không phải tìm lại mã hashtag
        answers.add(page(false, video("6", 1, "")));
        assertThat(service.fetch(TikTokTagService.urlOf("mèocon"), 2)).hasSize(1);
        assertThat(calls).hasSize(4);
    }

    @Test
    void laterPageFailureKeepsWhatWasRead() throws Exception {
        answers.addAll(List.of(SEARCH, page(true, video("1", 1, ""))));
        assertThat(service.fetch(TikTokTagService.urlOf("mèocon"), 2)).hasSize(1);
    }

    @Test
    void rateLimitIsRetriedOnceAndUnknownTagIsReported() throws Exception {
        answers.addAll(List.of("{\"code\":-1,\"msg\":\"limit\"}", SEARCH, page(false)));
        assertThat(service.fetch(TikTokTagService.urlOf("mèocon"), 1)).isEmpty();
        answers.add(SEARCH);
        assertThatThrownBy(() -> service.fetch(TikTokTagService.urlOf("khongco"), 1)).hasMessage("TikTok không có hashtag #khongco");
    }

    private static String clipId(int ageDays, int n) {
        return String.valueOf(((Instant.now().getEpochSecond() - ageDays * 86400L) << 32) + n);
    }

    private static String one(String video) {
        return "{\"code\":0,\"data\":" + video.replace("video_id", "id") + "}";
    }

    @Test
    void channelAsksLikesOnlyForNewClips() throws Exception {
        String fresh = clipId(1, 1), known = clipId(2, 2), old = clipId(90, 3), fewViews = clipId(1, 4), slow = clipId(10, 5);
        embed = "<script id=\"__FRONTITY_CONNECT_STATE__\" type=\"application/json\">{\"source\":{\"data\":{\"/x\":{},\"/embed/@bo\":{\"userInfo\":{\"nickname\":\"Nhà Bơ\"},\"videoList\":["
                + "{\"id\":\"" + fresh + "\",\"playCount\":900},{\"id\":\"" + known + "\",\"playCount\":900},{\"id\":\"" + old + "\"},{\"id\":\"" + fewViews + "\",\"playCount\":3},{\"id\":\"" + slow + "\",\"playCount\":900}]}}}}</script>";
        answers.addAll(List.of(one(video(fresh, 1, "")), one(video(slow, 10, "").replace("\"digg_count\":10", "\"digg_count\":4"))));
        Set<String> have = Set.of("https://www.tiktok.com/@bo/video/" + known);
        List<Map<String, Object>> items = service.fetchChannel("@bo", 5, u -> have);
        assertThat(items).hasSize(1);
        assertThat(items.get(0)).containsEntry("url", "https://www.tiktok.com/@bo/video/" + fresh).containsEntry("reactions", 10).containsEntry("author", "Nhà Bơ (@bo)");
        assertThat(calls).hasSize(3);
        // Lượt sau: clip cũ ít tim không hỏi lại
        answers.add(one(video(fresh, 1, "")));
        service.fetchChannel("@bo", 5, u -> have);
        assertThat(calls).hasSize(5);
        assertThat(service.channelName("@bo")).isEqualTo("Nhà Bơ (@bo)");
    }

    @Test
    void channelErrorsAreReported() {
        embed = "<html></html>";
        assertThatThrownBy(() -> service.fetchChannel("@bo", 5, u -> Set.of())).hasMessageContaining("Không đọc được kênh TikTok @bo");
    }

    @Test
    void readsTagFromTextAndLinks() {
        assertThat(TikTokTagService.tagOf("# Mèo Con")).isEqualTo("mèocon");
        assertThat(TikTokTagService.tagOf(TikTokTagService.urlOf("mèocon"))).isEqualTo("mèocon");
        assertThat(TikTokTagService.tagOf("mèo con")).isNull();
        assertThat(TikTokTagService.tagOf("#")).isNull();
        assertThat(TikTokTagService.tagOf("https://www.tiktok.com/tag/%zz")).isNull();
    }

    @Test
    void chosenChannelOnlyDropsClearlyOtherLanguage() {
        assertThat(CaptionLang.clashes("EN", "chúc mừng năm mới #cat")).isTrue();
        assertThat(CaptionLang.clashes("EN", "你在干什么")).isTrue();
        assertThat(CaptionLang.clashes("EN", "#cat 😹")).isFalse();
        assertThat(CaptionLang.clashes("VI", "em be #meow")).isFalse();
        assertThat(CaptionLang.clashes(null, "你在干什么")).isFalse();
    }

    @Test
    void captionLanguage() {
        assertThat(CaptionLang.matches(null, "gì cũng được", null)).isTrue();
        assertThat(CaptionLang.matches("VI", "Mèo con ngủ", "VN")).isTrue();
        assertThat(CaptionLang.matches("EN", "Mèo con ngủ", "US")).isFalse();
        assertThat(CaptionLang.matches("EN", "So cute! café #cat", "VN")).isTrue();
        assertThat(CaptionLang.matches("VI", "So cute! #cat", "VN")).isFalse();
        assertThat(CaptionLang.matches("VI", "😹 #meocute #xuhuong", "VN")).isTrue();
        assertThat(CaptionLang.matches("EN", "😹 #meocute", "VN")).isFalse();
        assertThat(CaptionLang.matches("EN", "#cat #fyp", "US")).isTrue();
        // chữ "i" từng bị hiểu nhầm là chữ ı của tiếng Thổ
        assertThat(CaptionLang.matches("EN", "This is a kitten in Istanbul #kitten #CatsOfTikTok", "US")).isTrue();
        assertThat(CaptionLang.clashes("EN", "Kimchi is sitting #cattok")).isFalse();
        assertThat(CaptionLang.matches("EN", "你在干什么", "US")).isFalse();
        assertThat(CaptionLang.matches("EN", "¿Tu gato también?", "MX")).isFalse();
    }
}
