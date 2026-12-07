package com.autopost.saas.repository;

import com.autopost.saas.entity.ContentTopic;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;

@Repository
public interface ContentTopicRepository extends JpaRepository<ContentTopic, Long> {
    List<ContentTopic> findAllByOrderByGroupNameAscNameAsc();

    List<ContentTopic> findByAutoScanTrue();

    Optional<ContentTopic> findFirstByNameIgnoreCase(String name);
}
