package com.autopost.saas.service;

import com.autopost.saas.util.LocalServices;
import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.repository.SocialAccountRepository;
import com.autopost.saas.util.PooledRestTemplateFactory;
import com.autopost.saas.util.WorkerRetryHelper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.cache.annotation.CacheEvict;
import org.springframework.cache.annotation.Cacheable;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestTemplate;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

@Service
@RequiredArgsConstructor
@Slf4j
public class SocialAccountService {

    private final SocialAccountRepository repository;
    private final FacebookGraphApiService facebookGraphApiService;
    private final com.autopost.saas.repository.FacebookPageAccessRepository facebookPageAccessRepository;
    private final com.autopost.saas.repository.PostTargetRepository postTargetRepository;
    private final com.autopost.saas.repository.PostQueueGroupResultRepository postQueueGroupResultRepository;
    private final com.autopost.saas.repository.GroupFlopConfigRepository groupFlopConfigRepository;
    private final RestTemplate restTemplate = PooledRestTemplateFactory.create(10000, 60000);

    @Cacheable(value = "socialAccountsByUser", key = "#userId")
    public List<SocialAccount> getAccountsByUserId(Long userId) {
        return repository.findByUserId(userId);
    }

    /**
     * Nick đang chuyển sang vai Page thì Facebook hiện tên Page ở /me, nên nick bị lưu nhầm tên Page và Page đó
     * hiện ra như một Via. Trùng tên Page thì giữ tên nick cũ, không có thì đặt "Nick …" + 4 số cuối UID.
     */
    void fixViaNamedAfterPage(SocialAccount account) {
        if (!"FACEBOOK_PROFILE".equals(account.getPlatform()) || account.getUser() == null) return;
        java.util.Set<String> pageNames = repository.findByUserIdAndPlatform(account.getUser().getId(), "FACEBOOK_PAGE").stream()
                .map(SocialAccount::getPageName).filter(java.util.Objects::nonNull)
                .map(n -> n.trim().toLowerCase()).collect(java.util.stream.Collectors.toSet());
        if (account.getPageName() == null || !pageNames.contains(account.getPageName().trim().toLowerCase())) return;
        String oldName = account.getId() == null ? null : repository.findPageNameById(account.getId());
        String uid = account.getPlatformAccountId() == null ? "" : account.getPlatformAccountId();
        account.setPageName(oldName != null && !oldName.isBlank() && !pageNames.contains(oldName.trim().toLowerCase())
                ? oldName : "Nick …" + uid.substring(Math.max(0, uid.length() - 4)));
    }

    /**
     * Kết nối đã có của ĐÚNG Trang và ĐÚNG nick. Một Trang có thể nối qua nhiều Via: khớp chỉ theo ID Trang sẽ lấy
     * mất kết nối của Via đang giữ (29/12), và lỗi hẳn khi Trang đã có từ 2 kết nối trở lên.
     */
    private SocialAccount findSamePageConnection(SocialAccount incoming) {
        boolean graph = "PAGE_TOKEN".equalsIgnoreCase(incoming.getAccountType());
        String pageId = incoming.getPlatformAccountId().trim();
        String cUser = extractCUser(incoming.getAccessToken());
        Long viaId = incoming.getPostingIdentityAccountId();
        return repository.findByUserId(incoming.getUser().getId()).stream()
                .filter(a -> "FACEBOOK_PAGE".equals(a.getPlatform()))
                .filter(a -> a.getPlatformAccountId() != null && pageId.equals(a.getPlatformAccountId().trim()))
                .filter(a -> graph == "PAGE_TOKEN".equalsIgnoreCase(a.getAccountType()))
                .filter(a -> graph
                        || (viaId != null && viaId.equals(a.getPostingIdentityAccountId()))
                        || (cUser != null && !cUser.isBlank() && cUser.equals(extractCUser(a.getAccessToken()))))
                .findFirst().orElse(null);
    }

