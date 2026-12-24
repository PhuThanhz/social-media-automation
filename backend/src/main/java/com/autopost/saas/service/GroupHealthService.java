package com.autopost.saas.service;

import com.autopost.saas.util.LocalServices;
import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.repository.SocialAccountRepository;
import com.autopost.saas.util.PooledRestTemplateFactory;
import com.autopost.saas.util.WorkerRetryHelper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestTemplate;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
@Slf4j
public class GroupHealthService {

    private static final String WORKER_URL = LocalServices.WORKER_BASE + "/api/check-group-health";

    private final SocialAccountRepository socialAccountRepository;
    private final RestTemplate restTemplate = PooledRestTemplateFactory.create(10000, 60000);
    private final RestTemplate batchJoinRestTemplate = PooledRestTemplateFactory.create(10000, 180000);
    private final ExecutorService batchJoinExecutor = Executors.newCachedThreadPool(r -> {
        Thread t = new Thread(r, "batch-join-group");
        t.setDaemon(true);
        return t;
    });
    private final Map<Long, BatchJoinJobState> batchJoinJobs = new ConcurrentHashMap<>();

    /**
     * Kiểm tra trạng thái Quyền & Sức khỏe của 1 Group cụ thể
     */
    public Map<String, Object> checkGroupHealth(Long socialAccountId) {
        SocialAccount account = socialAccountRepository.findById(socialAccountId)
                .orElseThrow(() -> new RuntimeException("Không tìm thấy tài khoản ID: " + socialAccountId));

        if (!"FACEBOOK_GROUP".equals(account.getPlatform())) {
            throw new IllegalArgumentException("Tài khoản này không phải là FACEBOOK_GROUP");
        }

        // Lấy Cookie từ tài khoản cá nhân có chứa cookie
        SocialAccount cookieOwnerAccount = resolvePersonalCookieAccount(account);
        String cookieString = cookieOwnerAccount != null ? cookieOwnerAccount.getAccessToken() : null;

        if (cookieString == null) {
            log.warn("⚠️ Không tìm thấy Cookie cá nhân chứa c_user (duy nhất/khớp danh tính) để check sức khỏe Group ID {}", account.getPlatformAccountId());
            account.setGroupHealthStatus("UNKNOWN");
            account.setGroupHealthCheckedAt(LocalDateTime.now());
            socialAccountRepository.save(account);
            return Map.of("success", false, "error", "Chưa có Cookie cá nhân chứa c_user");
        }

        try {
            Map<String, Object> body = new HashMap<>();
            body.put("cookieString", cookieString);
            body.put("targetGroupId", account.getPlatformAccountId());
            body.put("pageName", account.getPageName());
            // socialAccountId = id của account SỞ HỮU cookie (danh tính cá nhân đang đăng nhập), không
            // phải id của Group — dùng làm khóa profile trình duyệt cố định bên worker (xem
            // worker/browserPool.js acquirePersistentContext), để Facebook thấy "cùng 1 thiết bị" mỗi
            // lần health-check thay vì 1 thiết bị lạ, giảm tần suất bị đá phiên đăng nhập.
            body.put("socialAccountId", cookieOwnerAccount.getId());
            if (account.getPostingIdentityAccountId() != null) {
                socialAccountRepository.findById(account.getPostingIdentityAccountId()).ifPresent(identityAcc -> {
                    if (identityAcc.getPlatformAccountId() != null && "FACEBOOK_PAGE".equals(identityAcc.getPlatform())) {
                        body.put("targetFanpageId", identityAcc.getPlatformAccountId());
                    }
                });
            }

            log.info("🔍 [GroupHealth] Đang kiểm tra sức khỏe Group '{}' (ID: {})...", account.getPageName(), account.getPlatformAccountId());
            @SuppressWarnings("unchecked")
            Map<String, Object> response = WorkerRetryHelper.postWithConnectionRetry(restTemplate, WORKER_URL, body, Map.class);

            if (response != null && Boolean.TRUE.equals(response.get("success"))) {
                String status = (String) response.get("status");
                account.setGroupHealthStatus(status);
                account.setGroupHealthCheckedAt(LocalDateTime.now());
                socialAccountRepository.save(account);
                log.info("✅ [GroupHealth] Đã cập nhật trạng thái Group '{}': {}", account.getPageName(), status);
                return response;
            } else {
                account.setGroupHealthStatus("UNKNOWN");
                account.setGroupHealthCheckedAt(LocalDateTime.now());
                socialAccountRepository.save(account);
                return Map.of("success", false, "error", response != null ? response.get("error") : "Lỗi kết nối worker");
            }

        } catch (Exception e) {
            log.error("❌ [GroupHealth] Lỗi khi gọi worker check sức khỏe Group {}: {}", account.getPlatformAccountId(), e.getMessage());
            account.setGroupHealthStatus("UNKNOWN");
            account.setGroupHealthCheckedAt(LocalDateTime.now());
            socialAccountRepository.save(account);
            return Map.of("success", false, "error", e.getMessage());
        }
    }

