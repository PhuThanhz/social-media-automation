package com.autopost.saas.repository;

import com.autopost.saas.entity.TrendItem;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

public interface TrendItemRepository extends JpaRepository<TrendItem, Long> {
    Optional<TrendItem> findBySourceAndItemKey(String source, String itemKey);

    List<TrendItem> findByLastSeenAtAfterOrderByLastSeenAtDesc(LocalDateTime after);

    @Modifying
    @Transactional
    @Query("delete from TrendItem t where t.lastSeenAt < :before")
    int deleteOlderThan(LocalDateTime before);
}
