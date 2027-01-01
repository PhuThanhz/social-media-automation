package com.autopost.saas.repository;

import com.autopost.saas.entity.ViralInboxItem;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;
import java.util.Set;

@Repository
public interface ViralInboxItemRepository extends JpaRepository<ViralInboxItem, Long> {
    List<ViralInboxItem> findByStatusOrderByFoundAtDesc(String status);

    long countByStatus(String status);

    List<ViralInboxItem> findByStatusAndFoundAtAfterOrderByFoundAtDesc(String status, java.time.LocalDateTime after);

    /** Tin hot: mọi bài (kể cả đã đưa Studio/bỏ qua) tìm thấy gần đây — vẫn là bằng chứng sự kiện đang nóng. */
    List<ViralInboxItem> findByFoundAtAfter(java.time.LocalDateTime after);

    java.util.Optional<ViralInboxItem> findByPostUrl(String postUrl);

    /** Thanh "Kiểm tra link". */
    @org.springframework.data.jpa.repository.Query("SELECT v FROM ViralInboxItem v WHERE LOWER(v.postUrl) LIKE CONCAT('%', :needle, '%') ORDER BY v.id DESC")
    List<ViralInboxItem> searchByPostUrlNeedle(@org.springframework.data.repository.query.Param("needle") String needle, org.springframework.data.domain.Pageable pageable);

    @Query("select i.postUrl from ViralInboxItem i where i.postUrl in :urls")
    Set<String> findExistingUrls(Collection<String> urls);

    /** Ghi riêng payload (không đụng status) — dùng cho bước làm giàu bài chạy nền sau khi lưu. */
    @Modifying
    @Transactional
    @Query("update ViralInboxItem i set i.payload = :payload, i.updatedAt = :now where i.id = :id")
    int updatePayloadAt(@org.springframework.data.repository.query.Param("id") Long id, @org.springframework.data.repository.query.Param("payload") String payload,
                        @org.springframework.data.repository.query.Param("now") LocalDateTime now);

    default int updatePayload(Long id, String payload) {
        return updatePayloadAt(id, payload, LocalDateTime.now());
    }

    /** Bài thêm / đổi từ một mốc (mọi trạng thái) → Hộp bài đang mở chỉ tải phần này. */
    @Query("select i.id, i.status, i.sourceId, i.sourceName, i.foundAt, i.updatedAt from ViralInboxItem i where i.updatedAt > :since order by i.foundAt desc")
    List<Object[]> findLiteHeadsChangedSince(@org.springframework.data.repository.query.Param("since") LocalDateTime since, org.springframework.data.domain.Pageable pageable);

    /** Hộp bài lite: lấy cột nhẹ + lần đổi gần nhất để biết bài nào cache còn đúng, khỏi đọc cả payload. */
    @Query("select i.id, i.status, i.sourceId, i.sourceName, i.foundAt, i.updatedAt from ViralInboxItem i where i.status = :status and i.foundAt > :after order by i.foundAt desc")
    List<Object[]> findLiteHeads(@org.springframework.data.repository.query.Param("status") String status, @org.springframework.data.repository.query.Param("after") LocalDateTime after);

    @Query("select i.id, i.status, i.sourceId, i.sourceName, i.foundAt, i.updatedAt from ViralInboxItem i where i.status = :status order by i.foundAt desc")
    List<Object[]> findLiteHeadsAll(@org.springframework.data.repository.query.Param("status") String status);

    /** Bài chưa duyệt đã quá cũ → EXPIRED (ẩn khỏi Hộp bài, chưa xoá). */
    @Modifying
    @Transactional
    @Query("update ViralInboxItem i set i.status = 'EXPIRED', i.updatedAt = :now where i.status = 'NEW' and i.foundAt < :before and i.sourceId in :sourceIds")
    int expireOlderThan(@org.springframework.data.repository.query.Param("sourceIds") Collection<Long> sourceIds,
                        @org.springframework.data.repository.query.Param("before") LocalDateTime before,
                        @org.springframework.data.repository.query.Param("now") LocalDateTime now);

    /** Bỏ 1 bài chưa duyệt (giữ lại dòng để lượt sau không lấy lại). */
    @Modifying
    @Transactional
    @Query("update ViralInboxItem i set i.status = 'DISMISSED', i.updatedAt = :now where i.status = 'NEW' and i.id = :id")
    int dismissNew(@org.springframework.data.repository.query.Param("id") Long id, @org.springframework.data.repository.query.Param("now") LocalDateTime now);

    /** Dọn bài cũ — trừ link trong kho Telegram chưa dùng (để dành dùng sau, không hết hạn). */
    @Modifying
    @Transactional
    @Query("delete from ViralInboxItem i where i.foundAt < :before"
            + " and (i.sourceId is null or i.sourceId not in :keepLonger or i.foundAt < :longBefore) and (i.status <> 'NEW' or i.sourceId is null"
            + " or i.sourceId not in (select s.id from ViralSource s where s.type = 'TELEGRAM'))")
    int deleteOlderThanExcept(@org.springframework.data.repository.query.Param("before") LocalDateTime before,
                              @org.springframework.data.repository.query.Param("keepLonger") Collection<Long> keepLonger,
                              @org.springframework.data.repository.query.Param("longBefore") LocalDateTime longBefore);

    List<ViralInboxItem> findByStatusAndPostUrlIn(String status, Collection<String> urls);

    /** Bài gần đây của 1 nguồn (mọi trạng thái) → bộ cào liên tục biết bài nào đã lấy rồi. */
    List<ViralInboxItem> findBySourceIdOrderByFoundAtDesc(Long sourceId, org.springframework.data.domain.Pageable pageable);

    /** Kho link Telegram: mọi bài của các nguồn ảo TELEGRAM. */
    List<ViralInboxItem> findBySourceIdIn(Collection<Long> sourceIds);

    @Query("select i.id, i.status, i.sourceId, i.sourceName, i.foundAt, i.updatedAt from ViralInboxItem i where i.status = :status and i.sourceId in :sourceIds order by i.foundAt desc")
    List<Object[]> findLiteHeadsBySourceIds(@org.springframework.data.repository.query.Param("status") String status, @org.springframework.data.repository.query.Param("sourceIds") Collection<Long> sourceIds);
}
