package com.autopost.saas.entity;

import jakarta.persistence.*;
import lombok.*;
import org.hibernate.annotations.CreationTimestamp;

import java.time.LocalDateTime;

/**
 * Tuyến content của trang Săn bài Viral (VD: Tin kinh tế, Phim, Thú cưng): gom các nguồn cùng chủ đề,
 * kèm từ khoá săn bài, Fanpage đăng mặc định, kênh/mẫu ảnh Studio và lịch quét riêng.
 */
@Entity
@Table(name = "content_lanes")
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class ContentLane {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, length = 120)
    private String name;

    /** Từ khoá săn bài, mỗi dòng 1 từ khoá. */
    @Column(columnDefinition = "TEXT")
    private String keywords;

    /** Fanpage đăng mặc định, dạng "platformAccountId:accountType:connectionId" như hàng đợi dùng. */
    @Column(name = "target_fanpage_id", length = 200)
    private String targetFanpageId;

    @Column(name = "target_fanpage_name", length = 255)
    private String targetFanpageName;

    /** Kênh (khung + logo + màu) trong Studio Ảnh Tin. */
    @Column(name = "studio_channel_id", length = 100)
    private String studioChannelId;

    @Column(name = "studio_channel_name", length = 255)
    private String studioChannelName;

    /** Lịch quét riêng (giờ). null = theo lịch quét chung của Kho nguồn. */
    @Column(name = "scan_interval_hours")
    private Integer scanIntervalHours;

    /** Tắt = bộ quét tự động bỏ qua toàn bộ nguồn của tuyến này. */
    @Builder.Default
    @Column(name = "auto_scan", nullable = false)
    private Boolean autoScan = true;

    /** Loại bài của tuyến khi duyệt và khi tìm theo từ khoá Threads: null = mọi bài, MEDIA = có ảnh/video, VIDEO = chỉ video. */
    @Column(name = "review_media", length = 10)
    private String reviewMedia;

    /** Từ khoá Threads, hashtag và kênh TikTok: bỏ bài ít lượt thích hơn mức này (null = mặc định). */
    @Column(name = "keyword_min_likes")
    private Integer keywordMinLikes;

    /** Tuyến chỉ nhận bài có caption tiếng này (VI / EN), null = mọi tiếng. */
    @Column(name = "caption_lang", length = 5)
    private String captionLang;

    /** Chỉ lấy clip thô: bỏ clip ghép khung (xem ảnh bìa) và clip gắn hashtag AI. */
    @Column(name = "raw_only")
    private Boolean rawOnly;

    /** Số bài tối đa của tuyến trong một lượt duyệt (null = mặc định). */
    @Column(name = "review_limit")
    private Integer reviewLimit;

    @Column(name = "last_scan_at")
    private LocalDateTime lastScanAt;

    @Builder.Default
    @Column(name = "sort_order", nullable = false)
    private Integer sortOrder = 0;

    @CreationTimestamp
    @Column(name = "created_at", updatable = false)
    private LocalDateTime createdAt;
}