    /**
     * Tự động gửi yêu cầu tham gia 1 Group cụ thể
     */
    public Map<String, Object> joinGroup(Long socialAccountId) {
        SocialAccount account = socialAccountRepository.findById(socialAccountId)
                .orElseThrow(() -> new RuntimeException("Không tìm thấy tài khoản ID: " + socialAccountId));

        if (!"FACEBOOK_GROUP".equals(account.getPlatform())) {
            throw new IllegalArgumentException("Tài khoản này không phải là FACEBOOK_GROUP");
        }

        String cookieString = resolvePersonalCookieString(account);

        if (cookieString == null) {
            return Map.of("success", false, "error", "Chưa có Cookie cá nhân chứa c_user (duy nhất/khớp danh tính)");
        }

        try {
            Map<String, Object> body = new HashMap<>();
            body.put("cookieString", cookieString);
            body.put("targetGroupId", account.getPlatformAccountId());
            body.put("pageName", account.getPageName());
            if (account.getPostingIdentityAccountId() != null) {
                socialAccountRepository.findById(account.getPostingIdentityAccountId()).ifPresent(identityAcc -> {
                    if (identityAcc.getPlatformAccountId() != null) {
                        body.put("targetFanpageId", identityAcc.getPlatformAccountId());
                        body.put("pageId", identityAcc.getPlatformAccountId());
                        if (identityAcc.getPageName() != null && !identityAcc.getPageName().isBlank()) {
                            body.put("pageName", identityAcc.getPageName());
                        }
                    }
                });
            }

            log.info("🤝 [GroupJoin] Đang gửi yêu cầu tham gia Group '{}' (ID: {})...", account.getPageName(), account.getPlatformAccountId());
            @SuppressWarnings("unchecked")
            Map<String, Object> response = WorkerRetryHelper.postWithConnectionRetry(restTemplate, LocalServices.WORKER_BASE + "/api/join-group", body, Map.class);

            if (response != null && Boolean.TRUE.equals(response.get("success"))) {
                account.setGroupHealthStatus(healthStatusAfterJoin(response.get("status")));
                account.setGroupHealthCheckedAt(LocalDateTime.now());
                socialAccountRepository.save(account);
                return response;
            } else {
                return Map.of("success", false, "error", response != null ? response.get("message") : "Lỗi kết nối worker");
            }
        } catch (Exception e) {
            log.error("❌ [GroupJoin] Lỗi gửi yêu cầu vào Group {}: {}", account.getPlatformAccountId(), e.getMessage());
            return Map.of("success", false, "error", e.getMessage());
        }
    }

    /**
     * Đổi kết quả của worker /api/join-group sang trạng thái nhóm. Vào được ngay hoặc vốn đã là thành viên
     * thì là JOINED; các kết quả thành công còn lại (vừa gửi, đã gửi từ trước) mới là chờ quản trị viên duyệt.
     */
    static String healthStatusAfterJoin(Object joinStatus) {
        return "JOINED".equals(joinStatus) || "ALREADY_MEMBER".equals(joinStatus) ? "JOINED" : "PENDING_APPROVAL";
    }

    /**
     * Lấy cookie cá nhân dùng để thao tác (check sức khỏe / tham gia) với 1 Group.
     * Ưu tiên danh tính đăng bài đã cấu hình sẵn cho Group      (posting_identity_account_id) nếu có cookie
     * hợp lệ. Nếu không, chỉ tự chọn khi user có DUY NHẤT 1 tài khoản cá nhân chứa cookie — không đoán
     * đại findFirst() giữa nhiều tài khoản trùng, tránh check nhầm/join nhầm bằng login không phải
     * thành viên Group này (cùng nguyên tắc chống "đăng nhầm account" áp dụng ở PostQueueService).
     */
    private String resolvePersonalCookieString(SocialAccount groupAccount) {
        SocialAccount acc = resolvePersonalCookieAccount(groupAccount);
        return acc != null ? acc.getAccessToken() : null;
    }

