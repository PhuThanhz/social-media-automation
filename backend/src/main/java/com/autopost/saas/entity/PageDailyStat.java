package com.autopost.saas.entity;

import jakarta.persistence.*;
import lombok.*;

import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * Số liệu Facebook của 1 page trong 1 ngày (lấy qua Graph API bằng token page). Lưu lại để trang
 * "Theo dõi Page" mở nhanh và vẽ được tăng trưởng lâu dài (Facebook chỉ cho đọc tối đa ~93 ngày mỗi lần).
 */
@Entity
@Table(name = "page_daily_stats",
        uniqueConstraints = @UniqueConstraint(name = "uk_page_daily_stat", columnNames = {"graph_page_id", "stat_date"}),
        indexes = @Index(name = "idx_page_daily_stat_date", columnList = "stat_date"))
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class PageDailyStat {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "user_id")
    private Long userId;

    @Column(name = "graph_page_id", nullable = false, length = 64)
    private String graphPageId;

    @Column(name = "stat_date", nullable = false)
    private LocalDate statDate;

    /** Số người theo dõi chụp lúc thu thập (chỉ có ở ngày đã chạy thu thập). */
    private Integer followers;

    /** page_media_view — lượt xem nội dung của page trong ngày. */
    private Long views;

    /** page_total_media_view_unique — số người xem (không trùng) trong ngày. */
    private Long viewers;

    /** page_post_engagements — tương tác với bài của page. */
    private Long engagements;

    /** page_daily_follows_unique / page_daily_unfollows_unique. */
    @Column(name = "new_follows")
    private Integer newFollows;

    private Integer unfollows;

    /** page_views_total — lượt vào trang page. */
    @Column(name = "page_views")
    private Integer pageViews;

    /** Tiền ước tính trong ngày × 1.000.000, đúng con số Facebook trả; currency null = Facebook không ghi loại tiền. */
    @Column(name = "earnings_micros")
    private Long earningsMicros;

    @Column(name = "earnings_currency", length = 8)
    private String earningsCurrency;

    @Column(name = "updated_at")
    private LocalDateTime updatedAt;
}
