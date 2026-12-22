package com.autopost.saas.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class GraphEngagementServiceTest {

    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void commentsSkipPageOwnAndDetectPageReply() throws Exception {
        String json = """
            {"data":[{"id":"P_1","message":"Bài mèo","permalink_url":"https://fb/1","comments":{"data":[
              {"id":"c1","message":"Dép","created_time":"2026-12-13T10:00:00+0000","is_hidden":false,"can_hide":true,"comment_count":1,
               "comments":{"data":[{"from":{"id":"P","name":"Pet Island"},"message":"Cảm ơn"}]}},
              {"id":"c2","message":"Mua ở đâu","created_time":"2026-12-13T11:00:00+0000","can_hide":true,"comment_count":0},
              {"id":"c3","from":{"id":"P","name":"Pet Island"},"message":"Link: shopee"}
            ]}}]}""";
        List<Map<String, Object>> rows = GraphEngagementService.parseComments(mapper.readTree(json), "P", "Pet Island");
        assertThat(rows).extracting(m -> m.get("id")).containsExactly("c1", "c2");
        assertThat(rows.get(0).get("replied")).isEqualTo(true);
        assertThat(rows.get(1).get("replied")).isEqualTo(false);
        assertThat(rows.get(1).get("postUrl")).isEqualTo("https://fb/1");
    }

    @Test
    void postsReadViewsFromInsights() throws Exception {
        String json = """
            {"data":[{"id":"P_9","created_time":"2026-12-13T12:00:00+0000","message":"x",
              "reactions":{"summary":{"total_count":22}},"comments":{"summary":{"total_count":3}},"shares":{"count":4},
              "insights":{"data":[{"name":"post_media_view","values":[{"value":99}]},{"name":"post_total_media_view_unique","values":[{"value":50}]}]}}]}""";
        Map<String, Object> p = GraphEngagementService.parsePosts(mapper.readTree(json), "P", "Pet").get(0);
        assertThat(p.get("views")).isEqualTo(99L);
        assertThat(p.get("reactions")).isEqualTo(22L);
        assertThat(p.get("shares")).isEqualTo(4L);
    }

    @Test
    void cleanNameDropsGraphSuffix() {
        assertThat(GraphEngagementService.cleanName("Làm Sen  (Graph API)")).isEqualTo("Làm Sen");
    }

    @Test
    void reelMergesIntoPostAndGroupVideoBecomesOwnRow() throws Exception {
        String posts = """
            {"data":[{"id":"P_1","permalink_url":"https://www.facebook.com/reel/111/","message":"reel",
              "insights":{"data":[{"name":"post_media_view","values":[{"value":7}]}]}}]}""";
        String videos = """
            {"data":[{"id":"111","permalink_url":"/reel/111/","views":9},
                     {"id":"222","permalink_url":"/groups/g1/permalink/333/","views":36228,"description":"video nhóm"}]}""";
        List<Map<String, Object>> merged = GraphEngagementService.mergeVideos(
                GraphEngagementService.parsePosts(mapper.readTree(posts), "P", "Pet"),
                GraphEngagementService.parseVideos(mapper.readTree(videos), "P", "Pet"));
        assertThat(merged).hasSize(2);
        assertThat(merged.get(0).get("views")).isEqualTo(9L);
        assertThat(merged.get(0).get("place")).isEqualTo("REEL");
        assertThat(merged.get(1).get("place")).isEqualTo("GROUP");
        assertThat(merged.get(1).get("url")).isEqualTo("https://www.facebook.com/groups/g1/permalink/333/");
    }
}
