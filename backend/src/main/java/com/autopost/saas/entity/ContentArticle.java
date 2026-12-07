package com.autopost.saas.entity;

import jakarta.persistence.*;
import lombok.*;
import org.hibernate.annotations.CreationTimestamp;

import java.time.LocalDateTime;

/** Bài báo do bộ quét "Kho Tin Tự Động" gom về cho 1 chủ đề, chờ duyệt. */
@Entity
@Table(name = "content_articles",
        uniqueConstraints = @UniqueConstraint(name = "uk_content_article_topic_url", columnNames = {"topic_id", "url_hash"}),
        indexes = {
                @Index(name = "idx_content_article_status", columnList = "status"),
                @Index(name = "idx_content_article_topic", columnList = "topic_id")
        })
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class ContentArticle {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "topic_id", nullable = false)
    private Long topicId;

    @Column(name = "topic_name", length = 150)
    private String topicName;

    @Column(nullable = false, length = 1500)
    private String url;

    /** SHA-1 của url để làm khóa chống trùng (url có thể dài hơn giới hạn index). */
    @Column(name = "url_hash", nullable = false, length = 40)
    private String urlHash;

    @Column(length = 500)
    private String title;

    @Column(columnDefinition = "TEXT")
    private String sapo;

    @Column(name = "cover_image", length = 1500)
    private String coverImage;

    /** Tên báo / tên miền nguồn. */
    @Column(length = 200)
    private String publisher;

    /** GOOGLE_NEWS | RSS | CATEGORY */
    @Column(name = "source_kind", length = 20)
    private String sourceKind;

    @Column(name = "published_at")
    private LocalDateTime publishedAt;

    /** Số nguồn khác cùng đưa tin (đo độ "nóng" của sự kiện). */
    @Column(name = "coverage")
    private Integer coverage;

    @Column(name = "hot_score")
    private Integer hotScore;

    @Builder.Default
    @Column(nullable = false, length = 20)
    private String status = "NEW"; // NEW | QUEUED | DISMISSED

    @CreationTimestamp
    @Column(name = "found_at", updatable = false)
    private LocalDateTime foundAt;
}
