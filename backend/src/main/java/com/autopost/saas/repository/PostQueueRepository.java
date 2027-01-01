package com.autopost.saas.repository;

import com.autopost.saas.entity.PostQueue;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;

@Repository
public interface PostQueueRepository extends JpaRepository<PostQueue, Long> {
    boolean existsByStatusIn(java.util.Collection<String> statuses);
    List<PostQueue> findByCampaignId(Long campaignId);

    // Bài của Threads Studio: targetFanpageId dạng "username:THREADS_COOKIE:connectionId".
    List<PostQueue> findTop500ByTargetFanpageIdContainingOrderByIdDesc(String marker);

    /** Lấy 1000 bài gần nhất để dedup nhanh mà không tải toàn bộ CSDL 10,000+ bài */
    List<PostQueue> findTop1000ByOrderByIdDesc();

    /** [link gốc, trạng thái] của mọi bài lấy từ Threads → nhận ra bài đã dùng dù link threads.net hay threads.com. */
    @Query("SELECT p.originalUrl, p.status FROM PostQueue p WHERE p.originalUrl LIKE '%threads.%' ORDER BY p.id")
    List<Object[]> findThreadsLinks();

    /** Kho link: bài đã đăng, chỉ đọc cột nhẹ (không kéo nội dung bài). */
    @Query("SELECT p.id, SUBSTRING(p.title, 1, 140), p.originalUrl, p.publishedPostUrl, p.publishedGroupPostUrls, p.targetFanpageId, p.targetGroupNames, p.publishedAt, p.postType "
            + "FROM PostQueue p JOIN p.campaign c WHERE c.user.id = :userId AND p.status = 'PUBLISHED' AND p.publishedAt >= :since ORDER BY p.publishedAt DESC, p.id DESC")
    List<Object[]> findPublishedLinks(@org.springframework.data.repository.query.Param("userId") Long userId,
                                      @org.springframework.data.repository.query.Param("since") LocalDateTime since);

    /** Bản phân trang của findByCampaignId, dùng cho các endpoint/lời gọi mới cần giới hạn kích thước lịch sử trả về. */
    Page<PostQueue> findByCampaignId(Long campaignId, Pageable pageable);
    @Query("SELECT p FROM PostQueue p LEFT JOIN FETCH p.campaign c LEFT JOIN FETCH c.user u WHERE p.status = :status AND p.scheduledAt < :time ORDER BY p.scheduledAt ASC, p.id ASC")
    List<PostQueue> findByStatusAndScheduledAtBeforeOrderByScheduledAtAscIdAsc(@org.springframework.data.repository.query.Param("status") String status, @org.springframework.data.repository.query.Param("time") LocalDateTime time, Pageable pageable);

    /**
     * Bài PENDING quá hạn SỚM NHẤT của từng target (Page/connection). Scheduler chỉ gọi khi trang 100 bài
     * cũ nhất đã đầy, để 1 nick đang nghỉ có hàng trăm bài trễ không che mất các nick khác.
     */
    @Query("SELECT p FROM PostQueue p LEFT JOIN FETCH p.campaign c LEFT JOIN FETCH c.user u "
            + "WHERE p.status = 'PENDING' AND p.scheduledAt < :time AND p.targetFanpageId IS NOT NULL "
            + "AND p.id = (SELECT MIN(p2.id) FROM PostQueue p2 WHERE p2.status = 'PENDING' "
            + "  AND p2.targetFanpageId = p.targetFanpageId "
            + "  AND p2.scheduledAt = (SELECT MIN(p3.scheduledAt) FROM PostQueue p3 WHERE p3.status = 'PENDING' "
            + "    AND p3.targetFanpageId = p.targetFanpageId AND p3.scheduledAt < :time)) "
            + "ORDER BY p.scheduledAt ASC, p.id ASC")
    List<PostQueue> findOverduePendingHeadPerTarget(@org.springframework.data.repository.query.Param("time") LocalDateTime time, Pageable pageable);

    default List<PostQueue> findOverduePendingHeadPerTarget(LocalDateTime time) {
        return findOverduePendingHeadPerTarget(time, org.springframework.data.domain.PageRequest.of(0, 300));
    }

