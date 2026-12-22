package com.autopost.saas.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class XPostScraperTest {

    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void recognizesStatusLinks() {
        assertThat(XPostScraper.statusId("https://x.com/catsofx/status/9990000000000000024?s=46&t=abc")).isEqualTo("9990000000000000024");
        assertThat(XPostScraper.statusId("https://twitter.com/elonmusk/status/9990000000000000025")).isEqualTo("9990000000000000025");
        assertThat(XPostScraper.statusId("https://mobile.twitter.com/a_b/status/123456789/video/1")).isEqualTo("123456789");
        assertThat(XPostScraper.statusId("https://x.com/i/web/status/123456789")).isEqualTo("123456789");
        assertThat(XPostScraper.statusId("https://fxtwitter.com/u/status/123456789")).isEqualTo("123456789");
        assertThat(XPostScraper.statusId("https://x.com/catsofx")).isNull();
        assertThat(XPostScraper.statusId("https://www.threads.com/@a/post/Dd1")).isNull();
    }

    @Test
    void tokenMatchesXWidgetFormula() {
        // giá trị tính bằng JavaScript: ((id/1e15)*Math.PI).toString(36).replace(/(0+|\.)/g,'')
        assertThat("2zqic77uqyk").startsWith(XPostScraper.token("1234567890123456789").substring(0, 8));
        assertThat("4jrc1c649d").startsWith(XPostScraper.token("1876543210987654321").substring(0, 8));
    }

    @Test
    @SuppressWarnings("unchecked")
    void parsesVideoAndPhotoPickingBestMp4() throws Exception {
        String json = """
            {"__typename":"Tweet","id_str":"99","text":"Mèo con &amp; chó https://t.co/abc xem https://t.co/MEDIA",
             "favorite_count":1200,"conversation_count":30,
             "user":{"screen_name":"catsofx"},
             "entities":{"urls":[{"url":"https://t.co/abc","expanded_url":"https://example.com/a"}]},
             "mediaDetails":[
               {"type":"video","video_info":{"variants":[
                 {"content_type":"application/x-mpegURL","url":"https://video.twimg.com/x.m3u8"},
                 {"content_type":"video/mp4","bitrate":632000,"url":"https://video.twimg.com/low.mp4"},
                 {"content_type":"video/mp4","bitrate":2176000,"url":"https://video.twimg.com/high.mp4"}]}},
               {"type":"photo","media_url_https":"https://pbs.twimg.com/media/P.jpg"}]}""";
        Map<String, Object> item = XPostScraper.parse(mapper.readTree(json), "https://twitter.com/catsofx/status/99?s=20");

        assertThat(item.get("content")).isEqualTo("Mèo con & chó https://example.com/a xem");
        assertThat(item.get("author")).isEqualTo("@catsofx");
        assertThat(item.get("originalUrl")).isEqualTo("https://x.com/catsofx/status/99");
        assertThat((List<String>) item.get("mediaUrls")).containsExactly("https://video.twimg.com/high.mp4", "https://pbs.twimg.com/media/P.jpg?name=large");
        assertThat((List<String>) item.get("mediaKinds")).containsExactly("video", "image");
        assertThat(item.get("videoCount")).isEqualTo(1L);
        assertThat(item.get("mediaType")).isEqualTo("video");
    }

    @Test
    void tombstoneIsRejected() throws Exception {
        assertThat(XPostScraper.parse(mapper.readTree("{\"__typename\":\"TweetTombstone\"}"), "https://x.com/a/status/1")).isNull();
    }
}
