package com.autopost.saas.repository;

import com.autopost.saas.entity.FacebookSchedule;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;
import java.util.Optional;

public interface FacebookScheduleRepository extends JpaRepository<FacebookSchedule, Long> {
    List<FacebookSchedule> findTop500ByOwnerIdOrderByIdDesc(Long ownerId);
    List<FacebookSchedule> findByOwnerIdAndPublishAtGreaterThan(Long ownerId, long publishAt);

    /** Lịch tháng: lịch Meta trong khoảng giờ unix (tính cả hai đầu). */
    List<FacebookSchedule> findByOwnerIdAndPublishAtBetween(Long ownerId, long from, long to);

    /** Lịch Meta đã nhận, qua giờ mà chưa biết đã lên chưa. Mới nhất trước. */
    @org.springframework.data.jpa.repository.Query("select s from FacebookSchedule s where s.remoteId is not null "
            + "and s.state in ('CONFIRMED', 'UNKNOWN') and s.publishAt between :from and :to order by s.publishAt desc")
    List<FacebookSchedule> findDue(long from, long to, org.springframework.data.domain.Pageable limit);

    @org.springframework.transaction.annotation.Transactional
    @org.springframework.data.jpa.repository.Modifying
    @org.springframework.data.jpa.repository.Query("update FacebookSchedule s set s.state = :state where s.id = :id")
    int updateState(Long id, String state);

    Optional<FacebookSchedule> findByIdAndOwnerId(Long id, Long ownerId);

    boolean existsByFingerprint(String fingerprint);
}