    /**
     * Bài Page-only quá hạn sớm nhất của từng target. Cần truy vấn riêng vì backlog GROUP_ONLY có thể
     * lấp đầy trang 100 bài cũ nhất và cũng trở thành head chung của target, làm làn Graph API bị đói.
     */
    @Query("SELECT p FROM PostQueue p LEFT JOIN FETCH p.campaign c LEFT JOIN FETCH c.user u "
            + "WHERE p.status = 'PENDING' AND p.scheduledAt < :time AND p.targetFanpageId IS NOT NULL "
            + "AND (p.targetGroupNames IS NULL OR TRIM(p.targetGroupNames) = '') "
            + "AND p.id = (SELECT MIN(p2.id) FROM PostQueue p2 WHERE p2.status = 'PENDING' "
            + "  AND p2.targetFanpageId = p.targetFanpageId "
            + "  AND (p2.targetGroupNames IS NULL OR TRIM(p2.targetGroupNames) = '') "
            + "  AND p2.scheduledAt = (SELECT MIN(p3.scheduledAt) FROM PostQueue p3 WHERE p3.status = 'PENDING' "
            + "    AND p3.targetFanpageId = p.targetFanpageId "
            + "    AND (p3.targetGroupNames IS NULL OR TRIM(p3.targetGroupNames) = '') "
            + "    AND p3.scheduledAt < :time)) "
            + "ORDER BY p.scheduledAt ASC, p.id ASC")
    List<PostQueue> findOverduePendingPageOnlyHeadPerTarget(@org.springframework.data.repository.query.Param("time") LocalDateTime time, Pageable pageable);

    default List<PostQueue> findOverduePendingPageOnlyHeadPerTarget(LocalDateTime time) {
        return findOverduePendingPageOnlyHeadPerTarget(time, org.springframework.data.domain.PageRequest.of(0, 300));
    }

    /**
     * Giới hạn an toàn mặc định 100 bài mỗi nhịp tick scheduler (5 giây) để bảo vệ JVM Heap & MySQL I/O.
     */
    /** Bài quá hạn có nhóm đích chứa chuỗi này (lọc lại đúng mã nhóm ở Java) — cho nhóm "đăng cả đêm". */
    List<PostQueue> findByStatusAndTargetGroupNamesContainingAndScheduledAtBeforeOrderByScheduledAtAscIdAsc(String status, String groupFragment, LocalDateTime time, Pageable pageable);

    /** Story quá hạn (ngoài khung giờ đăng chung scheduler chỉ xét Story). */
    List<PostQueue> findByStatusAndPostTypeAndScheduledAtBeforeOrderByScheduledAtAscIdAsc(String status, String postType, LocalDateTime time, Pageable pageable);

    default List<PostQueue> findByStatusAndScheduledAtBeforeOrderByScheduledAtAscIdAsc(String status, LocalDateTime time) {
        return findByStatusAndScheduledAtBeforeOrderByScheduledAtAscIdAsc(status, time, org.springframework.data.domain.PageRequest.of(0, 100));
    }
    /** Link ảnh/video của các bài còn có thể được đăng (chờ, chờ duyệt, đang đăng, lỗi chờ đăng lại). */
    @Query("SELECT p.mediaUrls FROM PostQueue p WHERE p.status IN ('PENDING', 'PENDING_APPROVAL', 'PROCESSING', 'FAILED') AND p.mediaUrls IS NOT NULL")
    List<String> findWaitingMediaUrls();

    boolean existsByOriginalUrlAndCampaignId(String originalUrl, Long campaignId);
    @Query("SELECT p.mediaUrls FROM PostQueue p WHERE (p.status IN ('PENDING', 'PROCESSING') OR p.scheduledAt >= :since OR p.publishedAt >= :since) AND p.mediaUrls IS NOT NULL")
    List<String> findReferencedMediaUrls(@org.springframework.data.repository.query.Param("since") LocalDateTime since);

    /** Dedup xuyên suốt mọi campaign của 1 user — tránh đăng trùng khi cùng 1 bài được cào lại từ nguồn khác. */
    boolean existsByOriginalUrlAndCampaign_User_Id(String originalUrl, Long userId);