    @SuppressWarnings("unchecked")
    @CacheEvict(value = "socialAccountsByUser", allEntries = true)
    public SocialAccount saveAccount(SocialAccount account) {
        if (account.getId() == null
                && account.getUser() != null
                && account.getPlatformAccountId() != null) {
            SocialAccount existingProfile = "FACEBOOK_PAGE".equals(account.getPlatform())
                    ? findSamePageConnection(account)
                    : repository.findByUserIdAndPlatformAndPlatformAccountId(
                            account.getUser().getId(),
                            account.getPlatform(),
                            account.getPlatformAccountId()
                    ).orElse(null);
            if (existingProfile != null) {
                existingProfile.setAccessToken(account.getAccessToken());
                if (account.getPageName() != null && !account.getPageName().isBlank()) {
                    existingProfile.setPageName(account.getPageName());
                }
                if (account.getAccountType() != null) {
                    existingProfile.setAccountType(account.getAccountType());
                }
                if (account.getPostingIdentityAccountId() != null) {
                    existingProfile.setPostingIdentityAccountId(account.getPostingIdentityAccountId());
                }
                if (account.getBackupAccountId() != null) {
                    existingProfile.setBackupAccountId(account.getBackupAccountId());
                }
                existingProfile.setTokenStatus(account.getTokenStatus() != null ? account.getTokenStatus() : "OK");
                existingProfile.setTokenCheckedAt(java.time.LocalDateTime.now());
                account = existingProfile;
            }
        }

        boolean needsAutoName = account.getPageName() == null || account.getPageName().trim().isEmpty()
                || "Fanpage Facebook Main".equals(account.getPageName());

        boolean isThreads = "THREADS".equalsIgnoreCase(account.getPlatform()) || "THREADS_COOKIE".equalsIgnoreCase(account.getAccountType());
        if (needsAutoName && isThreads) {
            account.setPageName("Threads @" + (account.getPlatformAccountId() != null ? account.getPlatformAccountId().replaceFirst("^@", "") : ""));
        } else if (needsAutoName && account.getAccessToken() != null && !account.getAccessToken().isEmpty()) {
            if ("PAGE_TOKEN".equals(account.getAccountType())) {
                try {
                    Map<String, Object> response = facebookGraphApiService.getPageName(account.getPlatformAccountId(), account.getAccessToken());
                    if (response != null && response.get("name") != null) {
                        String realName = (String) response.get("name");
                        log.info("✅ Lấy được tên Fanpage thực tế từ Graph API: {}", realName);
                        account.setPageName(realName);
                    }
                } catch (Exception e) {
                    log.warn("Không thể lấy tên Fanpage từ Graph API: {}", e.getMessage());
                }
            } else {
                try {
                    String workerUrl = LocalServices.WORKER_BASE + "/api/get-account-name";
                    HttpHeaders headers = new HttpHeaders();
                    headers.setContentType(MediaType.APPLICATION_JSON);

                    Map<String, String> requestBody = new HashMap<>();
                    requestBody.put("cookieString", account.getAccessToken());

                    HttpEntity<Map<String, String>> request = new HttpEntity<>(requestBody, headers);
                    Map<String, Object> response = WorkerRetryHelper.postWithConnectionRetry(restTemplate, workerUrl, request, Map.class);

                    if (response != null && Boolean.TRUE.equals(response.get("success")) && response.get("name") != null) {
                        String realName = (String) response.get("name");
                        log.info("✅ Lấy được tên Facebook thực tế từ Worker: {}", realName);
                        account.setPageName(realName);
                    }
                } catch (Exception e) {
                    log.warn("Không thể lấy tên từ Worker: {}", e.getMessage());
                }
            }
        }

        if (account.getPageName() == null || account.getPageName().isEmpty()) {
            account.setPageName("FB Fanpage (" + account.getPlatformAccountId() + ")");
        }

        fixViaNamedAfterPage(account);
        SocialAccount saved = repository.save(account);

        if ("FACEBOOK_PAGE".equals(saved.getPlatform())
                && "PERSONAL_COOKIE".equals(saved.getAccountType())
                && saved.getAccessToken() != null
                && saved.getPlatformAccountId() != null
                && saved.getUser() != null) {
            String cUser = extractCUser(saved.getAccessToken());
            if (cUser != null && !cUser.isBlank()) {
                syncFacebookPageAccess(saved.getUser(), cUser, saved.getPlatformAccountId(), saved.getPageName(), saved);
            }
        }

        return saved;
    }

