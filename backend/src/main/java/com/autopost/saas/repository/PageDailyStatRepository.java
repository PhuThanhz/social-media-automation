package com.autopost.saas.repository;

import com.autopost.saas.entity.PageDailyStat;
import org.springframework.data.jpa.repository.JpaRepository;

import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface PageDailyStatRepository extends JpaRepository<PageDailyStat, Long> {

    Optional<PageDailyStat> findByGraphPageIdAndStatDate(String graphPageId, LocalDate statDate);

    List<PageDailyStat> findByGraphPageIdAndStatDateBetweenOrderByStatDateAsc(String graphPageId, LocalDate from, LocalDate to);

    List<PageDailyStat> findByGraphPageIdInAndStatDateBetween(Collection<String> graphPageIds, LocalDate from, LocalDate to);

    boolean existsByGraphPageId(String graphPageId);
}