    /**
     * Bài trong Lịch đăng (đang chờ / đang đăng / đã đăng) có link gốc chứa ID bài này — dùng để chặn
     * gửi trùng cùng 1 bài gốc vào cùng nhóm. Kết quả cần so lại ID chính xác vì LIKE có thể khớp ID dài hơn.
     */
    @Query("SELECT p FROM PostQueue p LEFT JOIN p.campaign c LEFT JOIN c.user u WHERE u.id = :userId AND p.originalUrl LIKE CONCAT('%', :postId, '%') AND p.status IN ('PENDING', 'PROCESSING', 'PUBLISHED', 'PENDING_APPROVAL')")
    List<PostQueue> findActiveByUserIdAndOriginalUrlContaining(@org.springframework.data.repository.query.Param("userId") Long userId, @org.springframework.data.repository.query.Param("postId") String postId);

    /** Thanh "Kiểm tra link": mọi trạng thái, khớp link gốc hoặc link đã đăng. Cần lọc lại chính xác ở tầng gọi. */
    @Query("SELECT p FROM PostQueue p LEFT JOIN FETCH p.campaign c LEFT JOIN c.user u WHERE u.id = :userId AND ("
            + "LOWER(p.originalUrl) LIKE CONCAT('%', :needle, '%') OR LOWER(p.publishedPostUrl) LIKE CONCAT('%', :needle, '%') "
            + "OR LOWER(p.publishedGroupPostUrls) LIKE CONCAT('%', :needle, '%') OR LOWER(p.fbPostId) LIKE CONCAT('%', :needle, '%')) "
            + "ORDER BY p.id DESC")
    List<PostQueue> searchByLinkNeedle(@org.springframework.data.repository.query.Param("userId") Long userId, @org.springframework.data.repository.query.Param("needle") String needle, Pageable pageable);

    /**
     * Dedup theo content-hash (thay cho original_url): khi Playwright không tìm thấy permalink
     * riêng của 1 bài, original_url bị fallback về URL của Group/Page nguồn nên nhiều bài khác
     * nội dung có thể trùng original_url — dedup theo hash nội dung tránh bỏ sót bài mới.
     */
    boolean existsByContentHashAndCampaignId(String contentHash, Long campaignId);

    /** Bản xuyên suốt mọi campaign của 1 user của existsByContentHashAndCampaignId. */
    boolean existsByContentHashAndCampaign_User_Id(String contentHash, Long userId);

    @Query("SELECT COUNT(p) > 0 FROM PostQueue p LEFT JOIN p.campaign c LEFT JOIN c.user u WHERE p.contentHash = :contentHash AND u.id = :userId AND p.createdAt >= :since")
    boolean existsRecentByContentHashAndUserId(String contentHash, Long userId, LocalDateTime since);

    /** Danh sách bài cào tự động hàng loạt đang chờ duyệt trước khi lên lịch đăng thật. */
    @Query("SELECT p FROM PostQueue p LEFT JOIN FETCH p.campaign c LEFT JOIN FETCH c.user u WHERE p.status = 'PENDING_APPROVAL' AND u.id = :userId ORDER BY p.id DESC")
    List<PostQueue> findPendingApprovalByUserId(Long userId);

    /** Duyệt qua Telegram: bài PENDING chưa duyệt sắp tới giờ (tạo trước createdBefore để không tranh với bài vừa thêm). */
    @Query("SELECT p FROM PostQueue p WHERE p.status = 'PENDING' AND p.approvedAt IS NULL AND p.scheduledAt <= :until "
            + "AND p.createdAt < :createdBefore AND p.targetFanpageId IS NOT NULL ORDER BY p.scheduledAt ASC, p.id ASC")
    List<PostQueue> findApprovalCandidates(@org.springframework.data.repository.query.Param("until") LocalDateTime until,
                                           @org.springframework.data.repository.query.Param("createdBefore") LocalDateTime createdBefore,
                                           Pageable pageable);

    /** Giữ bài lại chờ duyệt — chỉ khi bài vẫn PENDING (scheduler chưa lấy đi đăng). */
    @Modifying
    @Transactional
    @Query("UPDATE PostQueue p SET p.status = 'PENDING_APPROVAL', p.approvalSentAt = :now WHERE p.id = :id AND p.status = 'PENDING'")
    int holdForApproval(@org.springframework.data.repository.query.Param("id") Long id,
                        @org.springframework.data.repository.query.Param("now") LocalDateTime now);