    private SocialAccount resolvePersonalCookieAccount(SocialAccount groupAccount) {
        if (groupAccount.getPostingIdentityAccountId() != null) {
            SocialAccount identityAcc = socialAccountRepository.findById(groupAccount.getPostingIdentityAccountId()).orElse(null);
            if (identityAcc != null && identityAcc.getAccessToken() != null && identityAcc.getAccessToken().contains("c_user=")) {
                return identityAcc;
            }
        }
        if (groupAccount.getUser() == null || groupAccount.getUser().getId() == null) {
            return null;
        }

        List<SocialAccount> cookieAccounts = socialAccountRepository.findByUserId(groupAccount.getUser().getId()).stream()
                .filter(a -> a.getAccessToken() != null && a.getAccessToken().contains("c_user="))
                .filter(a -> !"EXPIRED".equalsIgnoreCase(a.getTokenStatus()))
                .toList();

        if (cookieAccounts.isEmpty()) {
            return null;
        }

        // Ưu tiên tài khoản cá nhân thật (FACEBOOK_PROFILE hoặc PERSONAL_PROFILE_COOKIE / PERSONAL_COOKIE)
        List<SocialAccount> realProfiles = cookieAccounts.stream()
                .filter(a -> "FACEBOOK_PROFILE".equalsIgnoreCase(a.getPlatform())
                        || "PERSONAL_PROFILE_COOKIE".equalsIgnoreCase(a.getAccountType())
                        || "PERSONAL_COOKIE".equalsIgnoreCase(a.getAccountType()))
                .toList();

        if (realProfiles.size() == 1) {
            return realProfiles.get(0);
        } else if (!realProfiles.isEmpty()) {
            String firstCUser = PostQueueService.extractCUserFromAccount(realProfiles.get(0));
            boolean allSame = firstCUser != null && realProfiles.stream()
                    .allMatch(a -> firstCUser.equals(PostQueueService.extractCUserFromAccount(a)));
            if (allSame) {
                return realProfiles.get(0);
            }
            // Nếu có nhiều Nick cá nhân khác nhau, chọn Nick đầu tiên thay vì trả về null
            return realProfiles.get(0);
        }

        // Nếu tất cả cookieAccounts có cùng c_user (ví dụ toàn bộ Group/Page kế thừa cùng 1 Via)
        String firstCUser = PostQueueService.extractCUserFromAccount(cookieAccounts.get(0));
        boolean allSame = firstCUser != null && cookieAccounts.stream()
                .allMatch(a -> firstCUser.equals(PostQueueService.extractCUserFromAccount(a)));
        if (allSame) {
            return cookieAccounts.get(0);
        }

        return !cookieAccounts.isEmpty() ? cookieAccounts.get(0) : null;
    }

    /**
     * Scan sức khỏe toàn bộ Group của 1 User
     */
    public List<Map<String, Object>> checkAllGroupsHealth(Long userId) {
        List<SocialAccount> groups = socialAccountRepository.findByUserId(userId).stream()
                .filter(a -> "FACEBOOK_GROUP".equals(a.getPlatform()))
                .toList();

        return groups.stream()
                .map(g -> {
                    Map<String, Object> res = new HashMap<>(checkGroupHealth(g.getId()));
                    res.put("socialAccountId", g.getId());
                    res.put("groupName", g.getPageName());
                    res.put("platformAccountId", g.getPlatformAccountId());
                    return res;
                })
                .toList();
    }

