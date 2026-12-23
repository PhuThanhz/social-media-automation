package com.autopost.saas.service;

import com.autopost.saas.entity.FacebookSchedule;
import com.autopost.saas.entity.SocialAccount;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.YearMonth;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class PostCalendarTest {

    private static final LocalDateTime NOW = LocalDateTime.of(2026, 12, 23, 10, 0);
    private static final YearMonth DEC = YearMonth.of(2026, 12);

    private final List<SocialAccount> accounts = List.of(
            acc(35L, "FACEBOOK_PROFILE", "PERSONAL_PROFILE_COOKIE", "100", "👤 Nick Cá Nhân (Via An)", "c_user=100; xs=a", null),
            acc(36L, "FACEBOOK_PROFILE", "PERSONAL_PROFILE_COOKIE", "200", "Via Phú", "c_user=200; xs=b", null),
            acc(1L, "FACEBOOK_PAGE", "PERSONAL_COOKIE", "900", "Page Sen", "c_user=100; xs=a", 35L),
            acc(2L, "FACEBOOK_PAGE", "PERSONAL_COOKIE", "900", "Page Sen", "c_user=200; xs=b", null),
            acc(3L, "FACEBOOK_GROUP", "PERSONAL_COOKIE", "555", "Nhóm Mèo", null, 1L),
            acc(4L, "FACEBOOK_PAGE", "PAGE_TOKEN", "900", "Page Sen", "EAAB", null));

    @Test
    void resolvesViaThroughIdentityThenCookie() {
        Map<Long, String> via = PostCalendar.viaByConnection(accounts);
        assertThat(via).containsEntry(1L, "35").containsEntry(2L, "36").containsEntry(3L, "35")
                .containsEntry(4L, PostCalendar.GRAPH).containsEntry(35L, "35");
    }

    @Test
    void identityLoopDoesNotHang() {
        var loop = List.of(acc(7L, "FACEBOOK_PAGE", "PERSONAL_COOKIE", "1", "a", null, 8L),
                acc(8L, "FACEBOOK_PAGE", "PERSONAL_COOKIE", "2", "b", null, 7L));
        assertThat(PostCalendar.viaByConnection(loop).values()).containsOnly(PostCalendar.UNKNOWN);
    }

    @Test
    void placesPublishedOnRealDayAndOverdueWaitingOnToday() {
        List<PostCalendar.Item> items = items(
                row(1, "PUBLISHED", "900:PERSONAL_COOKIE:1", at(20, 23), at(21, 0)),
                row(2, "PENDING", "900:PERSONAL_COOKIE:1", at(21, 23), null),
                row(3, "NEEDS_REVIEW", "900:PERSONAL_COOKIE:1", at(18, 8), null),
                row(4, "PENDING", "900:PERSONAL_COOKIE:1", at(28, 8), null));
        assertThat(ids(PostCalendar.day(items, LocalDate.of(2026, 12, 21), null, null, null, NOW))).containsExactly(1L);
        assertThat(ids(PostCalendar.day(items, NOW.toLocalDate(), null, null, null, NOW))).containsExactly(2L);
        assertThat(items.get(1).overdue()).isTrue();
        assertThat(ids(PostCalendar.day(items, LocalDate.of(2026, 12, 18), null, null, null, NOW))).containsExactly(3L);
        assertThat(ids(PostCalendar.day(items, LocalDate.of(2026, 12, 28), null, null, null, NOW))).containsExactly(4L);
    }

    @Test
    @SuppressWarnings("unchecked")
    void monthFiltersByViaAndPageAndShowsProblemsFirst() {
        List<PostCalendar.Item> items = items(
                row(1, "PUBLISHED", "900:PERSONAL_COOKIE:1", at(20, 8), at(20, 8)),
                row(2, "PUBLISHED", "900:PERSONAL_COOKIE:1", at(20, 9), at(20, 9)),
                row(3, "PUBLISHED", "900:PERSONAL_COOKIE:1", at(20, 10), at(20, 10)),
                row(4, "FAILED", "900:PERSONAL_COOKIE:1", at(20, 11), null),
                row(5, "PUBLISHED", "900:PERSONAL_COOKIE:2", at(20, 8), at(20, 8)),
                row(6, "PUBLISHED", "PERSONAL_PROFILE:PERSONAL_PROFILE_COOKIE:35", at(20, 8), at(20, 8)),
                row(7, "PUBLISHED", "900:PERSONAL_COOKIE:999", at(20, 8), at(20, 8)),
                row(8, "PENDING", "900:PERSONAL_COOKIE:1", LocalDateTime.of(2026, 11, 30, 8, 0), null));

        Map<String, Object> m = PostCalendar.month(items, accounts, DEC, "35", null, null, NOW);
        assertThat((Map<String, Object>) m.get("total")).containsEntry("published", 4).containsEntry("failed", 1).containsEntry("waiting", 1);
        Map<String, Object> day = ((Map<String, Map<String, Object>>) m.get("days")).get("2026-12-20");
        assertThat(ids((List<PostCalendar.Item>) day.get("items"))).containsExactly(4L, 1L, 6L);
        assertThat((List<Map<String, Object>>) m.get("vias")).extracting(v -> v.get("name"), v -> v.get("count"))
                .containsExactly(org.assertj.core.groups.Tuple.tuple("Via An", 6), org.assertj.core.groups.Tuple.tuple("Via Phú", 1),
                        org.assertj.core.groups.Tuple.tuple("Kết nối đã xoá", 1));
        assertThat((List<Map<String, Object>>) m.get("pages")).extracting(p -> p.get("id")).containsExactly("900", "PERSONAL_PROFILE");

        Map<String, Object> onePage = PostCalendar.month(items, accounts, DEC, "35", "PERSONAL_PROFILE", null, NOW);
        assertThat((Map<String, Object>) onePage.get("total")).containsEntry("published", 1);
        // Bài chờ quá giờ từ tháng trước nằm ở hôm nay, không lặp lại trong tháng cũ
        assertThat((Map<String, Object>) PostCalendar.month(items, accounts, YearMonth.of(2026, 11), null, null, null, NOW).get("days")).isEmpty();
    }

    @Test
    void namesGroupsAndFallsBackToContent() {
        PostCalendar.Item i = items(row(1, "PENDING", "900:PERSONAL_COOKIE:1", at(25, 8), null)).get(0);
        assertThat(i.groups()).isEqualTo("Nhóm Mèo, la");
        assertThat(i.title()).isEqualTo("Nội dung bài");
        assertThat(i.pageName()).isEqualTo("Page Sen");
    }

    @Test
    void tellsGraphFromCookie() {
        SocialAccount graphOn = acc(5L, "FACEBOOK_PAGE", "PERSONAL_COOKIE", "61", "Bật Graph", "c_user=100; xs=a", 35L);
        graphOn.setGraphPageId("900");
        graphOn.setGraphPosting(true);
        List<SocialAccount> all = new java.util.ArrayList<>(accounts);
        all.add(graphOn);
        String on = "61:PERSONAL_COOKIE:5", off = "900:PERSONAL_COOKIE:1";
        assertThat(channel(all, "PENDING", on, null, null, null)).isEqualTo(PostCalendar.Channel.GRAPH);
        assertThat(channel(all, "PENDING", on, "GROUP_ONLY:555", null, null)).isEqualTo(PostCalendar.Channel.COOKIE);
        assertThat(channel(all, "PENDING", on, "555", null, null)).isEqualTo(PostCalendar.Channel.MIXED);
        assertThat(channel(all, "PENDING", off, null, null, null)).isEqualTo(PostCalendar.Channel.COOKIE);
        assertThat(channel(all, "PENDING", off, null, "STORY", null)).isEqualTo(PostCalendar.Channel.GRAPH);
        assertThat(channel(all, "PUBLISHED", on, null, null, null)).as("token hỏng lúc đăng, đã chuyển sang cookie").isEqualTo(PostCalendar.Channel.COOKIE);
        assertThat(channel(all, "PUBLISHED", on, null, null, "900_1")).isEqualTo(PostCalendar.Channel.GRAPH);
        assertThat(channel(all, "PUBLISHED", "900:PAGE_TOKEN:4", null, "STORY", null)).isEqualTo(PostCalendar.Channel.GRAPH);
        accounts.get(5).setTokenStatus("EXPIRED");
        assertThat(channel(all, "PENDING", on, null, null, null)).isEqualTo(PostCalendar.Channel.COOKIE);
    }

    private static PostCalendar.Channel channel(List<SocialAccount> all, String status, String target, String groups, String type, String fbPostId) {
        Object[] r = row(1, status, target, at(20, 8), at(20, 8));
        r[7] = groups; r[10] = type; r[11] = fbPostId;
        return PostCalendar.items(List.<Object[]>of(r), all, NOW).get(0).channel();
    }

    @Test
    @SuppressWarnings("unchecked")
    void includesMetaSchedulesAndFiltersByChannel() {
        SocialAccount linked = acc(5L, "FACEBOOK_PAGE", "PERSONAL_COOKIE", "61", "Page A", "c_user=100; xs=a", 35L);
        linked.setGraphPageId("777");
        List<SocialAccount> all = new java.util.ArrayList<>(accounts);
        all.add(linked);
        List<PostCalendar.Item> meta = PostCalendar.metaItems(List.of(meta(1, "CONFIRMED", at(18, 6)), meta(2, "CONFIRMED", at(26, 6)),
                meta(3, "PUBLISHED", at(15, 6)), meta(4, "REJECTED", at(15, 7))), all, NOW);
        assertThat(meta).extracting(PostCalendar.Item::status).containsExactly("META_UNCONFIRMED", "META_SCHEDULED", "PUBLISHED", "FAILED");
        assertThat(meta.get(0).id()).isEqualTo(-1L);
        assertThat(meta.get(0).at()).isEqualTo(at(18, 6));
        assertThat(meta).extracting(PostCalendar.Item::pageId).containsOnly("61");

        List<PostCalendar.Item> items = new java.util.ArrayList<>(meta);
        items.addAll(items(row(1, "PUBLISHED", "900:PERSONAL_COOKIE:1", at(20, 8), at(20, 8))));
        Map<String, Object> graph = PostCalendar.month(items, all, DEC, null, null, PostCalendar.Channel.GRAPH, NOW);
        assertThat((Map<String, Object>) graph.get("channels")).containsEntry("ALL", 5).containsEntry("GRAPH", 4).containsEntry("COOKIE", 1);
        assertThat((Map<String, Object>) graph.get("total")).containsEntry("published", 1).containsEntry("review", 1).containsEntry("waiting", 1).containsEntry("failed", 1);
        Map<String, Map<String, Object>> days = (Map<String, Map<String, Object>>) PostCalendar.month(items, all, DEC, null, null, null, NOW).get("days");
        assertThat(days.get("2026-12-15")).containsEntry("graph", 2);
        assertThat(days.get("2026-12-20")).containsEntry("graph", 0);
        assertThat(PostCalendar.day(items, LocalDate.of(2026, 12, 20), null, null, PostCalendar.Channel.GRAPH, NOW)).isEmpty();
    }

    private static FacebookSchedule meta(long id, String state, LocalDateTime at) {
        FacebookSchedule s = new FacebookSchedule();
        s.setId(id); s.setState(state); s.setPageId("777"); s.setPageName("Page A"); s.setPreview("Bài Meta");
        s.setPublishAt(at.atZone(java.time.ZoneId.systemDefault()).toEpochSecond());
        return s;
    }

    private List<PostCalendar.Item> items(Object[]... rows) {
        return PostCalendar.items(List.of(rows), accounts, NOW);
    }

    private static List<Long> ids(List<PostCalendar.Item> l) {
        return l.stream().map(PostCalendar.Item::id).toList();
    }

    private static LocalDateTime at(int day, int hour) {
        return LocalDateTime.of(2026, 12, day, hour, 0);
    }

    private static Object[] row(long id, String status, String target, LocalDateTime scheduled, LocalDateTime published) {
        return new Object[]{id, status, target, scheduled, published, null, "Nội  dung\nbài", "GROUP_ONLY:555, la", null, null, null, null};
    }

    private static SocialAccount acc(Long id, String platform, String type, String pid, String name, String token, Long identity) {
        SocialAccount a = new SocialAccount();
        a.setId(id); a.setPlatform(platform); a.setAccountType(type); a.setPlatformAccountId(pid);
        a.setPageName(name); a.setAccessToken(token); a.setPostingIdentityAccountId(identity);
        return a;
    }
}
