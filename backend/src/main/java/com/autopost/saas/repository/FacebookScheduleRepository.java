package com.autopost.saas.repository;

import com.autopost.saas.entity.FacebookSchedule;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;
import java.util.Optional;

public interface FacebookScheduleRepository extends JpaRepository<FacebookSchedule, Long> {
    List<FacebookSchedule> findTop100ByOwnerIdOrderByIdDesc(Long ownerId);
    Optional<FacebookSchedule> findByIdAndOwnerId(Long id, Long ownerId);
}