    /**
     * Khởi chạy tiến trình nền cho danh sách Fanpage/Nick tự động xin vào danh sách Group.
     * Chạy tuần tự từng cặp (Page × Group) với độ trễ 3.5s để hạn chế bị Facebook siết tần suất.
     */
    public Map<String, Object> startBatchJoinPagesToGroups(Long userId, List<Long> fanpageConnectionIds, List<String> groupPlatformIds) {
        BatchJoinJobState existing = batchJoinJobs.get(userId);
        if (existing != null && existing.running) {
            throw new IllegalStateException("Đang có tiến trình tự động vào nhóm đang chạy, vui lòng đợi xong hoặc bấm Dừng.");
        }

        List<SocialAccount> userAccounts = socialAccountRepository.findByUserId(userId);
        Map<Long, SocialAccount> byId = userAccounts.stream()
                .filter(a -> a.getId() != null)
                .collect(Collectors.toMap(SocialAccount::getId, Function.identity(), (a, b) -> a));

        List<SocialAccount> targetPages;
        if (fanpageConnectionIds != null && !fanpageConnectionIds.isEmpty()) {
            targetPages = fanpageConnectionIds.stream()
                    .map(byId::get)
                    .filter(Objects::nonNull)
                    .filter(a -> !"FACEBOOK_GROUP".equalsIgnoreCase(a.getPlatform()))
                    .toList();
        } else {
            targetPages = userAccounts.stream()
                    .filter(a -> !"FACEBOOK_GROUP".equalsIgnoreCase(a.getPlatform()))
                    .filter(a -> !"EXPIRED".equalsIgnoreCase(a.getTokenStatus()))
                    .filter(a -> !Boolean.TRUE.equals(a.getPaused()))
                    .toList();
        }

        Map<String, String> groupNamesById = new LinkedHashMap<>();
        for (SocialAccount acc : userAccounts) {
            if ("FACEBOOK_GROUP".equalsIgnoreCase(acc.getPlatform()) && acc.getPlatformAccountId() != null) {
                groupNamesById.putIfAbsent(acc.getPlatformAccountId().trim(), acc.getPageName());
            }
        }

        List<String> requestedGroups = (groupPlatformIds != null ? groupPlatformIds : List.<String>of()).stream()
                .filter(Objects::nonNull)
                .map(String::trim)
                .filter(s -> !s.isBlank())
                .distinct()
                .toList();
        final List<String> targetGroups = requestedGroups.isEmpty()
                ? new ArrayList<>(groupNamesById.keySet())
                : requestedGroups;

        record JoinTask(SocialAccount page, String cookie, String groupId, String groupName) {}
        List<JoinTask> tasks = new ArrayList<>();
        for (SocialAccount pageAcc : targetPages) {
            String cookie = resolveCookieForPageAccount(pageAcc, byId);
            if (cookie == null) {
                continue;
            }
            for (String gid : targetGroups) {
                tasks.add(new JoinTask(pageAcc, cookie, gid, groupNamesById.getOrDefault(gid, gid)));
            }
        }

        if (tasks.isEmpty()) {
            throw new IllegalArgumentException("Không có cặp Page × Group hợp lệ có Cookie c_user để tham gia.");
        }

        BatchJoinJobState state = new BatchJoinJobState(tasks.size());
        batchJoinJobs.put(userId, state);

        batchJoinExecutor.submit(() -> {
            log.info("🤝 [BatchJoin] Bắt đầu tự động cho {} Page vào {} Group ({} lượt) cho user {}",
                    targetPages.size(), targetGroups.size(), tasks.size(), userId);
            try {
                for (JoinTask task : tasks) {
                    if (state.stopRequested.get()) {
                        break;
                    }
                    state.currentPageName = task.page().getPageName();
                    state.currentGroupName = task.groupName();

                    Map<String, Object> itemResult = new LinkedHashMap<>();
                    itemResult.put("pageId", task.page().getId());
                    itemResult.put("pageName", task.page().getPageName());
                    itemResult.put("groupId", task.groupId());
                    itemResult.put("groupName", task.groupName());

                    try {
                        Map<String, Object> body = new HashMap<>();
                        body.put("cookieString", task.cookie());
                        body.put("targetGroupId", task.groupId());
                        body.put("pageName", task.page().getPageName());
                        if (task.page().getPlatformAccountId() != null) {
                            body.put("pageId", task.page().getPlatformAccountId());
                            body.put("targetFanpageId", task.page().getPlatformAccountId());
                        }

                        @SuppressWarnings("unchecked")
                        Map<String, Object> resp = WorkerRetryHelper.postWithConnectionRetry(
                                batchJoinRestTemplate,
                                LocalServices.WORKER_BASE + "/api/join-group",
                                body,
                                Map.class
                        );

                        boolean ok = resp != null && Boolean.TRUE.equals(resp.get("success"));
                        String status = resp != null && resp.get("status") != null
                                ? String.valueOf(resp.get("status"))
                                : (ok ? "REQUEST_SENT" : "FAILED");
                        String msg = resp != null && resp.get("message") != null
                                ? String.valueOf(resp.get("message"))
                                : (resp != null && resp.get("error") != null ? String.valueOf(resp.get("error")) : "");

                        if ("JOINED".equals(status)) {
                            state.joined++;
                        } else if ("ALREADY_MEMBER".equals(status)) {
                            state.alreadyMember++;
                        } else if ("REQUEST_SENT".equals(status) || "ALREADY_REQUESTED".equals(status)) {
                            state.requested++;
                        } else {
                            state.failed++;
                        }
                        itemResult.put("status", status);
                        itemResult.put("message", msg);
                    } catch (Exception ex) {
                        state.failed++;
                        itemResult.put("status", "FAILED");
                        itemResult.put("message", ex.getMessage());
                    }

                    state.completed++;
                    state.results.add(itemResult);

                    if (!state.stopRequested.get() && state.completed < state.total) {
                        try {
                            Thread.sleep(3500);
                        } catch (InterruptedException ie) {
                            Thread.currentThread().interrupt();
                            break;
                        }
                    }
                }
            } finally {
                state.running = false;
                state.finishedAt = LocalDateTime.now().toString();
                state.currentPageName = null;
                state.currentGroupName = null;
                log.info("🏁 [BatchJoin] Hoàn tất: {}/{} (vào ngay: {}, đã là TV: {}, đã gửi/chờ duyệt: {}, lỗi: {})",
                        state.completed, state.total, state.joined, state.alreadyMember, state.requested, state.failed);
            }
        });

        return getBatchJoinStatus(userId);
    }