    /**
     * Trang bị Facebook chặn khỏi 1 Nhóm: giữ lại (chờ duyệt) mọi bài PENDING khác của CÙNG Trang vào CÙNG
     * Nhóm đó, để không đốt từng bài một. Người dùng duyệt lại Trang vào Nhóm rồi bấm Duyệt để đăng tiếp.
     */
    @Modifying
    @Transactional
    @Query("UPDATE PostQueue p SET p.status = 'PENDING_APPROVAL', p.errorMessage = :msg "
            + "WHERE p.status = 'PENDING' AND p.id <> :excludeId AND p.targetGroupNames = :groups "
            + "AND p.targetFanpageId LIKE CONCAT(:pagePrefix, '%')")
    int holdPendingForPageGroup(@org.springframework.data.repository.query.Param("excludeId") Long excludeId,
                                @org.springframework.data.repository.query.Param("groups") String groups,
                                @org.springframework.data.repository.query.Param("pagePrefix") String pagePrefix,
                                @org.springframework.data.repository.query.Param("msg") String msg);

    /**
     * Kết quả gần nhất (PUBLISHED/FAILED) của 1 kết nối (Via) khi đăng vào đúng 1 Nhóm GROUP_ONLY.
     * '%:' + connId khớp đúng id ở cuối target ("pageId:TYPE:228"), không khớp nhầm ":1228".
     */
    @Query(value = "SELECT status, error_message FROM post_queue WHERE target_fanpage_id LIKE CONCAT('%:', :connId) "
            + "AND target_group_names = :groups AND status IN ('PUBLISHED','FAILED') ORDER BY updated_at DESC LIMIT 1",
            nativeQuery = true)
    List<Object[]> latestGroupOutcomeForConnection(@org.springframework.data.repository.query.Param("connId") String connId,
                                                   @org.springframework.data.repository.query.Param("groups") String groups);

    /** Chuyển các bài chờ của 1 Via vào 1 Nhóm sang Via khác của cùng Trang (Via cũ không dùng được Trang trong Nhóm). */
    @Modifying
    @Transactional
    @Query("UPDATE PostQueue p SET p.targetFanpageId = :newTarget, p.status = 'PENDING', p.errorMessage = NULL "
            + "WHERE p.targetFanpageId = :oldTarget AND p.targetGroupNames = :groups AND p.id <> :excludeId "
            + "AND (p.status = 'PENDING' OR (p.status = 'PENDING_APPROVAL' AND p.errorMessage LIKE 'Tạm giữ%'))")
    int moveGroupPostsToVia(@org.springframework.data.repository.query.Param("excludeId") Long excludeId,
                            @org.springframework.data.repository.query.Param("oldTarget") String oldTarget,
                            @org.springframework.data.repository.query.Param("groups") String groups,
                            @org.springframework.data.repository.query.Param("newTarget") String newTarget);

    /** Bài đã được người dùng xem trước (tạo từ bot Telegram) → không hỏi duyệt lại. */
    @Modifying
    @Transactional
    @Query("UPDATE PostQueue p SET p.approvedAt = :now WHERE p.id IN :ids AND p.approvedAt IS NULL")
    int markApproved(@org.springframework.data.repository.query.Param("ids") java.util.Collection<Long> ids,
                     @org.springframework.data.repository.query.Param("now") LocalDateTime now);

    /** Bài đã đăng (hoặc đang đăng) vào đúng nhóm này từ mốc since: [id, content, mediaUrls, publishedAt] — để nhận ra bài trùng nội dung khác link. */
    @Query("SELECT p.id, p.content, p.mediaUrls, p.publishedAt FROM PostQueue p WHERE p.targetGroupNames = :groups AND p.id <> :excludeId "
            + "AND ((p.status = 'PUBLISHED' AND p.publishedAt >= :since) OR p.status = 'PROCESSING') ORDER BY p.id DESC")
    List<Object[]> findRecentContentInGroup(@org.springframework.data.repository.query.Param("groups") String groups,
                                            @org.springframework.data.repository.query.Param("excludeId") Long excludeId,
                                            @org.springframework.data.repository.query.Param("since") LocalDateTime since);

