package com.autopost.saas.repository;

import com.autopost.saas.entity.ContentLane;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;

@Repository
public interface ContentLaneRepository extends JpaRepository<ContentLane, Long> {
    List<ContentLane> findAllByOrderBySortOrderAscIdAsc();
}