    private void syncFacebookPageAccess(com.autopost.saas.entity.User user, String cUser, String pageId, String pageName, SocialAccount sourceAccount) {
        try {
            com.autopost.saas.entity.FacebookPageAccess access = facebookPageAccessRepository
                    .findByUserIdAndPersonalProfileIdAndPageId(user.getId(), cUser, pageId)
                    .orElseGet(() -> com.autopost.saas.entity.FacebookPageAccess.builder()
                            .user(user)
                            .personalProfileId(cUser)
                            .pageId(pageId)
                            .firstSeenAt(java.time.LocalDateTime.now())
                            .build());

            // Lưu kết nối KHÔNG phải bằng chứng quyền. Không được ghi đè kết quả quét thật (VERIFIED/DISCOVERED
            // của worker), cũng không hồi sinh cặp đã bị quét thấy mất (NOT_SEEN) hay người dùng gỡ (NO_ACCESS):
            // trước đây mỗi lần lưu lại đánh VERIFIED, nên kết nối sai (vd. Huỳnh Thạnh Phú ↔ Huỳnh Mỹ Duyên)
            // tự "xác minh" mãi và syncCoAdminConnections còn tự sinh thêm kết nối rác từ đó.
            if (access.getId() != null) {
                String st = access.getVerificationStatus();
                boolean revokedOrUnseen = "NO_ACCESS".equalsIgnoreCase(st) || "NOT_SEEN".equalsIgnoreCase(st);
                if (revokedOrUnseen || PageAccessProofService.isScanConfirmed(access)) {
                    if (!revokedOrUnseen && access.getSourceAccount() == null) {
                        access.setSourceAccount(sourceAccount);
                        facebookPageAccessRepository.save(access);
                    }
                    return;
                }
            }

            access.setSourceAccount(sourceAccount);
            if (pageName != null && !pageName.isBlank()) {
                access.setPageName(pageName);
            }
            if (access.getPageUrl() == null) {
                access.setPageUrl("https://www.facebook.com/profile.php?id=" + pageId);
            }
            access.setVerificationStatus("VERIFIED");
            access.setVerificationMessage("Đã khai báo/thêm trực tiếp bằng i_user.");
            access.setActive(true);
            access.setLastSeenAt(java.time.LocalDateTime.now());
            access.setLastScanAt(java.time.LocalDateTime.now());
            access.setLastVerifiedAt(java.time.LocalDateTime.now());
            facebookPageAccessRepository.save(access);
        } catch (Exception e) {
            log.warn("Không thể đồng bộ FacebookPageAccess cho Page ID {}: {}", pageId, e.getMessage());
        }
    }

    static final String REMOVED_BY_USER_PREFIX = "Người dùng đã xoá kết nối";

    /** Đánh dấu NO_ACCESS cho cặp (nick, page) của kết nối sắp xoá — trừ khi còn kết nối khác cùng nick + page. */
    void revokePageAccessIfLastConnection(SocialAccount acc) {
        if (!"FACEBOOK_PAGE".equals(acc.getPlatform()) || !"PERSONAL_COOKIE".equals(acc.getAccountType())) return;
        if (acc.getUser() == null || acc.getPlatformAccountId() == null) return;
        String cUser = extractCUser(acc.getAccessToken());
        if (cUser == null || cUser.isBlank()) return;
        String pageId = acc.getPlatformAccountId().trim();
        boolean otherSamePair = repository.findByUserId(acc.getUser().getId()).stream()
                .anyMatch(o -> !o.getId().equals(acc.getId())
                        && "FACEBOOK_PAGE".equals(o.getPlatform())
                        && pageId.equals(o.getPlatformAccountId() == null ? null : o.getPlatformAccountId().trim())
                        && cUser.equals(extractCUser(o.getAccessToken())));
        if (otherSamePair) return;
        // source_account_id là NOT NULL: gắn bản ghi sang chính nick Via (FACEBOOK_PROFILE) để nó sống sót sau khi
        // kết nối bị xoá. Trước đây setSourceAccount(null) làm hỏng cả giao dịch → nút Xoá kết nối Trang luôn lỗi 500.
        SocialAccount viaProfile = repository.findByUserId(acc.getUser().getId()).stream()
                .filter(o -> !o.getId().equals(acc.getId()))
                .filter(o -> "FACEBOOK_PROFILE".equals(o.getPlatform()) || "PERSONAL_PROFILE_COOKIE".equals(o.getAccountType()))
                .filter(o -> o.getId().equals(acc.getPostingIdentityAccountId())
                        || cUser.equals(o.getPlatformAccountId() == null ? null : o.getPlatformAccountId().trim()))
                .findFirst().orElse(null);
        if (viaProfile == null) return; // không có chỗ gắn → để bước xoá theo source_account dọn bản ghi
        facebookPageAccessRepository.findByUserIdAndPersonalProfileIdAndPageId(acc.getUser().getId(), cUser, pageId)
                .ifPresent(access -> {
                    access.setActive(false);
                    access.setVerificationStatus("NO_ACCESS");
                    access.setVerificationMessage(REMOVED_BY_USER_PREFIX + " page này của nick — không tự tạo lại.");
                    access.setSourceAccount(viaProfile);
                    facebookPageAccessRepository.save(access);
                    log.info("🚫 Gỡ ghi nhận nick c_user={} quản trị page {} (đã xoá kết nối #{})", cUser, pageId, acc.getId());
                });
    }

