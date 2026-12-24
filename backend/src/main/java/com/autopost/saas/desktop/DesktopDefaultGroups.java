package com.autopost.saas.desktop;

import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.entity.User;
import com.autopost.saas.repository.SocialAccountRepository;
import com.autopost.saas.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Bản Desktop: group Facebook có sẵn cho mọi người dùng mới (vd group Đảo Mèo).
 * - Người dùng mới (tạo tài khoản Chủ lần đầu / Chủ thêm người dùng) → thêm ngay.
 * - Bản cài cũ cập nhật lên → mỗi đợt bổ sung một lần cho người dùng đang có (đánh dấu bằng file trong thư mục
 *   dữ liệu), sau đó khách tự xóa group thì không bị thêm lại.
 * Group không tính vào giới hạn tài khoản của gói (PlanLimitAspect bỏ qua FACEBOOK_GROUP).
 */
@Slf4j
@Component
@ConditionalOnProperty(name = "desktop.mode", havingValue = "true")
@RequiredArgsConstructor
public class DesktopDefaultGroups {

    record DefaultGroup(String name, String groupId) {}

    /** Một đợt group mặc định; marker là file đánh dấu bản cài này đã nhận đợt đó. */
    record Batch(String marker, List<DefaultGroup> groups) {}

    /** Thêm group mặc định = thêm một đợt MỚI với marker mới; sửa đợt cũ thì bản cài đã nhận sẽ không thấy. */
    static final List<Batch> BATCHES = List.of(
            new Batch("default-groups-v2.done", List.of(
                    new DefaultGroup("🐱 Đảo Mèo 1", "263510030791508"),
                    new DefaultGroup("Người Hà Nội", "352102219461769"),
                    new DefaultGroup("Người Sài Gòn", "247792223017151"))),
            new Batch("default-groups-v3.done", List.of(
                    new DefaultGroup("Hóng Hớt Kinh Tế", "414495725353336"),
                    new DefaultGroup("Vietnam Economy News", "442952455895343"),
                    new DefaultGroup("Vietnam Business News", "391775555405184")))
    );
    private static final String PLATFORM = "FACEBOOK_GROUP";

    private final SocialAccountRepository socialAccountRepository;
    private final UserRepository userRepository;

    public void seedFor(User user) {
        BATCHES.forEach(batch -> seed(user, batch.groups()));
    }

    private void seed(User user, List<DefaultGroup> groups) {
        Set<String> existing = new HashSet<>();
        socialAccountRepository.findByUserIdAndPlatform(user.getId(), PLATFORM)
                .forEach(a -> existing.add(a.getPlatformAccountId()));
        for (DefaultGroup g : groups) {
            if (existing.contains(g.groupId())) continue;
            SocialAccount group = new SocialAccount();
            group.setUser(user);
            group.setPlatform(PLATFORM);
            group.setPageName(g.name());
            group.setPlatformAccountId(g.groupId());
            group.setTokenStatus("OK");
            socialAccountRepository.save(group);
        }
    }

    @EventListener(ApplicationReadyEvent.class)
    public void backfillExistingUsers() {
        String dataDir = System.getenv("APP_DATA_DIR");
        if (dataDir == null || dataDir.isBlank()) return;
        backfill(Path.of(dataDir));
    }

    void backfill(Path dataDir) {
        for (Batch batch : BATCHES) {
            Path marker = dataDir.resolve(batch.marker());
            if (Files.exists(marker)) continue;
            try {
                userRepository.findAll().forEach(user -> seed(user, batch.groups()));
                Files.writeString(marker, "ok");
            } catch (Exception e) {
                log.warn("Không thêm được group mặc định ({}): {}", batch.marker(), e.getMessage());
            }
        }
    }
}
