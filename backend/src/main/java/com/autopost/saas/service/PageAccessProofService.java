package com.autopost.saas.service;

import com.autopost.saas.entity.FacebookPageAccess;
import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.repository.FacebookPageAccessRepository;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Bằng chứng 1 kết nối Trang (cookie của 1 Via) THỰC SỰ có quyền trên Trang đó.
 *
 * Bảng facebook_page_accesses trộn 2 loại "VERIFIED": loại do worker quét thật (Meta Accounts Center / đổi
 * danh tính) và loại tự ghi khi lưu kết nối ("Đã khai báo/thêm trực tiếp bằng i_user."). Loại thứ hai KHÔNG
 * chứng minh gì: 18/11 dán cookie Huỳnh Thạnh Phú lên các kết nối của Thành An đã ghi 13 cặp như vậy, rồi
 * syncCoAdminConnections tự sinh kết nối rác (#189–#201) từ đó. Chỉ coi là có quyền khi:
 *  - SCAN: worker đã thấy Trang trong danh sách Trang của Via (VERIFIED/DISCOVERED từ quét thật), hoặc
 *  - POSTED: đã từng đăng thành công đúng qua kết nối này.
 */
@Service
@Slf4j
public class PageAccessProofService {

    public enum Proof { SCAN, POSTED, UNVERIFIED, NO_ACCESS }

    static final String DECLARED_MESSAGE = "Đã khai báo/thêm trực tiếp bằng i_user.";
    private static final String AUTO_SYNC_MESSAGE = "Tự động đồng bộ từ hệ thống";
    private static final long CACHE_MS = 5 * 60_000L;

    private final FacebookPageAccessRepository accessRepository;
    private final JdbcTemplate jdbcTemplate;

    private volatile Set<String> publishedTargetsCache = Set.of();
    private volatile long publishedTargetsAt = 0L;

    public PageAccessProofService(FacebookPageAccessRepository accessRepository, JdbcTemplate jdbcTemplate) {
        this.accessRepository = accessRepository;
        this.jdbcTemplate = jdbcTemplate;
    }

    /** Dòng quyền chỉ do hệ thống tự ghi khi lưu kết nối — không phải kết quả quét. */
    public static boolean isSelfDeclared(FacebookPageAccess access) {
        if (access == null) return true;
        String msg = access.getVerificationMessage();
        return msg == null || msg.isBlank() || DECLARED_MESSAGE.equals(msg) || AUTO_SYNC_MESSAGE.equals(msg);
    }

    /** Worker quét thật đã thấy Via quản lý Trang (và lần quét đầy đủ sau đó chưa báo mất). */
    public static boolean isScanConfirmed(FacebookPageAccess access) {
        if (access == null || isSelfDeclared(access)) return false;
        String st = access.getVerificationStatus();
        return "VERIFIED".equalsIgnoreCase(st) || "DISCOVERED".equalsIgnoreCase(st);
    }

    static Proof classify(SocialAccount conn, FacebookPageAccess access, boolean postedThroughConnection) {
        if (!isCookiePageConnection(conn)) return Proof.SCAN; // token Graph của chính Trang: luôn đúng Trang
        if (access != null && "NO_ACCESS".equalsIgnoreCase(access.getVerificationStatus())) return Proof.NO_ACCESS;
        if (isScanConfirmed(access)) return Proof.SCAN;
        if (postedThroughConnection) return Proof.POSTED;
        return Proof.UNVERIFIED;
    }

    public static boolean isProven(Proof p) {
        return p == Proof.SCAN || p == Proof.POSTED;
    }

    static boolean isCookiePageConnection(SocialAccount conn) {
        return conn != null && "FACEBOOK_PAGE".equalsIgnoreCase(conn.getPlatform())
                && (conn.getAccountType() == null || "PERSONAL_COOKIE".equalsIgnoreCase(conn.getAccountType()));
    }

    static String targetKey(SocialAccount conn) {
        return conn.getPlatformAccountId().trim() + ":" + (conn.getAccountType() == null ? "PERSONAL_COOKIE" : conn.getAccountType()) + ":" + conn.getId();
    }

    public Proof proofOf(SocialAccount conn) {
        if (!isCookiePageConnection(conn)) return Proof.SCAN;
        if (conn.getPlatformAccountId() == null || conn.getUser() == null) return Proof.UNVERIFIED;
        String cUser = SocialAccountService.extractCUser(conn.getAccessToken());
        FacebookPageAccess access = cUser == null ? null : accessRepository
                .findByUserIdAndPersonalProfileIdAndPageId(conn.getUser().getId(), cUser, conn.getPlatformAccountId().trim())
                .orElse(null);
        return classify(conn, access, publishedTargets().contains(targetKey(conn)));
    }

    public boolean hasProvenAccess(SocialAccount conn) {
        try {
            return isProven(proofOf(conn));
        } catch (Exception e) {
            log.warn("Không kiểm được quyền Trang của kết nối #{}: {}", conn == null ? null : conn.getId(), e.getMessage());
            return true; // lỗi tra cứu không được chặn đăng toàn bộ
        }
    }

    /** Bằng chứng quyền cho mọi kết nối Trang cookie trong danh sách (1 truy vấn cho cả bảng quyền). */
    public Map<Long, Proof> proofs(Long userId, List<SocialAccount> accounts) {
        Map<String, FacebookPageAccess> accessByPair = new HashMap<>();
        accessRepository.findAll().forEach(a -> {
            if (userId == null || (a.getUser() != null && userId.equals(a.getUser().getId()))) {
                accessByPair.put(a.getPersonalProfileId() + "|" + a.getPageId(), a);
            }
        });
        Set<String> published = publishedTargets();
        Map<Long, Proof> out = new HashMap<>();
        for (SocialAccount acc : accounts) {
            if (!isCookiePageConnection(acc) || acc.getPlatformAccountId() == null) continue;
            String cUser = SocialAccountService.extractCUser(acc.getAccessToken());
            FacebookPageAccess access = cUser == null ? null : accessByPair.get(cUser + "|" + acc.getPlatformAccountId().trim());
            out.put(acc.getId(), classify(acc, access, published.contains(targetKey(acc))));
        }
        return out;
    }

    private Set<String> publishedTargets() {
        long now = System.currentTimeMillis();
        if (now - publishedTargetsAt < CACHE_MS) return publishedTargetsCache;
        try {
            Set<String> set = new HashSet<>(jdbcTemplate.queryForList(
                    "SELECT DISTINCT target_fanpage_id FROM post_queue WHERE status = 'PUBLISHED' AND target_fanpage_id LIKE '%:PERSONAL_COOKIE:%'",
                    String.class));
            publishedTargetsCache = set;
            publishedTargetsAt = now;
        } catch (Exception e) {
            log.warn("Không đọc được lịch sử đăng để xác minh quyền Trang: {}", e.getMessage());
        }
        return publishedTargetsCache;
    }
}