    public static String extractCUser(String cookieStr) {
        if (cookieStr == null || cookieStr.isBlank()) return null;
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("(?:^|;\\s*)c_user=([^;\\s]+)", java.util.regex.Pattern.CASE_INSENSITIVE).matcher(cookieStr);
        if (!m.find()) return null;
        String val = m.group(1).trim();
        if (val.startsWith("\"") && val.endsWith("\"") && val.length() > 1) {
            val = val.substring(1, val.length() - 1);
        }
        return val;
    }

    /**
     * Lưu thẳng, KHÔNG gộp theo (user, platform, platformAccountId) như saveAccount — dùng để tạo kết nối
     * PAGE_TOKEN đứng cạnh kết nối cookie của cùng page mà không ghi đè cookie.
     */
    @CacheEvict(value = "socialAccountsByUser", allEntries = true)
    public SocialAccount saveWithoutMerge(SocialAccount account) {
        return repository.save(account);
    }

    /**
     * Kết nối PAGE_TOKEN còn dùng được của cùng page với kết nối cookie này (cùng user). Đọc thẳng repository
     * để không dính cache. null nếu không có / đã hết hạn.
     */
    public SocialAccount findUsableGraphSibling(SocialAccount cookieAccount) {
        if (cookieAccount == null || cookieAccount.getPlatformAccountId() == null || cookieAccount.getUser() == null) return null;
        Long userId = cookieAccount.getUser().getId();
        String graphId = cookieAccount.getGraphPageId() != null && !cookieAccount.getGraphPageId().isBlank()
                ? cookieAccount.getGraphPageId().trim() : cookieAccount.getPlatformAccountId().trim();
        return repository.findByAccountTypeAndPlatformAccountId("PAGE_TOKEN", graphId).stream()
                .filter(a -> a.getUser() != null && userId.equals(a.getUser().getId()))
                .filter(a -> a.getAccessToken() != null && !a.getAccessToken().isBlank())
                .filter(a -> !"EXPIRED".equalsIgnoreCase(a.getTokenStatus()))
                .findFirst().orElse(null);
    }

    /**
     * Token Graph của page cookie, CHỈ khi ID Graph không bị gắn cho 2+ page cookie khác nhau (trùng tên) —
     * dùng cho Story: page có token thì đăng Story qua Graph không cần bật công tắc "Graph API".
     */
    public SocialAccount findUnambiguousGraphSibling(SocialAccount cookieAccount) {
        SocialAccount token = findUsableGraphSibling(cookieAccount);
        if (token == null || cookieAccount.getGraphPageId() == null || cookieAccount.getGraphPageId().isBlank()) return token;
        String gid = cookieAccount.getGraphPageId().trim();
        long pages = repository.findByUserId(cookieAccount.getUser().getId()).stream()
                .filter(a -> "PERSONAL_COOKIE".equalsIgnoreCase(a.getAccountType()))
                .filter(a -> a.getGraphPageId() != null && gid.equals(a.getGraphPageId().trim()))
                .map(a -> a.getPlatformAccountId() == null ? "" : a.getPlatformAccountId().trim())
                .distinct().count();
        return pages > 1 ? null : token;
    }

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private org.springframework.context.ApplicationEventPublisher events;

