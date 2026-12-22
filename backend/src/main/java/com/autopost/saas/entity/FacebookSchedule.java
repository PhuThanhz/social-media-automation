package com.autopost.saas.entity;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

/** Receipts only. These rows never enter CampaignScheduler or its retry loop. */
@Entity
@Getter @Setter
@Table(name = "facebook_schedule", uniqueConstraints = @UniqueConstraint(columnNames = "fingerprint"))
public class FacebookSchedule {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;
    private Long ownerId;
    private Long accountId;
    private String pageId;
    private String pageName;
    private long publishAt;
    private String preview;
    private String remoteId;
    private String state;
    @Column(name = "fingerprint", length = 64)
    private String fingerprint;
    /** VIDEO khi lịch là bài video (ID trên Meta là video ID); null = bài feed chữ/ảnh. */
    private String kind;
    /** Số ảnh/video đính kèm lịch này. */
    private Integer mediaCount;
    /** Lý do Meta từ chối (nếu có), để hiển thị cho người dùng. */
    @Column(length = 500)
    private String detail;
}
