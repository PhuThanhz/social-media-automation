package com.autopost.saas.scheduler;

import com.autopost.saas.entity.PostQueue;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class CampaignSchedulerGroupIdentitySafetyTest {

    @Test
    void groupOnlyPostKeepsItsSelectedVia() {
        PostQueue post = new PostQueue();
        post.setTargetGroupNames("GROUP_ONLY:factsknowledgehub");

        assertFalse(CampaignScheduler.canBalanceCoAdmin(post));
    }

    @Test
    void pageOnlyPostCanStillUseCoAdminBalancing() {
        PostQueue post = new PostQueue();
        post.setTargetGroupNames(null);

        assertTrue(CampaignScheduler.canBalanceCoAdmin(post));
    }
}
