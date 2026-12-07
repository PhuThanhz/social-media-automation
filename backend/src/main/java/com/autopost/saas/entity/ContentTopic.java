package com.autopost.saas.entity;

import jakarta.persistence.*;
import lombok.*;
import org.hibernate.annotations.CreationTimestamp;

import java.time.LocalDateTime;

/**
 * Chủ đề của "Kho Tin Tự Động": 1 kênh nội dung (VD "Sức khỏe", "Đà Nẵng") gồm danh sách từ khóa
 * (tra qua Google News RSS) + danh sách link RSS / chuyên mục báo. Bộ quét định kỳ gom bài mới về
 * content_articles, chấm điểm độ hot, chờ người dùng duyệt rồi đẩy sang trang Đăng bài.
 */
@Entity
@Table(name = "content_topics")
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class ContentTopic {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, length = 150)
    private String name;

    /** Nhóm chủ đề để lọc trên giao diện (VD "Sức khỏe", "Tỉnh thành"). */
    @Column(name = "group_name", length = 80)
    private String groupName;

    /** Mỗi dòng 1 cụm từ khóa tra Google News (hỗ trợ cú pháp "..." và OR). */
    @Column(columnDefinition = "TEXT")
    private String keywords;

    /** Mỗi dòng 1 link RSS hoặc link chuyên mục báo. */
    @Column(name = "feed_urls", columnDefinition = "TEXT")
    private String feedUrls;

    /** Id các kết nối Page (social_accounts.id) sẽ đăng bài của chủ đề này, cách nhau dấu phẩy. */
    @Column(name = "target_page_ids", length = 2000)
    private String targetPageIds;

    @Builder.Default
    @Column(name = "auto_scan", nullable = false)
    private Boolean autoScan = true;

    @Column(name = "last_scanned_at")
    private LocalDateTime lastScannedAt;

    @Column(name = "last_scan_status", length = 20)
    private String lastScanStatus; // OK | PARTIAL | ERROR

    @Column(name = "last_scan_error", length = 1000)
    private String lastScanError;

    @Column(name = "last_new_count")
    private Integer lastNewCount;

    @CreationTimestamp
    @Column(name = "created_at", updatable = false)
    private LocalDateTime createdAt;
}
