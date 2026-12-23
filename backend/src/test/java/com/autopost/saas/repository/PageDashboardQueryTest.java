package com.autopost.saas.repository;

import com.autopost.saas.entity.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.autoconfigure.orm.jpa.TestEntityManager;
import org.springframework.data.domain.PageRequest;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/** Các truy vấn của trang Theo dõi Page chạy trên H2 trong bộ nhớ (không đụng CSDL thật). */
@DataJpaTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:pagedash;MODE=MySQL;DATABASE_TO_LOWER=TRUE;CASE_INSENSITIVE_IDENTIFIERS=TRUE;NON_KEYWORDS=VALUE,KEY,USER,YEAR,MONTH,DAY,HOUR,MINUTE,SECOND",
        "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password=",
        "spring.jpa.database-platform=org.hibernate.dialect.H2Dialect",
        "spring.jpa.hibernate.ddl-auto=create-drop", "spring.flyway.enabled=false"})
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
class PageDashboardQueryTest {

    @Autowired TestEntityManager em;
    @Autowired PostQueueRepository posts;
    @Autowired SocialAccountRepository accounts;
    @Autowired FacebookScheduleRepository receipts;

    @Test
    void groupsPublishedPostsByTargetAndDay() {
        User u = em.persist(User.builder().username("t").email("t@example.test").password("x").build());
        Campaign c = em.persist(Campaign.builder().user(u).name("c").status("ACTIVE").build());
        LocalDateTime d = LocalDateTime.of(2026, 12, 20, 8, 0);
        post(c, "999:PERSONAL_COOKIE:1", "PUBLISHED", d);
        post(c, "999:PERSONAL_COOKIE:1", "WARNING", d.plusHours(3));
        post(c, "999:PERSONAL_COOKIE:1", "PUBLISHED", d.plusDays(1));
        post(c, "999:PERSONAL_COOKIE:1", "FAILED", null);
        post(c, "888:PAGE_TOKEN:2", "PUBLISHED", d.minusDays(100));
        em.flush();

        List<Object[]> rows = posts.countPublishedByTargetAndDay(u.getId(), d.minusDays(30));
        assertThat(rows).hasSize(2);
        Object[] first = rows.stream().filter(r -> r[1].toString().startsWith("2026-12-20")).findFirst().orElseThrow();
        assertThat(((Number) first[2]).intValue()).isEqualTo(2);
        assertThat(first[3]).isEqualTo(d.plusHours(3));
        assertThat(posts.findRecentPublishedByTargets(u.getId(), Set.of("999:PERSONAL_COOKIE:1"), PageRequest.of(0, 2)))
                .extracting(PostQueue::getPublishedAt).containsExactly(d.plusDays(1), d.plusHours(3));
    }

    @Test
    void calendarQueriesReadPublishedInRangeAndOpenPosts() {
        User u = em.persist(User.builder().username("k").email("k@example.test").password("x").build());
        Campaign c = em.persist(Campaign.builder().user(u).name("c").status("ACTIVE").build());
        LocalDateTime d = LocalDateTime.of(2026, 12, 1, 0, 0);
        post(c, "9:PERSONAL_COOKIE:1", "PUBLISHED", d);
        post(c, "9:PERSONAL_COOKIE:1", "PUBLISHED", d.plusMonths(1));
        for (String st : List.of("PENDING", "FAILED", "CANCELLED")) {
            em.persist(PostQueue.builder().campaign(c).status(st).scheduledAt(d.plusDays(2)).targetFanpageId("9:PERSONAL_COOKIE:1").content("nội dung").build());
        }
        em.flush();
        List<Object[]> published = posts.findPublishedForCalendar(u.getId(), d, d.plusMonths(1));
        assertThat(published).hasSize(1);
        assertThat(published.get(0)).hasSize(12);
        List<Object[]> open = posts.findOpenForCalendar(u.getId(), d.plusMonths(1));
        assertThat(open).extracting(r -> r[1]).containsExactlyInAnyOrder("PENDING", "FAILED");
        assertThat(open.get(0)[6]).isEqualTo("nội dung");
    }

    @Test
    void findsOnlyPastUnconfirmedMetaSchedules() {
        Long due = receipt("CONFIRMED", "r1", 500);
        receipt("PUBLISHED", "r2", 500);
        receipt("REJECTED", null, 500);
        receipt("UNKNOWN", null, 500);
        receipt("CONFIRMED", "r3", 5000);
        em.flush();
        assertThat(receipts.findDue(100, 1000, PageRequest.of(0, 10))).extracting(FacebookSchedule::getId).containsExactly(due);
        assertThat(receipts.findByOwnerIdAndPublishAtGreaterThan(7L, 1000)).hasSize(1);
        receipts.updateState(due, "PUBLISHED");
        em.clear();
        assertThat(receipts.findDue(100, 1000, PageRequest.of(0, 10))).isEmpty();
    }

    private Long receipt(String state, String remoteId, long at) {
        FacebookSchedule r = new FacebookSchedule();
        r.setOwnerId(7L); r.setAccountId(1L); r.setPageId("1"); r.setState(state); r.setRemoteId(remoteId); r.setPublishAt(at);
        return em.persist(r).getId();
    }

    @Test
    void doesNotMarkFreshlyReplacedTokenAsExpired() {
        User u = em.persist(User.builder().username("t2").email("t2@example.test").password("x").build());
        SocialAccount a = em.persist(SocialAccount.builder().user(u).platform("FACEBOOK_PAGE").accountType("PAGE_TOKEN")
                .platformAccountId("1").accessToken("moi").tokenStatus("OK").build());
        em.flush();
        assertThat(accounts.markTokenExpired(a.getId(), "cu")).isZero();
        assertThat(accounts.markTokenExpired(a.getId(), "moi")).isEqualTo(1);
        em.clear();
        assertThat(accounts.findById(a.getId()).orElseThrow().getTokenStatus()).isEqualTo("EXPIRED");
    }

    private void post(Campaign c, String target, String status, LocalDateTime at) {
        em.persist(PostQueue.builder().campaign(c).targetFanpageId(target).status(status).publishedAt(at).build());
    }
}
