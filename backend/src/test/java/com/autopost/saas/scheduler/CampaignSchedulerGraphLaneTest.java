package com.autopost.saas.scheduler;

import com.autopost.saas.entity.PostQueue;
import com.autopost.saas.entity.SocialAccount;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.function.BiPredicate;

import static org.assertj.core.api.Assertions.assertThat;

class CampaignSchedulerGraphLaneTest {

    private static final BiPredicate<SocialAccount, String> HAS_TOKEN = (acc, graphId) -> true;
    private static final BiPredicate<SocialAccount, String> NO_TOKEN = (acc, graphId) -> false;

    @Test
    void pageOnlyPostOfGraphEnabledPageGetsItsOwnLaneKeyedByGraphId() {
        SocialAccount page = cookiePage(164L, "99900000000001", "9990000000000002", true);
        String key = CampaignScheduler.graphLaneKey(page, post(1L, "99900000000001:PERSONAL_COOKIE:164", null), HAS_TOKEN);
        assertThat(key).isEqualTo("graph-page:9990000000000002");
        assertThat(CampaignScheduler.isGraphLane(key)).isTrue();
    }

    @Test
    void postWithGroupLegStaysInNickLane() {
        SocialAccount page = cookiePage(164L, "99900000000001", "9990000000000002", true);
        assertThat(CampaignScheduler.graphLaneKey(page,
                post(1L, "99900000000001:PERSONAL_COOKIE:164", "GROUP_ONLY:999000000000003"), HAS_TOKEN)).isNull();
    }

    @Test
    void switchOffOrNoUsableTokenStaysInNickLane() {
        SocialAccount off = cookiePage(166L, "99900000000004", "9990000000000005", null);
        SocialAccount on = cookiePage(164L, "99900000000001", "9990000000000002", true);
        assertThat(CampaignScheduler.graphLaneKey(off, post(1L, "99900000000004:PERSONAL_COOKIE:166", null), HAS_TOKEN)).isNull();
        assertThat(CampaignScheduler.graphLaneKey(on, post(2L, "99900000000001:PERSONAL_COOKIE:164", null), NO_TOKEN)).isNull();
    }

    @Test
    void withoutGraphPageIdFallsBackToPlatformId() {
        SocialAccount page = cookiePage(110L, "999000000000006", null, true);
        assertThat(CampaignScheduler.graphLaneKey(page, post(1L, "999000000000006:PERSONAL_COOKIE:110", null), HAS_TOKEN))
                .isEqualTo("graph-page:999000000000006");
    }

    @Test
    void sameTargetSplitsIntoGraphLaneAndNickLaneByGroupLeg() {
        LocalDateTime t = LocalDateTime.of(2026, 12, 14, 8, 0);
        PostQueue pageOnly = post(1L, "99900000000001:PERSONAL_COOKIE:164", null);
        pageOnly.setScheduledAt(t);
        PostQueue withGroup = post(2L, "99900000000001:PERSONAL_COOKIE:164", "GROUP_ONLY:999000000000003");
        withGroup.setScheduledAt(t);

        Map<String, List<PostQueue>> lanes = CampaignScheduler.groupPendingPosts(List.of(pageOnly, withGroup),
                p -> p.getTargetGroupNames() == null ? "graph-page:9990000000000002" : "facebook-cookie:nick");

        assertThat(lanes).containsOnlyKeys("graph-page:9990000000000002", "facebook-cookie:nick");
    }

    private static SocialAccount cookiePage(Long id, String pageId, String graphPageId, Boolean graphPosting) {
        return SocialAccount.builder().id(id).platform("FACEBOOK_PAGE").platformAccountId(pageId)
                .accountType("PERSONAL_COOKIE").accessToken("c_user=123; xs=a")
                .graphPageId(graphPageId).graphPosting(graphPosting).build();
    }

    private static PostQueue post(Long id, String target, String groups) {
        return PostQueue.builder().id(id).status("PENDING").scheduledAt(LocalDateTime.of(2026, 12, 14, 8, 0))
                .targetFanpageId(target).targetGroupNames(groups).build();
    }

    @Test
    void storyOnPageWithTokenUsesGraphLaneWithoutSwitch() {
        SocialAccount page = SocialAccount.builder().id(166L).platformAccountId("99900000000004")
                .graphPageId("9990000000000005").accountType("PERSONAL_COOKIE").build();
        PostQueue story = PostQueue.builder().postType("STORY").build();
        PostQueue feed = PostQueue.builder().build();
        assertThat(CampaignScheduler.graphLaneKey(page, story, (a, g) -> true)).isEqualTo("graph-page:9990000000000005");
        assertThat(CampaignScheduler.graphLaneKey(page, feed, (a, g) -> true)).isNull();
        assertThat(CampaignScheduler.graphLaneKey(page, story, (a, g) -> false)).isNull();
    }
}
