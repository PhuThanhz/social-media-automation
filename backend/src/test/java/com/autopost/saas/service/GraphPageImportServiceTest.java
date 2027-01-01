package com.autopost.saas.service;

import com.autopost.saas.entity.SocialAccount;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

class GraphPageImportServiceTest {

    @Test
    void unknownScopesAreNullNotEmpty() throws Exception {
        ObjectMapper m = new ObjectMapper();
        assertThat(GraphPageImportService.scopesOf(null)).isNull();
        assertThat(GraphPageImportService.scopesOf(m.readTree("{\"data\":{}}"))).isNull();
        assertThat(GraphPageImportService.scopesOf(m.readTree("{\"data\":{\"scopes\":[\"read_insights\"]}}"))).containsExactly("read_insights");
    }

    @Test
    void listsConnectedPagesThatTheNewTokenLacks() {
        List<SocialAccount> mine = List.of(
                SocialAccount.builder().accountType("PAGE_TOKEN").platformAccountId("999001").pageName("Trang A (Graph API)").build(),
                SocialAccount.builder().accountType("PAGE_TOKEN").platformAccountId("999002").pageName("Trang B (Graph API)").build(),
                SocialAccount.builder().accountType("PERSONAL_COOKIE").platformAccountId("999003").pageName("Trang C").build());
        assertThat(GraphPageImportService.connectedButMissing(mine, Set.of("999001"))).containsExactly("Trang B");
    }
}
