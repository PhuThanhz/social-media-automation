package com.autopost.saas.entity;

import jakarta.persistence.*;
import lombok.*;
import org.hibernate.annotations.CreationTimestamp;

import java.time.LocalDateTime;

/** Nguồn Fanpage / Group trong "Kho Nguồn Mục Tiêu" của trang Săn bài Viral — được quét định kỳ ở backend. */
@Entity
@Table(name = "viral_sources")
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class ViralSource {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, length = 255)
    private String name;

    @Column(nullable = false, unique = true, length = 500)
    private String url;

    @Column(length = 20)
    private String type; // PAGE | GROUP | REDDIT

    @Column(length = 500)
    private String description;

    @Column(length = 50)
    private String category;

    /** Tuyến content chứa nguồn này (content_lanes.id); null = chưa xếp tuyến. */
    @Column(name = "lane_id")
    private Long laneId;

    @Builder.Default
    @Column(name = "auto_scan", nullable = false)
    private Boolean autoScan = true;

    /** Nguồn cào liên tục (quét theo phút): null = không có trong danh sách, true = đang cào, false = tạm tắt. */
    @Column(name = "continuous")
    private Boolean continuous;

    @Column(name = "last_scanned_at")
    private LocalDateTime lastScannedAt;

    @Column(name = "last_scan_status", length = 20)
    private String lastScanStatus; // OK | ERROR

    @Column(name = "last_scan_error", length = 1000)
    private String lastScanError;

    @Column(name = "last_new_count")
    private Integer lastNewCount;

    /** Số bài đọc được ở lượt quét gần nhất (gồm cả bài đã lấy từ trước). */
    @Column(name = "last_read_count")
    private Integer lastReadCount;

    /** Lưu ý của lượt quét gần nhất dù vẫn thành công (VD chưa nối được với lượt trước → có thể sót bài). */
    @Column(name = "last_scan_note", length = 300)
    private String lastScanNote;

    /** Ảnh đại diện kênh (VD avatar kênh YouTube); trống thì giao diện dùng favicon theo tên miền. */
    /** Độ tin cậy 1-5 do người dùng chấm (null = app tự đoán theo loại nguồn). Nguồn tin cậy cao → bài xếp trên. */
    @Column(name = "trust")
    private Integer trust;

    @Column(name = "logo_url", length = 700)
    private String logoUrl;

    @CreationTimestamp
    @Column(name = "created_at", updatable = false)
    private LocalDateTime createdAt;
}
