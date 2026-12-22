package com.autopost.saas.entity;

import jakarta.persistence.*;
import lombok.*;

import java.time.LocalDateTime;

/** 1 xu hướng (từ khoá Google Trends hoặc bài "xem nhiều" của báo) — giữ lần đầu thấy để biết cái nào mới nổi. */
@Entity
@Table(name = "trend_items",
        uniqueConstraints = @UniqueConstraint(name = "uk_trend_item", columnNames = {"source", "item_key"}),
        indexes = @Index(name = "idx_trend_last_seen", columnList = "last_seen_at"))
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class TrendItem {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    /** GOOGLE | VNEXPRESS | TUOITRE */
    @Column(nullable = false, length = 20)
    private String source;

    @Column(name = "item_key", nullable = false, length = 300)
    private String itemKey;

    @Column(nullable = false, length = 500)
    private String title;

    @Column(length = 1000)
    private String url;

    /** Mã chủ đề Google, cách nhau dấu phẩy (VD "17,4") */
    @Column(length = 100)
    private String categories;

    /** Lượng tìm (Google) */
    private Long volume;

    /** % tăng (Google) */
    private Integer growthPct;

    /** Thứ hạng trong danh sách "xem nhiều" của báo (1 = đầu) */
    private Integer rankNo;

    private LocalDateTime startedAt;

    /** null = còn đang hot */
    private LocalDateTime endedAt;

    @Column(columnDefinition = "TEXT")
    private String related;

    @Column(name = "first_seen_at", nullable = false)
    private LocalDateTime firstSeenAt;

    @Column(name = "last_seen_at", nullable = false)
    private LocalDateTime lastSeenAt;

    @Builder.Default
    @Column(nullable = false)
    private Boolean alerted = false;
}
