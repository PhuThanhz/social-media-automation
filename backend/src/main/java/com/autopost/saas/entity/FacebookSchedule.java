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
}
