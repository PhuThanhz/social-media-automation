package com.autopost.saas.repository;

import com.autopost.saas.entity.ContentArticle;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;
import java.util.Set;

@Repository
public interface ContentArticleRepository extends JpaRepository<ContentArticle, Long> {

    @Query("select a.urlHash from ContentArticle a where a.topicId = :topicId and a.urlHash in :hashes")
    Set<String> findExistingHashes(@Param("topicId") Long topicId, @Param("hashes") Collection<String> hashes);

    @Query("select a from ContentArticle a where a.status = :status and (:topicId is null or a.topicId = :topicId) "
            + "order by a.hotScore desc, a.publishedAt desc")
    List<ContentArticle> findForReview(@Param("status") String status, @Param("topicId") Long topicId, Pageable pageable);

    @Query("select a.title from ContentArticle a where a.topicId = :topicId and a.foundAt > :after")
    List<String> findRecentTitles(@Param("topicId") Long topicId, @Param("after") LocalDateTime after);

    long countByStatus(String status);

    long countByTopicIdAndStatus(Long topicId, String status);

    @Modifying
    @Transactional
    @Query("delete from ContentArticle a where a.foundAt < :before and a.status <> 'QUEUED'")
    int deleteStaleBefore(@Param("before") LocalDateTime before);

    @Modifying
    @Transactional
    @Query("delete from ContentArticle a where a.topicId = :topicId")
    int deleteByTopicId(@Param("topicId") Long topicId);
}
