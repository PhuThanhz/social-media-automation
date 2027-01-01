package com.autopost.saas.repository;

import com.autopost.saas.entity.SocialAccount;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;

@Repository
public interface SocialAccountRepository extends JpaRepository<SocialAccount, Long> {
    List<SocialAccount> findByUserId(Long userId);

    /** Số tài khoản tính vào gói bản quyền (Via, Fanpage, TikTok, Threads…); Nhóm Facebook không tính */
    @org.springframework.data.jpa.repository.Query("select count(a) from SocialAccount a where a.platform is null or a.platform <> 'FACEBOOK_GROUP'")
    long countBillableAccounts();
    List<SocialAccount> findByAccountType(String accountType);
    List<SocialAccount> findByAccountTypeIn(List<String> accountTypes);
    List<SocialAccount> findByAccountTypeAndPlatformAccountId(String accountType, String platformAccountId);
    Optional<SocialAccount> findByIdAndUserId(Long id, Long userId);
    Optional<SocialAccount> findByPlatformAccountId(String platformAccountId);
    Optional<SocialAccount> findFirstByPlatformAccountIdOrderByIdAsc(String platformAccountId);
    Optional<SocialAccount> findFirstByPlatformAccountIdAndAccountTypeIgnoreCaseOrderByIdAsc(String platformAccountId, String accountType);
    Optional<SocialAccount> findByUserIdAndPlatformAndPlatformAccountId(Long userId, String platform, String platformAccountId);

    List<SocialAccount> findByUserIdAndPlatform(Long userId, String platform);

    /** Tên đang lưu trong DB (không lấy từ bản ghi đang sửa trong bộ nhớ). */
    @org.springframework.data.jpa.repository.Query("select a.pageName from SocialAccount a where a.id = :id")
    String findPageNameById(@org.springframework.data.repository.query.Param("id") Long id);

    /** Đánh dấu token hỏng, chỉ khi token chưa bị thay — người dùng có thể vừa dán token mới trong lúc đang lấy số liệu. */
    @org.springframework.transaction.annotation.Transactional
    @org.springframework.data.jpa.repository.Modifying
    @org.springframework.data.jpa.repository.Query("UPDATE SocialAccount a SET a.tokenStatus = 'EXPIRED' WHERE a.id = :id AND a.accessToken = :token")
    int markTokenExpired(@org.springframework.data.repository.query.Param("id") Long id, @org.springframework.data.repository.query.Param("token") String token);

    /** Chỉ ghi 2 cột của công tắc Graph và chỉ khi chưa từng đặt, để không đè cookie vừa được làm mới. */
    @org.springframework.transaction.annotation.Transactional
    @org.springframework.data.jpa.repository.Modifying
    @org.springframework.data.jpa.repository.Query("UPDATE SocialAccount a SET a.graphPosting = true, a.graphPageId = :graphId WHERE a.id = :id AND a.graphPosting IS NULL")
    int inheritGraphPosting(@org.springframework.data.repository.query.Param("id") Long id, @org.springframework.data.repository.query.Param("graphId") String graphId);
}