    List<PostQueue> findByStatusOrderByScheduledAtAscIdAsc(String status, Pageable pageable);

    long countByStatus(String status);

    /** Lấy bài trong khoảng thời gian [from, to) để hiển thị trên Lịch đăng bài. */
    List<PostQueue> findByScheduledAtBetween(LocalDateTime from, LocalDateTime to);

    @Query("SELECT p FROM PostQueue p LEFT JOIN FETCH p.campaign c LEFT JOIN FETCH c.user u WHERE p.id = :id")
    java.util.Optional<PostQueue> findByIdWithCampaignAndUser(Long id);

    /**
     * Đánh dấu nguyên tử (atomic) 1 bài PENDING sang PROCESSING trước khi thực sự đăng, để tránh
     * việc CampaignScheduler (chạy mỗi 60s) và request đăng-ngay cùng đăng trùng 1 bài (do lúc đăng
     * qua Graph API + chờ xác nhận mã hóa video có thể mất hơn 60 giây). Trả về 1 nếu "chiếm" được
     * quyền đăng bài này, 0 nếu bài đã được thread khác xử lý/đăng trước rồi.
     */
    @Modifying
    @Transactional
    @Query("UPDATE PostQueue p SET p.status = 'PROCESSING' WHERE p.id = :id AND (p.status = 'PENDING' OR p.status = 'FAILED' OR p.status = 'CANCELLED')")
    int markProcessingIfPending(Long id);

    /**
     * Cơ chế chiếm quyền Lease có Fencing Token và thời gian hết hạn (TOOLZUTTER 3.3).
     * Đảm bảo tính nguyên tử tuyệt đối, ngăn chặn 2 Worker hoặc 2 luồng cùng nhận 1 job.
     */
    @Modifying
    @Transactional
    @Query("UPDATE PostQueue p SET p.status = 'PROCESSING', p.lockedBy = :lockedBy, p.lockToken = :lockToken, " +
            "p.lockedAt = :now, p.leaseExpiresAt = :leaseExpiresAt, " +
            "p.attemptCount = COALESCE(p.attemptCount, 0) + 1, p.lastAttemptId = :lockToken " +
            "WHERE p.id = :id AND (p.status = 'PENDING' OR p.status = 'FAILED' OR (p.status = 'PROCESSING' AND p.leaseExpiresAt < :now))")
    int acquireLease(Long id, String lockedBy, String lockToken, LocalDateTime now, LocalDateTime leaseExpiresAt);

    @Modifying
    @Transactional
    @Query("UPDATE PostQueue p SET p.lockedBy = null, p.leaseExpiresAt = null WHERE p.id = :id AND p.lockToken = :lockToken")
    int releaseLease(Long id, String lockToken);

    List<PostQueue> findByStatusAndUpdatedAtBefore(String status, LocalDateTime time);

    List<PostQueue> findByStatusAndTargetFanpageIdEndingWith(String status, String suffix);

    // Khôi phục bộ đếm trần bài/giờ và mốc nghỉ theo nick sau khi restart (NickThrottleService chỉ giữ trong RAM).
    List<PostQueue> findByPublishedAtAfter(LocalDateTime since);

    List<PostQueue> findByStatusAndErrorMessageStartingWithAndScheduledAtAfter(String status, String errorPrefix, LocalDateTime time);

    List<PostQueue> findTop50ByStatusOrderByIdDesc(String status);

    List<PostQueue> findByStatusOrderByIdAsc(String status);

    /** Bài PUBLISHED mới nhất của 1 user (kèm bài đăng nhanh không gán campaign), giới hạn bằng Pageable. */
    @Query("SELECT p FROM PostQueue p LEFT JOIN FETCH p.campaign c LEFT JOIN FETCH c.user u WHERE p.status = 'PUBLISHED' AND (c IS NULL OR u IS NULL OR u.id = :userId) ORDER BY p.id DESC")
    List<PostQueue> findRecentPublishedForUser(Long userId, Pageable pageable);