    /** Ghi nhận token Graph API có vấn đề: đánh dấu EXPIRED nếu token hỏng và báo cho bot Telegram. */
    @CacheEvict(value = "socialAccountsByUser", allEntries = true)
    public void reportGraphTokenProblem(SocialAccount tokenAcc, String kind, String detail) {
        if (tokenAcc == null) return;
        if ("EXPIRED".equals(kind)) {
            tokenAcc.setTokenStatus("EXPIRED");
            tokenAcc.setTokenCheckedAt(java.time.LocalDateTime.now());
            repository.save(tokenAcc);
        }
        publishGraphTokenAlert(tokenAcc, kind, detail);
    }

    public void publishGraphTokenAlert(SocialAccount tokenAcc, String kind, String detail) {
        if (events == null || tokenAcc == null) return;
        try {
            events.publishEvent(new GraphTokenAlertEvent(tokenAcc.getId(), tokenAcc.getPageName(),
                    tokenAcc.getPlatformAccountId(), kind, detail));
        } catch (Exception e) {
            log.warn("[GraphToken] Không gửi được cảnh báo token page {}: {}", tokenAcc.getPageName(), e.getMessage());
        }
    }

    /** Báo bot Telegram một lỗi cần người dùng xử lý (xem {@link AccountAlertEvent}). Không bao giờ ném lỗi. */
    public void publishAccountAlert(SocialAccount acc, String kind, String detail, Long postId) {
        if (events == null || acc == null || kind == null) return;
        try {
            String nick = extractCUser(acc.getAccessToken());
            boolean perNick = "COOKIE_EXPIRED".equals(kind) || "CHECKPOINT".equals(kind) || "FB_RATE_LIMIT".equals(kind);
            String key = perNick && nick != null && !nick.isBlank() ? "nick:" + nick
                    : "page:" + (acc.getPlatformAccountId() != null ? acc.getPlatformAccountId() : String.valueOf(acc.getId()));
            events.publishEvent(new AccountAlertEvent(acc.getId(), acc.getPageName(), kind, detail, postId, key));
        } catch (Exception e) {
            log.warn("[AccountAlert] Không gửi được cảnh báo {} cho {}: {}", kind, acc.getPageName(), e.getMessage());
        }
    }

    /** Tạm dừng / chạy lại MỌI kết nối cookie của cùng 1 Trang (Facebook chặn theo Trang, đổi nick không giúp). */
    @CacheEvict(value = "socialAccountsByUser", allEntries = true)
    public List<String> setPagePaused(Long userId, Long accountId, boolean paused) {
        SocialAccount target = repository.findById(accountId).orElseThrow(() -> new IllegalArgumentException("Không tìm thấy kết nối " + accountId));
        if (target.getUser() == null || !target.getUser().getId().equals(userId)) {
            throw new IllegalArgumentException("Kết nối " + accountId + " không thuộc tài khoản này");
        }
        List<String> names = new java.util.ArrayList<>();
        for (SocialAccount acc : repository.findByUserId(userId)) {
            boolean samePage = acc.getId().equals(accountId) || (target.getPlatformAccountId() != null
                    && target.getPlatformAccountId().equals(acc.getPlatformAccountId())
                    && "PERSONAL_COOKIE".equalsIgnoreCase(acc.getAccountType()));
            if (!samePage) continue;
            acc.setPaused(paused ? Boolean.TRUE : null);
            repository.save(acc);
            names.add((acc.getPageName() != null ? acc.getPageName() : String.valueOf(acc.getId())) + " #" + acc.getId());
        }
        log.info("{} Trang {}: {}", paused ? "⏸️ Tạm dừng" : "▶️ Tiếp tục", target.getPageName(), names);
        return names;
    }