    public Map<String, Object> getBatchJoinStatus(Long userId) {
        BatchJoinJobState state = batchJoinJobs.get(userId);
        if (state == null) {
            return Map.of("running", false, "total", 0, "completed", 0, "joined", 0,
                    "alreadyMember", 0, "requested", 0, "failed", 0, "results", List.of());
        }
        return state.toMap();
    }

    public Map<String, Object> stopBatchJoin(Long userId) {
        BatchJoinJobState state = batchJoinJobs.get(userId);
        if (state != null && state.running) {
            state.stopRequested.set(true);
        }
        return getBatchJoinStatus(userId);
    }

    private String resolveCookieForPageAccount(SocialAccount pageAcc, Map<Long, SocialAccount> byId) {
        if (pageAcc.getAccessToken() != null && pageAcc.getAccessToken().contains("c_user=")) {
            return pageAcc.getAccessToken();
        }
        if (pageAcc.getPostingIdentityAccountId() != null) {
            SocialAccount via = byId.get(pageAcc.getPostingIdentityAccountId());
            if (via != null && via.getAccessToken() != null && via.getAccessToken().contains("c_user=")) {
                return via.getAccessToken();
            }
        }
        return null;
    }

    private static class BatchJoinJobState {
        volatile boolean running = true;
        final AtomicBoolean stopRequested = new AtomicBoolean(false);
        final int total;
        volatile int completed = 0;
        volatile int joined = 0;
        volatile int alreadyMember = 0;
        volatile int requested = 0;
        volatile int failed = 0;
        volatile String currentPageName;
        volatile String currentGroupName;
        final String startedAt = LocalDateTime.now().toString();
        volatile String finishedAt;
        final List<Map<String, Object>> results = Collections.synchronizedList(new ArrayList<>());

        BatchJoinJobState(int total) {
            this.total = total;
        }

        Map<String, Object> toMap() {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("running", running);
            m.put("stopRequested", stopRequested.get());
            m.put("total", total);
            m.put("completed", completed);
            m.put("joined", joined);
            m.put("alreadyMember", alreadyMember);
            m.put("requested", requested);
            m.put("failed", failed);
            m.put("currentPageName", currentPageName);
            m.put("currentGroupName", currentGroupName);
            m.put("startedAt", startedAt);
            m.put("finishedAt", finishedAt);
            synchronized (results) {
                m.put("results", new ArrayList<>(results));
            }
            return m;
        }
    }
}