    /** Đổi Via đăng cho bài còn PENDING — transaction riêng để chạy được từ scheduler đang ở transaction readOnly. */
    @Modifying
    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.REQUIRES_NEW)
    @Query("UPDATE PostQueue p SET p.targetFanpageId = :target WHERE p.id = :id AND p.status = 'PENDING'")
    int reassignPendingTarget(Long id, String target);

    /** Cập nhật nhịp sống khi một bài PROCESSING đang lần lượt đăng qua nhiều Group. */
    @Modifying
    @Transactional
    @Query("UPDATE PostQueue p SET p.updatedAt = :heartbeatAt WHERE p.id = :id AND p.status = 'PROCESSING'")
    int touchProcessing(Long id, LocalDateTime heartbeatAt);

    /**
     * Đánh dấu nguyên tử 1 bài FAILED quay lại PENDING để thử đăng lại (auto-retry), tăng retryCount
     * lên 1. Chỉ áp dụng nếu chưa vượt quá số lần thử tối đa. Trả về 1 nếu "chiếm" được quyền retry.
     */
    @Modifying
    @Transactional
    @Query("UPDATE PostQueue p SET p.status = 'PENDING', p.retryCount = p.retryCount + 1 WHERE p.id = :id AND p.status = 'FAILED' AND p.retryCount < :maxRetries")
    int markRetryIfEligible(Long id, int maxRetries);

    /**
     * Đếm số bài đã đăng thành công hôm nay cho 1 Fanpage (dùng để giới hạn số bài/ngày, tránh spam).
     * So khớp chính xác hoặc prefix CÓ dấu ':' theo sau (dạng platformAccountId:accountType:connectionId)
     * — tránh gộp nhầm nếu 1 platformAccountId là tiền tố số của 1 platformAccountId khác.
     */
    @Query("SELECT COUNT(p) FROM PostQueue p WHERE (p.targetFanpageId = :pageIdPrefix OR p.targetFanpageId LIKE CONCAT(:pageIdPrefix, ':%')) AND p.status = 'PUBLISHED' AND p.publishedAt >= :startOfDay")
    long countPublishedTodayForFanpage(String pageIdPrefix, LocalDateTime startOfDay);

    /** Đếm tổng số bài đã đăng thành công hôm nay của 1 user (xuyên suốt mọi campaign/Fanpage) — dùng cho KPI trên Dashboard. */
    @Query("SELECT COUNT(p) FROM PostQueue p WHERE p.campaign.user.id = :userId AND p.status = 'PUBLISHED' AND p.publishedAt >= :startOfDay")
    long countPublishedTodayByUserId(Long userId, LocalDateTime startOfDay);

    /** Lấy danh sách lịch sử & hàng đợi Story của người dùng */
    @Query("SELECT p FROM PostQueue p LEFT JOIN FETCH p.campaign c WHERE p.postType = 'STORY' AND c.user.id = :userId ORDER BY p.id DESC")
    List<PostQueue> findStoriesByUserId(Long userId);

    /**
     * Lấy các bài đã đăng thành công của 1 user trong khoảng thời gian, dùng để tính KPI Fanpage theo
     * ngày trên Lịch đăng bài (KHÁC với countPublishedTodayForFanpage — đó là để giới hạn maxPostsPerDay,
     * không đụng vào để tránh ảnh hưởng logic cũ).
     */
    @Query("SELECT p FROM PostQueue p LEFT JOIN FETCH p.campaign c LEFT JOIN FETCH c.user u " +
           "WHERE u.id = :userId AND p.status = 'PUBLISHED' AND (p.postType IS NULL OR p.postType != 'STORY') AND p.publishedAt >= :from AND p.publishedAt < :to")
    List<PostQueue> findPublishedByUserIdAndPublishedAtBetween(Long userId, LocalDateTime from, LocalDateTime to);

    /** Lấy các bài đang PENDING / PROCESSING của user trong khoảng thời gian để tính số bài đã lên lịch hôm nay. */
    @Query("SELECT p FROM PostQueue p LEFT JOIN FETCH p.campaign c LEFT JOIN FETCH c.user u " +
           "WHERE u.id = :userId AND (p.status = 'PENDING' OR p.status = 'PROCESSING') AND (p.postType IS NULL OR p.postType != 'STORY') " +
           "AND p.scheduledAt >= :from AND p.scheduledAt < :to")
    List<PostQueue> findActivePendingByUserIdAndScheduledAtBetween(Long userId, LocalDateTime from, LocalDateTime to);

    /** Kiểm tra xem bài có original_url đã được đăng thành công hoặc ĐANG ĐĂNG (PROCESSING) lên nhóm targetGroupNames trước đó chưa (tránh spam/đăng lặp). */
    @Query("SELECT COUNT(p) > 0 FROM PostQueue p WHERE p.originalUrl = :url AND p.targetGroupNames = :groupNames AND (p.status = 'PUBLISHED' OR p.status = 'PROCESSING') AND p.id <> :excludeId")
    boolean existsActiveOrPublishedDuplicate(@org.springframework.data.repository.query.Param("url") String url,
                                             @org.springframework.data.repository.query.Param("groupNames") String groupNames,
                                             @org.springframework.data.repository.query.Param("excludeId") Long excludeId);

    /** Thống kê số lượng bài theo từng trạng thái (PENDING, PROCESSING, PUBLISHED, FAILED) của 1 user */
    @Query("SELECT p.status, COUNT(p) FROM PostQueue p WHERE p.campaign.user.id = :userId GROUP BY p.status")
    List<Object[]> countByStatusForUser(@org.springframework.data.repository.query.Param("userId") Long userId);

    /** Lấy hàng đợi active (PENDING, PROCESSING, FAILED) + các bài PUBLISHED từ thời điểm 'since' trở lại đây của 1 campaign */
    @Query("SELECT p FROM PostQueue p LEFT JOIN FETCH p.campaign c WHERE c.id = :campaignId AND (p.status != 'PUBLISHED' OR p.publishedAt >= :since) ORDER BY p.id DESC")
    List<PostQueue> findActiveAndRecentByCampaignId(@org.springframework.data.repository.query.Param("campaignId") Long campaignId, @org.springframework.data.repository.query.Param("since") LocalDateTime since);

    /** Như findActiveAndRecentByCampaignId nhưng gộp mọi campaign của 1 user trong 1 query (bỏ qua 1 postType nếu có). */
    @Query("SELECT p FROM PostQueue p LEFT JOIN FETCH p.campaign c WHERE c.user.id = :userId AND (p.status != 'PUBLISHED' OR p.publishedAt >= :since) AND (:excludeType IS NULL OR p.postType IS NULL OR p.postType <> :excludeType) ORDER BY p.id DESC")
    List<PostQueue> findActiveAndRecentByUserId(@org.springframework.data.repository.query.Param("userId") Long userId, @org.springframework.data.repository.query.Param("since") LocalDateTime since, @org.springframework.data.repository.query.Param("excludeType") String excludeType);

    /** Phân trang hàng đợi cho Publishing Control Center — hỗ trợ hàng ngàn bài không bị nghẽn bộ nhớ. */
    @Query(value = "SELECT p FROM PostQueue p LEFT JOIN FETCH p.campaign c WHERE c.user.id = :userId " +
            "AND (:status IS NULL OR p.status = :status) " +
            "AND (:search IS NULL OR LOWER(p.title) LIKE LOWER(CONCAT('%', :search, '%')) OR LOWER(p.content) LIKE LOWER(CONCAT('%', :search, '%')) OR LOWER(p.targetFanpageId) LIKE LOWER(CONCAT('%', :search, '%'))) " +
            "ORDER BY p.id DESC",
            countQuery = "SELECT COUNT(p) FROM PostQueue p WHERE p.campaign.user.id = :userId " +
            "AND (:status IS NULL OR p.status = :status) " +
            "AND (:search IS NULL OR LOWER(p.title) LIKE LOWER(CONCAT('%', :search, '%')) OR LOWER(p.content) LIKE LOWER(CONCAT('%', :search, '%')) OR LOWER(p.targetFanpageId) LIKE LOWER(CONCAT('%', :search, '%')))")
    Page<PostQueue> findQueuePaginatedForUser(
            @org.springframework.data.repository.query.Param("userId") Long userId,
            @org.springframework.data.repository.query.Param("status") String status,
            @org.springframework.data.repository.query.Param("search") String search,
            Pageable pageable);

    /** Chỉ lấy các cặp (targetFanpageId, targetGroupNames) duy nhất đã đăng thành công — tránh tải toàn bộ cột content/media của hàng nghìn bài cũ. */
    @Query("SELECT DISTINCT p.targetFanpageId, p.targetGroupNames FROM PostQueue p " +
            "WHERE p.status = 'PUBLISHED' AND p.targetFanpageId IS NOT NULL " +
            "AND p.targetGroupNames IS NOT NULL AND p.targetGroupNames NOT LIKE 'GROUP_ONLY_ANON:%'")
    List<Object[]> findDistinctPublishedGroupPosters();

    @Modifying
    @Transactional
    @Query("UPDATE PostQueue p SET p.scheduledAt = :at WHERE p.id = :id AND p.status = 'PENDING'")
    int reschedulePending(@org.springframework.data.repository.query.Param("id") Long id,
                          @org.springframework.data.repository.query.Param("at") LocalDateTime at);

    /** Nhịp đăng: [target_fanpage_id, ngày, số bài đã đăng, giờ đăng cuối] — trang Theo dõi Page. */
    @Query("SELECT p.targetFanpageId, CAST(p.publishedAt AS date), COUNT(p), MAX(p.publishedAt) FROM PostQueue p WHERE p.campaign.user.id = :userId AND p.status IN ('PUBLISHED', 'WARNING') AND p.publishedAt >= :since GROUP BY p.targetFanpageId, CAST(p.publishedAt AS date)")
    List<Object[]> countPublishedByTargetAndDay(@org.springframework.data.repository.query.Param("userId") Long userId, @org.springframework.data.repository.query.Param("since") LocalDateTime since);

    @Query("SELECT p FROM PostQueue p WHERE p.campaign.user.id = :userId AND p.status IN ('PUBLISHED', 'WARNING') AND p.publishedAt IS NOT NULL AND p.targetFanpageId IN :targets ORDER BY p.publishedAt DESC")
    List<PostQueue> findRecentPublishedByTargets(@org.springframework.data.repository.query.Param("userId") Long userId, @org.springframework.data.repository.query.Param("targets") java.util.Collection<String> targets, org.springframework.data.domain.Pageable pageable);

    /** Lịch tháng: bài đã đăng trong [from, to) — chỉ các cột cần vẽ, thứ tự cột khớp PostCalendar.Row. */
    @Query("SELECT p.id, p.status, p.targetFanpageId, p.scheduledAt, p.publishedAt, p.title, SUBSTRING(p.content, 1, 160), p.targetGroupNames, p.publishedPostUrl, SUBSTRING(p.errorMessage, 1, 300), p.postType, p.fbPostId FROM PostQueue p WHERE p.campaign.user.id = :userId AND p.status IN ('PUBLISHED', 'WARNING') AND p.publishedAt >= :from AND p.publishedAt < :to")
    List<Object[]> findPublishedForCalendar(@org.springframework.data.repository.query.Param("userId") Long userId, @org.springframework.data.repository.query.Param("from") LocalDateTime from, @org.springframework.data.repository.query.Param("to") LocalDateTime to);

    /** Lịch tháng: bài chưa đăng xong hẹn trước :to. Không chặn đầu dưới vì bài chờ quá giờ được tính vào hôm nay. */
    @Query("SELECT p.id, p.status, p.targetFanpageId, p.scheduledAt, p.publishedAt, p.title, SUBSTRING(p.content, 1, 160), p.targetGroupNames, p.publishedPostUrl, SUBSTRING(p.errorMessage, 1, 300), p.postType, p.fbPostId FROM PostQueue p WHERE p.campaign.user.id = :userId AND p.status IN ('PENDING', 'PROCESSING', 'PENDING_APPROVAL', 'META_SCHEDULING', 'META_SCHEDULED', 'NEEDS_REVIEW', 'FAILED') AND p.scheduledAt < :to")
    List<Object[]> findOpenForCalendar(@org.springframework.data.repository.query.Param("userId") Long userId, @org.springframework.data.repository.query.Param("to") LocalDateTime to);
}