    /**
     * Bật/tắt "đăng tường page qua Graph API". Cài đặt thuộc về TRANG: áp cho mọi kết nối cookie (mọi Via) của Trang đó,
     * nếu không thì bài đi qua Via chưa bật vẫn lặng lẽ đăng bằng cookie. Bật thì phải có PAGE_TOKEN cùng page.
     */
    @CacheEvict(value = "socialAccountsByUser", allEntries = true)
    public SocialAccount setGraphPosting(Long userId, Long accountId, boolean enabled) {
        SocialAccount acc = repository.findByIdAndUserId(accountId, userId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy kết nối"));
        if (!isCookiePage(acc)) {
            throw new IllegalArgumentException("Chỉ bật được cho kết nối Fanpage đang đăng bằng cookie");
        }
        List<SocialAccount> all = repository.findByUserId(userId);
        List<SocialAccount> same = new java.util.ArrayList<>(all.stream()
                .filter(a -> isCookiePage(a) && java.util.Objects.equals(a.getPlatformAccountId(), acc.getPlatformAccountId())
                        && !java.util.Objects.equals(a.getId(), acc.getId())).toList());
        same.add(0, acc);
        String graphId = same.stream().map(SocialAccount::getGraphPageId).filter(g -> g != null && !g.isBlank()).findFirst().orElse(null);
        if (enabled && (acc.getGraphPageId() == null || acc.getGraphPageId().isBlank())) acc.setGraphPageId(graphId);
        if (enabled && findUsableGraphSibling(acc) == null) {
            throw new IllegalArgumentException("Page này chưa có token Graph API còn hạn — bấm \"Kết nối Graph API\" để thêm token trước");
        }
        if (enabled && graphId != null) {
            // Cùng 1 page Graph mà nối vào 2+ page cookie khác nhau (khớp theo tên trùng) → không biết page nào đúng.
            // Page trùng tên đang tạm dừng thì không đăng nữa nên không tính.
            boolean other = all.stream().anyMatch(a -> isCookiePage(a) && graphId.equals(a.getGraphPageId())
                    && !Boolean.TRUE.equals(a.getPaused()) && !java.util.Objects.equals(a.getPlatformAccountId(), acc.getPlatformAccountId()));
            if (other) {
                throw new IllegalArgumentException("Token Graph của page này đang khớp với nhiều page cùng tên — chưa xác định được page nào đúng, chưa bật được");
            }
        }
        for (SocialAccount a : same) {
            if (enabled && graphId != null && (a.getGraphPageId() == null || a.getGraphPageId().isBlank())) a.setGraphPageId(graphId);
            a.setGraphPosting(enabled);
        }
        repository.saveAll(same);
        return acc;
    }

    private static boolean isCookiePage(SocialAccount a) {
        return "PERSONAL_COOKIE".equalsIgnoreCase(a.getAccountType()) && "FACEBOOK_PAGE".equalsIgnoreCase(a.getPlatform())
                && a.getPlatformAccountId() != null;
    }

    /**
     * Via thêm sau vào Trang đã bật Graph thì theo cài đặt của Trang. Chỉ điền chỗ CHƯA TỪNG đặt (null), chỗ đã tắt tay giữ nguyên;
     * ID Graph của Trang không thống nhất thì bỏ qua.
     */
    static List<SocialAccount> inheritGraphPosting(List<SocialAccount> accounts) {
        List<SocialAccount> changed = new java.util.ArrayList<>();
        accounts.stream().filter(a -> isCookiePage(a) && a.getUser() != null)
                .collect(java.util.stream.Collectors.groupingBy(a -> a.getUser().getId() + ":" + a.getPlatformAccountId()))
                .values().forEach(same -> {
                    if (same.stream().noneMatch(a -> Boolean.TRUE.equals(a.getGraphPosting()))) return;
                    List<String> ids = same.stream().map(SocialAccount::getGraphPageId).filter(g -> g != null && !g.isBlank()).distinct().toList();
                    if (ids.size() > 1) return;
                    for (SocialAccount a : same) {
                        if (a.getGraphPosting() != null) continue;
                        if (ids.size() == 1) a.setGraphPageId(ids.get(0));
                        a.setGraphPosting(true);
                        changed.add(a);
                    }
                });
        return changed;
    }

    @org.springframework.scheduling.annotation.Scheduled(fixedDelay = 600_000, initialDelay = 20_000)
    @CacheEvict(value = "socialAccountsByUser", allEntries = true)
    public void syncGraphPosting() {
        for (SocialAccount a : inheritGraphPosting(repository.findByAccountType("PERSONAL_COOKIE"))) {
            repository.inheritGraphPosting(a.getId(), a.getGraphPageId());
            log.info("[Graph API] Kết nối #{} ({}) theo cài đặt của Trang: đăng tường qua Graph", a.getId(), a.getPageName());
        }
    }

    /**
     * Ghi cookie mới cho MỌI kết nối của user có cùng c_user (Via + các Page/Group dùng cookie của Via đó).
     * Đọc thẳng repository (không qua cache) và tự evict cache vì gọi saveAccount nội bộ không đi qua proxy.
     */
    @CacheEvict(value = "socialAccountsByUser", allEntries = true)
    public List<String> applyCookieToSameCUser(Long userId, String cUser, String cookie) {
        List<String> updatedNames = new java.util.ArrayList<>();
        if (userId == null || cUser == null || cUser.isBlank() || cookie == null || cookie.isBlank()) return updatedNames;
        java.time.LocalDateTime now = java.time.LocalDateTime.now();
        for (SocialAccount acc : repository.findByUserId(userId)) {
            String accCUser = extractCUser(acc.getAccessToken());
            boolean matchCUser = accCUser != null && accCUser.equalsIgnoreCase(cUser);
            boolean matchPlatform = cUser.equalsIgnoreCase(acc.getPlatformAccountId());
            if (matchCUser || matchPlatform) {
                acc.setAccessToken(cookie);
                acc.setTokenStatus("OK");
                acc.setTokenCheckedAt(now);
                saveAccount(acc);
                updatedNames.add(acc.getPageName() != null ? acc.getPageName() : acc.getPlatformAccountId());
            }
        }
        return updatedNames;
    }

    /** Ghi cookie cho mọi Page/Group có postingIdentityAccountId = via (chưa mang đúng cookie đó). */
    @CacheEvict(value = "socialAccountsByUser", allEntries = true)
    public List<String> applyCookieToLinkedAccounts(Long userId, Long viaId, String cookie) {
        List<String> updatedNames = new java.util.ArrayList<>();
        if (userId == null || viaId == null || cookie == null || cookie.isBlank()) return updatedNames;
        java.time.LocalDateTime now = java.time.LocalDateTime.now();
        for (SocialAccount acc : repository.findByUserId(userId)) {
            if (!viaId.equals(acc.getPostingIdentityAccountId())) continue;
            if (!"PERSONAL_COOKIE".equals(acc.getAccountType()) && acc.getAccountType() != null) continue;
            if (cookie.equals(acc.getAccessToken())) continue;
            acc.setAccessToken(cookie);
            acc.setTokenStatus("OK");
            acc.setTokenCheckedAt(now);
            saveAccount(acc);
            updatedNames.add(acc.getPageName() != null ? acc.getPageName() : acc.getPlatformAccountId());
        }
        return updatedNames;
    }

    /**
     * Tạm dừng / tiếp tục 1 kết nối. wholeNick=true áp dụng cho MỌI kết nối của user dùng chung c_user
     * (Via + các Page nick đó quản trị) vì scheduler khoá làn theo nick chứ không theo Page.
     * Trả về tên các kết nối đã đổi.
     */
    @CacheEvict(value = "socialAccountsByUser", allEntries = true)
    public List<String> setPaused(Long userId, Long accountId, boolean paused, boolean wholeNick) {
        List<SocialAccount> affected = sameNick(userId, accountId, wholeNick);
        List<String> names = new java.util.ArrayList<>();
        for (SocialAccount acc : affected) {
            acc.setPaused(paused ? Boolean.TRUE : null);
            repository.save(acc);
            names.add(acc.getPageName() != null ? acc.getPageName() : String.valueOf(acc.getId()));
        }
        log.info("{} {} kết nối: {}", paused ? "⏸️ Tạm dừng" : "▶️ Tiếp tục", names.size(), names);
        return names;
    }

    public static final String SCAN_PREFER = "PREFER";
    public static final String SCAN_NEVER = "NEVER";

    /** Nick này có dùng để cào bài không: PREFER | NEVER | null (tự động). Áp dụng cho mọi kết nối cùng nick. */
    @CacheEvict(value = "socialAccountsByUser", allEntries = true)
    public List<String> setScanRole(Long userId, Long accountId, String role) {
        if (role != null && !SCAN_PREFER.equals(role) && !SCAN_NEVER.equals(role)) {
            throw new IllegalArgumentException("Vai trò cào không hợp lệ: " + role);
        }
        List<String> names = new java.util.ArrayList<>();
        for (SocialAccount acc : sameNick(userId, accountId, true)) {
            acc.setScanRole(role);
            repository.save(acc);
            names.add(acc.getPageName() != null ? acc.getPageName() : String.valueOf(acc.getId()));
        }
        log.info("Vai trò cào {} cho {} kết nối: {}", role == null ? "tự động" : role, names.size(), names);
        return names;
    }

    /** Kết nối này, hoặc mọi kết nối của user dùng chung c_user với nó. */
    private List<SocialAccount> sameNick(Long userId, Long accountId, boolean wholeNick) {
        SocialAccount target = repository.findById(accountId).orElseThrow(() -> new IllegalArgumentException("Không tìm thấy kết nối " + accountId));
        if (target.getUser() == null || !target.getUser().getId().equals(userId)) {
            throw new IllegalArgumentException("Kết nối " + accountId + " không thuộc tài khoản này");
        }
        String cUser = wholeNick ? extractCUser(target.getAccessToken()) : null;
        List<SocialAccount> affected = new java.util.ArrayList<>();
        if (cUser == null || cUser.isBlank()) {
            affected.add(target);
        } else {
            for (SocialAccount acc : repository.findByUserId(userId)) {
                String accCUser = extractCUser(acc.getAccessToken());
                if (acc.getId().equals(accountId) || (accCUser != null && accCUser.equalsIgnoreCase(cUser))) {
                    affected.add(acc);
                }
            }
        }
        return affected;
    }

    @CacheEvict(value = "socialAccountsByUser", allEntries = true)
    @org.springframework.transaction.annotation.Transactional
    public void deleteAccount(Long id) {
        if (id == null) return;

        // 1. Gỡ tham chiếu tự trỏ (Self-reference) ở các SocialAccount khác
        repository.findAll().forEach(acc -> {
            boolean changed = false;
            if (id.equals(acc.getPostingIdentityAccountId())) {
                acc.setPostingIdentityAccountId(null);
                changed = true;
            }
            if (id.equals(acc.getBackupAccountId())) {
                acc.setBackupAccountId(null);
                changed = true;
            }
            if (id.equals(acc.getFallbackGroupId())) {
                acc.setFallbackGroupId(null);
                changed = true;
            }
            if (changed) repository.save(acc);
        });

        // 2. Gỡ liên kết cấu hình chống Flop
        try {
            groupFlopConfigRepository.findAll().stream()
                    .filter(c -> id.equals(c.getSocialAccountId()))
                    .forEach(c -> {
                        c.setSocialAccountId(null);
                        groupFlopConfigRepository.save(c);
                    });
        } catch (Exception e) {
            log.warn("Không thể gỡ tham chiếu GroupFlopConfig cho account {}: {}", id, e.getMessage());
        }

        // 2b. Người dùng xoá kết nối page của 1 nick → nick đó KHÔNG còn được coi là quản trị page này nữa,
        // nếu không syncCoAdminConnections sẽ tự tạo lại kết nối ở chu kỳ sau (bản ghi VERIFIED cũ vẫn còn).
        try {
            repository.findById(id).ifPresent(this::revokePageAccessIfLastConnection);
        } catch (Exception e) {
            log.warn("Không thể gỡ quyền quản trị đã ghi nhận cho account {}: {}", id, e.getMessage());
        }

        // 3. Xóa các dữ liệu có ràng buộc khóa ngoại (Foreign Key) trỏ tới social_accounts
        try {
            facebookPageAccessRepository.deleteBySourceAccountId(id);
        } catch (Exception e) {
            log.warn("Lỗi khi xóa facebookPageAccesses cho account {}: {}", id, e.getMessage());
        }

        try {
            postTargetRepository.deleteBySocialAccount_Id(id);
        } catch (Exception e) {
            log.warn("Lỗi khi xóa postTarget cho account {}: {}", id, e.getMessage());
        }

        try {
            postQueueGroupResultRepository.deleteBySocialAccount_Id(id);
        } catch (Exception e) {
            log.warn("Lỗi khi xóa postQueueGroupResult cho account {}: {}", id, e.getMessage());
        }

        // 4. Xóa bản ghi trong social_accounts
        repository.deleteById(id);
        log.info("🗑️ Đã xóa thành công SocialAccount ID: {}", id);
    }
}
