package com.autopost.saas.service;

import com.autopost.saas.entity.FacebookPageAccess;
import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.service.PageAccessProofService.Proof;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class PageAccessProofServiceTest {

    private static SocialAccount cookiePage(long id) {
        SocialAccount a = new SocialAccount();
        a.setId(id);
        a.setPlatform("FACEBOOK_PAGE");
        a.setAccountType("PERSONAL_COOKIE");
        a.setPlatformAccountId("99900000000008");
        a.setAccessToken("c_user=999000000000009; xs=1");
        return a;
    }

    private static FacebookPageAccess access(String status, String message) {
        FacebookPageAccess f = new FacebookPageAccess();
        f.setVerificationStatus(status);
        f.setVerificationMessage(message);
        return f;
    }

    @Test
    void selfDeclaredVerifiedWithoutPostsIsNotProof() {
        // Huỳnh Thạnh Phú ↔ Huỳnh Mỹ Duyên (#192): chỉ có dòng tự khai báo, chưa từng đăng
        FacebookPageAccess declared = access("VERIFIED", PageAccessProofService.DECLARED_MESSAGE);
        assertEquals(Proof.UNVERIFIED, PageAccessProofService.classify(cookiePage(192), declared, false));
        assertFalse(PageAccessProofService.isScanConfirmed(declared));
        assertEquals(Proof.UNVERIFIED, PageAccessProofService.classify(cookiePage(192), null, false));
    }

    @Test
    void realScanOrSuccessfulPostIsProof() {
        FacebookPageAccess scanned = access("VERIFIED", "Đã được Meta Accounts Center liệt kê trong danh sách Trang mà tài khoản quản lý.");
        assertEquals(Proof.SCAN, PageAccessProofService.classify(cookiePage(193), scanned, false));
        FacebookPageAccess discovered = access("DISCOVERED", "Đã thấy trong danh sách Page; chưa thử chuyển danh tính.");
        assertEquals(Proof.SCAN, PageAccessProofService.classify(cookiePage(1), discovered, false));
        FacebookPageAccess declared = access("VERIFIED", PageAccessProofService.DECLARED_MESSAGE);
        assertEquals(Proof.POSTED, PageAccessProofService.classify(cookiePage(101), declared, true));
        assertTrue(PageAccessProofService.isProven(Proof.POSTED));
    }

    @Test
    void revokedAccessBeatsOldPosts() {
        FacebookPageAccess revoked = access("NO_ACCESS", "19/12: nick Phu Thanh không quản trị Trang này");
        assertEquals(Proof.NO_ACCESS, PageAccessProofService.classify(cookiePage(228), revoked, true));
        FacebookPageAccess unseen = access("NOT_SEEN", "Không còn xuất hiện trong lần quét đầy đủ gần nhất");
        assertEquals(Proof.UNVERIFIED, PageAccessProofService.classify(cookiePage(5), unseen, false));
    }

    @Test
    void graphTokenConnectionIsAlwaysTheRightPage() {
        SocialAccount token = cookiePage(300);
        token.setAccountType("PAGE_TOKEN");
        assertEquals(Proof.SCAN, PageAccessProofService.classify(token, null, false));
    }
}
