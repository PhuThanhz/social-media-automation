package com.autopost.saas.desktop;

import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.entity.User;
import com.autopost.saas.repository.SocialAccountRepository;
import com.autopost.saas.repository.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class DesktopDefaultGroupsTest {

    private static final List<String> OLD = List.of("263510030791508", "352102219461769", "247792223017151");
    private static final List<String> NEW = List.of("414495725353336", "442952455895343", "391775555405184");

    @TempDir
    Path dataDir;

    private final List<SocialAccount> saved = new ArrayList<>();
    private final User user = new User();
    private DesktopDefaultGroups groups;

    @BeforeEach
    void setUp() {
        user.setId(1L);
        SocialAccountRepository accounts = mock(SocialAccountRepository.class);
        UserRepository users = mock(UserRepository.class);
        when(users.findAll()).thenReturn(List.of(user));
        when(accounts.findByUserIdAndPlatform(1L, "FACEBOOK_GROUP")).thenAnswer(i -> new ArrayList<>(saved));
        when(accounts.save(any())).thenAnswer(i -> {
            saved.add(i.getArgument(0));
            return i.getArgument(0);
        });
        groups = new DesktopDefaultGroups(accounts, users);
    }

    private List<String> ids() {
        return saved.stream().map(SocialAccount::getPlatformAccountId).toList();
    }

    @Test
    void newUserGetsAllSixGroups() {
        groups.seedFor(user);
        List<String> all = new ArrayList<>(OLD);
        all.addAll(NEW);
        assertEquals(all, ids());
    }

    /** Khách đã nhận đợt cũ rồi tự xóa: cập nhật app chỉ thêm 3 nhóm mới, không thêm lại nhóm đã xóa. */
    @Test
    void updatedInstallGetsOnlyTheNewGroups() throws Exception {
        Files.writeString(dataDir.resolve("default-groups-v2.done"), "ok");
        groups.backfill(dataDir);
        assertEquals(NEW, ids());
    }

    @Test
    void deletedGroupsAreNotAddedBackOnRestart() {
        groups.backfill(dataDir);
        saved.clear();
        groups.backfill(dataDir);
        assertEquals(List.of(), ids());
    }

    @Test
    void groupTheUserAlreadyHasIsNotDuplicated() {
        SocialAccount mine = new SocialAccount();
        mine.setPlatformAccountId("391775555405184");
        saved.add(mine);
        groups.backfill(dataDir);
        assertEquals(1, ids().stream().filter("391775555405184"::equals).count());
        assertEquals(6, saved.size());
    }
}
