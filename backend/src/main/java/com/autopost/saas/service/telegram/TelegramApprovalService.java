package com.autopost.saas.service.telegram;

import com.autopost.saas.entity.ContentLane;
import com.autopost.saas.entity.PostQueue;
import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.entity.ViralInboxItem;
import com.autopost.saas.entity.ViralSource;
import com.autopost.saas.repository.ContentLaneRepository;
import com.autopost.saas.repository.PostQueueRepository;
import com.autopost.saas.repository.ViralInboxItemRepository;
import com.autopost.saas.repository.ViralSourceRepository;
import com.autopost.saas.service.GeminiService;
import com.autopost.saas.service.InboxLiteCache;
import com.autopost.saas.service.PostQueueService;
import com.autopost.saas.service.telegram.TelegramApi.TelegramException;
import com.autopost.saas.util.TrendScore;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.PageRequest;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.client.HttpStatusCodeException;

import java.time.Duration;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;

import static com.autopost.saas.service.telegram.TelegramApi.button;
import static com.autopost.saas.service.telegram.TelegramApi.esc;
import static com.autopost.saas.service.telegram.TelegramApi.keyboard;
import static com.autopost.saas.service.telegram.TelegramText.shorten;

/**
 * Duyệt bài qua Telegram.
 * 1) Hàng đợi: bài PENDING chưa duyệt, sắp tới giờ (leadMinutes) → giữ lại PENDING_APPROVAL (scheduler chỉ đăng PENDING)
 *    và gửi lên các chat đã ghép nối với nút Duyệt / Bỏ / Sửa caption / Viết lại AI. Không ai duyệt thì bài nằm đó, không đăng.
 * 2) Bài hot Hộp bài: điểm "đang lên" (TrendScore) đạt ngưỡng → gửi xem trước với nút Duyệt (nối đuôi) / Sửa (bài nháp) / Bỏ.
 */
@Service
@Slf4j
public class TelegramApprovalService {

    static final Set<String> CALLBACKS = Set.of("ap", "aj", "ae", "aa", "al", "aall", "aok", "hq", "he", "hx");
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("HH:mm dd/MM");
    /** Mỗi lượt gửi tối đa bấy nhiêu thẻ duyệt riêng; còn lại gộp 1 tin "còn N bài — /duyet". */
    static final int MAX_CARDS_PER_TICK = 10;
    /** Bài vừa thêm (< 60s) chưa xét — tránh tranh với bước ghi approvedAt của bài tạo từ bot. */
    private static final long FRESH_POST_SECONDS = 60;
    /** "Đăng ngay": giờ hẹn ≈ lúc tạo → không giữ lại. */
    private static final long POST_NOW_GAP_SECONDS = 120;
    private static final long AWAIT_EDIT_MS = 10 * 60_000;
    private static final long HOT_MAX_AGE_HOURS = 24;
    private static final long HOT_LOOKBACK_HOURS = 72;
    private static final long MAX_PHOTO_BYTES = 9L * 1024 * 1024;
    private static final String KEY_HOT_SENT = TelegramConfigService.PREFIX + "hot_alerted";

    private final TelegramConfigService config;
    private final TelegramApi api;
    private final TelegramSupport support;
    private final TelegramComposer composer;
    private final PostQueueRepository postQueueRepository;
    private final PostQueueService postQueueService;
    private final ViralInboxItemRepository inboxRepository;
    private final ViralSourceRepository sourceRepository;
    private final ContentLaneRepository laneRepository;
    private final InboxLiteCache inboxLiteCache;
    private final GeminiService gemini;
    private final ObjectMapper json = new ObjectMapper();

    /** chatId → bài đang chờ caption mới. */
    private final Map<Long, long[]> awaitingEdit = new ConcurrentHashMap<>();
    /** Số liệu xu hướng đã đọc của bài Hộp bài: id → (độ dài payload, payload rút gọn) — khỏi parse lại payload mỗi 5 phút. */
    private final Map<Long, HotHead> hotHeads = new ConcurrentHashMap<>();

    record HotHead(int payloadLen, Map<String, Object> stats) {
    }

    public TelegramApprovalService(TelegramConfigService config, TelegramApi api, TelegramSupport support,
                                   TelegramComposer composer, PostQueueRepository postQueueRepository,
                                   PostQueueService postQueueService, ViralInboxItemRepository inboxRepository,
                                   ViralSourceRepository sourceRepository, ContentLaneRepository laneRepository,
                                   InboxLiteCache inboxLiteCache, GeminiService gemini) {
        this.config = config;
        this.api = api;
        this.support = support;
        this.composer = composer;
        this.postQueueRepository = postQueueRepository;
        this.postQueueService = postQueueService;
        this.inboxRepository = inboxRepository;
        this.sourceRepository = sourceRepository;
        this.laneRepository = laneRepository;
        this.inboxLiteCache = inboxLiteCache;
        this.gemini = gemini;
    }

    private String activeToken() {
        String token = config.token();
        return config.isEnabled() && token != null && !config.chats().isEmpty() ? token : null;
    }

    // ====================================================================== cài đặt (card Telegram bot)

    /** Cài đặt + danh sách Trang / nick Threads để chọn + số bài đang chờ duyệt. */
    public Map<String, Object> settingsView() {
        TelegramConfigService.ApprovalSettings s = config.approvalSettings();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("queueMode", s.queueMode());
        m.put("queuePages", s.queuePages());
        m.put("leadMinutes", s.leadMinutes());
        m.put("hotEnabled", s.hotEnabled());
        m.put("hotLevel", s.hotLevel());
        m.put("hotMaxPerHour", s.hotMaxPerHour());
        m.put("pendingCount", postQueueRepository.countByStatus("PENDING_APPROVAL"));
        m.put("hasChats", !config.chats().isEmpty());
        var user = support.botUser();
        List<Map<String, Object>> pages = new ArrayList<>();
        for (SocialAccount a : support.postingPages(user)) pages.add(Map.of("id", a.getId(), "name", TelegramSupport.label(a), "kind", "PAGE"));
        for (SocialAccount a : support.threadsAccounts(user)) pages.add(Map.of("id", a.getId(), "name", TelegramSupport.label(a), "kind", "THREADS"));
        m.put("pages", pages);
        return m;
    }

    @SuppressWarnings("unchecked")
    public Map<String, Object> saveSettings(Map<String, Object> body) {
        TelegramConfigService.ApprovalSettings cur = config.approvalSettings();
        List<Long> pages = cur.queuePages();
        if (body.get("queuePages") instanceof List<?> l) {
            pages = new ArrayList<>();
            for (Object o : l) {
                long v = TelegramSupport.num(o);
                if (v > 0) pages.add(v);
            }
        }
        config.setApprovalSettings(new TelegramConfigService.ApprovalSettings(
                body.get("queueMode") instanceof String q ? q : cur.queueMode(),
                pages,
                body.get("leadMinutes") != null ? (int) TelegramSupport.num(body.get("leadMinutes")) : cur.leadMinutes(),
                body.get("hotEnabled") instanceof Boolean b ? b : cur.hotEnabled(),
                body.get("hotLevel") instanceof String h ? h : cur.hotLevel(),
                body.get("hotMaxPerHour") != null ? (int) TelegramSupport.num(body.get("hotMaxPerHour")) : cur.hotMaxPerHour()));
        log.info("[Telegram] Cài đặt duyệt bài: {}", config.approvalSettings());
        return settingsView();
    }

    // ====================================================================== 1) giữ bài hàng đợi chờ duyệt

    @Scheduled(fixedDelay = 60_000, initialDelay = 45_000)
    public void holdDuePosts() {
        try {
            String token = activeToken();
            if (token == null) return; // không có ai để duyệt → không giữ bài (giữ lại thì bài kẹt mãi)
            TelegramConfigService.ApprovalSettings s = config.approvalSettings();
            if (!s.queueOn()) return;
            LocalDateTime now = LocalDateTime.now();
            List<PostQueue> candidates = postQueueRepository.findApprovalCandidates(
                    now.plusMinutes(s.leadMinutes()), now.minusSeconds(FRESH_POST_SECONDS), PageRequest.of(0, 300));
            List<PostQueue> held = new ArrayList<>();
            for (PostQueue p : candidates) {
                if (!needsApproval(p, s)) continue;
                if (postQueueRepository.holdForApproval(p.getId(), now) == 1) {
                    p.setStatus("PENDING_APPROVAL");
                    held.add(p);
                }
            }
            if (held.isEmpty()) return;
            log.info("[Telegram] Giữ {} bài chờ duyệt: {}", held.size(), held.stream().map(PostQueue::getId).toList());
            sendCards(token, held);
        } catch (Exception e) {
            log.warn("[Telegram] Giữ bài chờ duyệt lỗi: {}", e.getMessage());
        }
    }

    static boolean needsApproval(PostQueue p, TelegramConfigService.ApprovalSettings s) {
        if (!s.appliesTo(TelegramText.connectionIdOf(p.getTargetFanpageId()))) return false;
        // "Đăng ngay" (giờ hẹn sát lúc tạo) không giữ lại — người dùng vừa bấm đăng tức thì
        return p.getCreatedAt() == null || p.getScheduledAt() == null
                || Duration.between(p.getCreatedAt(), p.getScheduledAt()).getSeconds() >= POST_NOW_GAP_SECONDS;
    }

    private void sendCards(String token, List<PostQueue> posts) {
        Map<Long, String> names = support.accountNames(support.botUser());
        List<PostQueue> cards = posts.stream().limit(MAX_CARDS_PER_TICK).toList();
        int rest = posts.size() - cards.size();
        for (TelegramConfigService.ChatEntry c : config.chats()) {
            for (PostQueue p : cards) sendCard(token, c.id(), p, names);
            if (rest > 0) {
                safeSend(token, c.id(), "Còn <b>" + rest + "</b> bài nữa đang chờ duyệt (chưa duyệt thì không đăng). Gõ /duyet để xem hết.",
                        keyboard(List.of(List.of(button("Xem bài chờ duyệt", "al")))));
            }
        }
    }

    void sendCard(String token, long chatId, PostQueue p, Map<Long, String> names) {
        String caption = cardText(p, names, "Chờ duyệt");
        Object markup = cardButtons(p.getId());
        String image = firstImage(p.getMediaUrls());
        if (image != null) {
            try {
                TelegramSupport.Fetched f = support.fetchMedia(absolute(image), MAX_PHOTO_BYTES);
                if (f.contentType() == null || f.contentType().startsWith("image")) {
                    api.sendPhotoId(token, chatId, f.data(), "post" + p.getId() + ".jpg", caption, markup);
                    return;
                }
            } catch (Exception e) {
                log.debug("[Telegram] Không gửi được ảnh bài #{}: {}", p.getId(), e.getMessage());
            }
        }
        safeSend(token, chatId, caption, markup);
    }

    static String cardText(PostQueue p, Map<Long, String> names, String head) {
        StringBuilder sb = new StringBuilder("<b>").append(head).append(" #").append(p.getId()).append("</b> · ")
                .append(esc(shorten(TelegramBotService.pageOf(p, names), 40)));
        if (p.getTargetGroupNames() != null && !p.getTargetGroupNames().isBlank()) sb.append(" + nhóm");
        sb.append("\nGiờ đăng: <code>").append(p.getScheduledAt() != null ? p.getScheduledAt().format(TIME) : "--:--").append("</code>");
        String text = p.getContent() != null && !p.getContent().isBlank() ? p.getContent() : p.getTitle();
        if (text != null && !text.isBlank()) sb.append("\n<blockquote>").append(esc(shorten(text, 600))).append("</blockquote>");
        else sb.append("\n<i>(chưa có caption — nội dung lấy từ link lúc đăng)</i>");
        if (p.getOriginalUrl() != null && p.getOriginalUrl().startsWith("http")) {
            sb.append("\n<a href=\"").append(esc(p.getOriginalUrl()).replace("\"", "&quot;")).append("\">Link gốc</a>");
        }
        return sb.toString();
    }

    static Object cardButtons(long id) {
        return keyboard(List.of(
                List.of(button("Duyệt", "ap:" + id), button("Bỏ", "aj:" + id)),
                List.of(button("Sửa caption", "ae:" + id), button("Viết lại AI", "aa:" + id))));
    }

    /** "a,b" / "[\"a\",\"b\"]" → ảnh đầu tiên (bỏ video). */
    static String firstImage(String mediaUrls) {
        if (mediaUrls == null || mediaUrls.isBlank()) return null;
        for (String raw : mediaUrls.replace("[", "").replace("]", "").split(",")) {
            String u = raw.trim().replace("\"", "");
            if (u.isEmpty() || TelegramComposer.isVideoUrl(u)) continue;
            return u;
        }
        return null;
    }

    private String absolute(String url) {
        return url.startsWith("/") ? "http://localhost:" + support.serverPort() + url : url;
    }

    // ====================================================================== /duyet

    void sendPendingList(String token, long chatId, Long editMessageId) {
        long total = postQueueRepository.countByStatus("PENDING_APPROVAL");
        List<PostQueue> list = postQueueRepository.findByStatusOrderByScheduledAtAscIdAsc("PENDING_APPROVAL", PageRequest.of(0, 15));
        String text;
        Object markup = null;
        if (total == 0) {
            text = "Không có bài nào đang chờ duyệt.";
        } else {
            Map<Long, String> names = support.accountNames(support.botUser());
            StringBuilder sb = new StringBuilder("<b>Bài chờ duyệt: ").append(total).append("</b>");
            if (total > list.size()) sb.append(" (hiện ").append(list.size()).append(" bài sớm nhất)");
            sb.append('\n');
            List<List<Map<String, Object>>> rows = new ArrayList<>();
            for (PostQueue p : list) {
                sb.append("\n<code>").append(p.getScheduledAt() != null ? p.getScheduledAt().format(TIME) : "--:--").append("</code> #")
                        .append(p.getId()).append(' ').append(esc(shorten(TelegramBotService.pageOf(p, names), 20))).append(" · ")
                        .append(esc(shorten(TelegramBotService.titleOf(p), 45)));
                rows.add(List.of(button("Xem #" + p.getId(), "ae:" + p.getId() + ":v"), button("Duyệt #" + p.getId(), "ap:" + p.getId()),
                        button("Bỏ #" + p.getId(), "aj:" + p.getId())));
            }
            rows.add(List.of(button("Duyệt hết " + total + " bài", "aall"), button("Làm mới", "al")));
            text = sb.toString();
            markup = keyboard(rows);
        }
        if (editMessageId != null) {
            try {
                api.editMessage(token, chatId, editMessageId, text, markup);
                return;
            } catch (TelegramException e) {
                log.debug("[Telegram] sửa danh sách duyệt: {}", e.getMessage());
            }
        }
        safeSend(token, chatId, text, markup);
    }

    // ====================================================================== nút bấm

    /** Trả toast. mediaMsg = tin có ảnh (sửa bằng editCaption). */
    String onCallback(String token, long chatId, long messageId, boolean mediaMsg, String[] p) {
        return switch (p[0]) {
            case "ap" -> approve(token, chatId, messageId, mediaMsg, Long.parseLong(p[1]));
            case "aj" -> reject(token, chatId, messageId, mediaMsg, Long.parseLong(p[1]));
            case "ae" -> {
                long id = Long.parseLong(p[1]);
                if (p.length > 2 && "v".equals(p[2])) { // "Xem" trong /duyet → gửi thẻ đầy đủ
                    PostQueue post = postQueueRepository.findById(id).orElse(null);
                    if (post == null || !"PENDING_APPROVAL".equals(post.getStatus())) yield "Bài #" + id + " không còn chờ duyệt";
                    sendCard(token, chatId, post, support.accountNames(support.botUser()));
                    yield null;
                }
                yield askCaption(token, chatId, id);
            }
            case "aa" -> rewrite(token, chatId, Long.parseLong(p[1]));
            case "al" -> {
                sendPendingList(token, chatId, mediaMsg ? null : messageId);
                yield null;
            }
            case "aall" -> {
                long n = postQueueRepository.countByStatus("PENDING_APPROVAL");
                if (n == 0) yield "Không còn bài nào chờ duyệt";
                safeSend(token, chatId, "Duyệt hết <b>" + n + "</b> bài đang chờ? Bài sẽ đăng theo giờ đã hẹn (giờ đã qua thì đăng ngay).",
                        keyboard(List.of(List.of(button("Duyệt hết " + n + " bài", "aok"), button("Thôi", "al")))));
                yield null;
            }
            case "aok" -> {
                int n = approveAll();
                editAny(token, chatId, messageId, mediaMsg, "<b>Đã duyệt " + n + " bài.</b> Bài đăng theo giờ đã hẹn.", null);
                yield "Đã duyệt " + n + " bài";
            }
            case "hq" -> queueHot(token, chatId, messageId, mediaMsg, Long.parseLong(p[1]));
            case "he" -> editHot(token, chatId, messageId, mediaMsg, Long.parseLong(p[1]));
            case "hx" -> dismissHot(token, chatId, messageId, mediaMsg, Long.parseLong(p[1]));
            default -> "Nút không còn hiệu lực";
        };
    }

    private String approve(String token, long chatId, long messageId, boolean mediaMsg, long id) {
        PostQueue post = postQueueRepository.findById(id).orElse(null);
        if (post == null) {
            editAny(token, chatId, messageId, mediaMsg, "Bài #" + id + " không còn.", null);
            return null;
        }
        if (!"PENDING_APPROVAL".equals(post.getStatus())) return "Bài #" + id + " đang " + post.getStatus() + " — không cần duyệt";
        PostQueue ok = postQueueService.approvePending(id);
        config.watch(List.of(id), chatId);
        Map<Long, String> names = support.accountNames(support.botUser());
        editAny(token, chatId, messageId, mediaMsg, cardText(ok, names, "Đã duyệt") + "\n<i>Bot sẽ nhắn khi bài đăng xong hoặc lỗi.</i>", null);
        log.info("[Telegram] chat {} duyệt bài #{}", chatId, id);
        return "Đã duyệt #" + id;
    }

    private String reject(String token, long chatId, long messageId, boolean mediaMsg, long id) {
        PostQueue post = postQueueRepository.findById(id).orElse(null);
        if (post == null) {
            editAny(token, chatId, messageId, mediaMsg, "Bài #" + id + " không còn.", null);
            return null;
        }
        if (!"PENDING_APPROVAL".equals(post.getStatus())) return "Bài #" + id + " đang " + post.getStatus() + " — không bỏ được ở đây";
        postQueueService.rejectPending(id);
        editAny(token, chatId, messageId, mediaMsg, "<b>Đã bỏ #" + id + "</b> · " + esc(shorten(TelegramBotService.titleOf(post), 80))
                + "\n<i>Bài chuyển sang Đã huỷ, không đăng.</i>", null);
        log.info("[Telegram] chat {} bỏ bài #{}", chatId, id);
        return "Đã bỏ #" + id;
    }

    int approveAll() {
        int n = 0;
        for (PostQueue p : postQueueRepository.findByStatusOrderByScheduledAtAscIdAsc("PENDING_APPROVAL", PageRequest.of(0, 1000))) {
            try {
                postQueueService.approvePending(p.getId());
                n++;
            } catch (Exception e) {
                log.debug("[Telegram] duyệt #{}: {}", p.getId(), e.getMessage());
            }
        }
        log.info("[Telegram] Duyệt hết {} bài", n);
        return n;
    }

    // ---- sửa caption / AI ----

    private String askCaption(String token, long chatId, long id) {
        PostQueue post = postQueueRepository.findById(id).orElse(null);
        if (post == null || !editable(post)) return "Bài #" + id + " không còn sửa được";
        awaitingEdit.put(chatId, new long[]{id, System.currentTimeMillis()});
        safeSend(token, chatId, "Gửi caption mới cho bài <b>#" + id + "</b> (gõ /huy để thôi).", null);
        return null;
    }

    boolean awaitingCaption(long chatId) {
        long[] st = awaitingEdit.get(chatId);
        if (st == null) return false;
        if (System.currentTimeMillis() - st[1] > AWAIT_EDIT_MS) {
            awaitingEdit.remove(chatId);
            return false;
        }
        return true;
    }

    boolean cancelEdit(long chatId) {
        return awaitingEdit.remove(chatId) != null;
    }

    void setCaption(String token, long chatId, String text) {
        long[] st = awaitingEdit.remove(chatId);
        if (st == null) return;
        PostQueue post = postQueueRepository.findById(st[0]).orElse(null);
        if (post == null || !editable(post)) {
            safeSend(token, chatId, "Bài #" + st[0] + " đã đăng / bị huỷ — không sửa được nữa.", null);
            return;
        }
        PostQueue saved = postQueueService.updateContent(post.getId(), text.trim());
        safeSend(token, chatId, "Đã sửa caption bài #" + post.getId() + ".", null);
        sendCard(token, chatId, saved, support.accountNames(support.botUser()));
    }

    private String rewrite(String token, long chatId, long id) {
        PostQueue post = postQueueRepository.findById(id).orElse(null);
        if (post == null || !editable(post)) return "Bài #" + id + " không còn sửa được";
        String source = post.getContent() != null && !post.getContent().isBlank() ? post.getContent() : post.getTitle();
        if (source == null || source.isBlank()) return "Bài chưa có caption để viết lại";
        support.jobs.submit(() -> {
            try {
                String rewritten = gemini.rewriteCaption(source);
                PostQueue fresh = postQueueRepository.findById(id).orElse(null);
                if (fresh == null || !editable(fresh)) return;
                PostQueue saved = postQueueService.updateContent(id, rewritten.trim());
                safeSend(token, chatId, "AI đã viết lại caption bài #" + id + ":", null);
                sendCard(token, chatId, saved, support.accountNames(support.botUser()));
            } catch (Exception e) {
                log.warn("[Telegram] AI viết lại #{} lỗi: {}", id, e.getMessage());
                safeSend(token, chatId, "AI không viết lại được: " + esc(shorten(e.getMessage(), 200)), null);
            }
        });
        return "Đang viết lại bằng AI…";
    }

    private static boolean editable(PostQueue p) {
        return "PENDING_APPROVAL".equals(p.getStatus()) || "PENDING".equals(p.getStatus());
    }

    // ====================================================================== 2) bài hot Hộp bài

    @Scheduled(fixedDelay = 5 * 60_000, initialDelay = 90_000)
    public void alertHotInbox() {
        try {
            String token = activeToken();
            if (token == null) return;
            TelegramConfigService.ApprovalSettings s = config.approvalSettings();
            if (!s.hotEnabled()) return;
            long now = System.currentTimeMillis();
            Map<Long, Long> sent = hotSent(now);
            long lastHour = sent.values().stream().filter(t -> now - t < 3600_000).count();
            int room = (int) Math.max(0, s.hotMaxPerHour() - lastHour);
            if (room == 0) return;
            List<Hot> hot = findHot(s, sent.keySet(), now);
            if (hot.isEmpty()) return;
            List<Hot> pick = hot.stream().limit(room).toList();
            for (Hot h : pick) sent.put(h.item.getId(), now);
            writeHotSent(sent);
            log.info("[Telegram] Gửi {} bài hot Hộp bài: {}", pick.size(), pick.stream().map(h -> h.item.getId()).toList());
            for (TelegramConfigService.ChatEntry c : config.chats()) {
                for (Hot h : pick) sendHotCard(token, c.id(), h);
            }
        } catch (Exception e) {
            log.warn("[Telegram] Gửi bài hot lỗi: {}", e.getMessage());
        }
    }

    record Hot(ViralInboxItem item, Map<String, Object> payload, TrendScore.Trend trend) {
    }

    /** Bài NEW trong 72 giờ, đạt ngưỡng, chưa gửi; điểm cao trước. Chỉ parse payload của bài mới / đổi độ dài. */
    List<Hot> findHot(TelegramConfigService.ApprovalSettings s, Set<Long> alreadySent, long now) {
        List<Object[]> heads = inboxRepository.findLiteHeads("NEW", LocalDateTime.now().minusHours(HOT_LOOKBACK_HOURS));
        Set<Long> alive = new HashSet<>();
        List<Long> toLoad = new ArrayList<>();
        for (Object[] h : heads) {
            Long id = ((Number) h[0]).longValue();
            int len = h[5] instanceof Number n ? n.intValue() : -1;
            alive.add(id);
            HotHead cached = hotHeads.get(id);
            if (cached == null || cached.payloadLen != len) toLoad.add(id);
        }
        hotHeads.keySet().retainAll(alive);
        for (int i = 0; i < toLoad.size(); i += 500) {
            for (ViralInboxItem it : inboxRepository.findAllById(toLoad.subList(i, Math.min(toLoad.size(), i + 500)))) {
                hotHeads.put(it.getId(), new HotHead(it.getPayload() == null ? -1 : it.getPayload().length(), statsOf(it.getPayload())));
            }
        }
        TrendScore.Level min = "RISING".equals(s.hotLevel()) ? TrendScore.Level.RISING : TrendScore.Level.HOT;
        List<Map.Entry<Long, TrendScore.Trend>> ranked = new ArrayList<>();
        for (Long id : alive) {
            if (alreadySent.contains(id)) continue;
            HotHead h = hotHeads.get(id);
            if (h == null || h.stats.isEmpty() || Boolean.TRUE.equals(h.stats.get("fromTelegram"))) continue;
            TrendScore.Trend t = TrendScore.compute(h.stats, now);
            if (t == null || t.ageHours() > HOT_MAX_AGE_HOURS) continue;
            boolean pass = t.level() == TrendScore.Level.HOT || (min == TrendScore.Level.RISING && t.level() == TrendScore.Level.RISING);
            if (pass) ranked.add(Map.entry(id, t));
        }
        ranked.sort((a, b) -> Long.compare(b.getValue().score(), a.getValue().score()));
        List<Hot> out = new ArrayList<>();
        for (Map.Entry<Long, TrendScore.Trend> e : ranked.stream().limit(30).toList()) {
            inboxRepository.findById(e.getKey()).ifPresent(it -> {
                if ("NEW".equals(it.getStatus())) out.add(new Hot(it, parse(it.getPayload()), e.getValue()));
            });
        }
        return out;
    }

    private static final Set<String> STAT_KEYS = Set.of("reactions", "comments", "shares", "views", "postedUtime", "postedAt",
            "publishedAt", "postedTime", "postedTimeLabel", "dateText", "statsAt", "fromTelegram");

    private Map<String, Object> statsOf(String payload) {
        Map<String, Object> p = parse(payload);
        Map<String, Object> out = new HashMap<>();
        for (String k : STAT_KEYS) if (p.get(k) != null) out.put(k, p.get(k));
        return out;
    }

    private Map<String, Object> parse(String payload) {
        if (payload == null || payload.isBlank()) return new HashMap<>();
        try {
            return json.readValue(payload, new TypeReference<HashMap<String, Object>>() {
            });
        } catch (Exception e) {
            return new HashMap<>();
        }
    }

    private void sendHotCard(String token, long chatId, Hot h) {
        Map<String, Object> p = h.payload;
        String url = h.item.getPostUrl();
        StringBuilder sb = new StringBuilder("<b>").append(esc(h.trend.label())).append("</b> · ")
                .append(esc(shorten(h.item.getSourceName(), 40)));
        Long laneId = laneIdOf(h.item);
        String laneName = laneId != null ? laneRepository.findById(laneId).map(ContentLane::getName).orElse(null) : null;
        if (laneName != null) sb.append(" · ").append(esc(laneName));
        sb.append("\n<i>").append(esc(h.trend.detail())).append(" · ").append(statsLine(p)).append("</i>");
        String caption = str(p.get("caption"), str(p.get("title"), str(p.get("content"), "")));
        if (!caption.isBlank()) sb.append("\n<blockquote>").append(esc(shorten(caption, 550))).append("</blockquote>");
        sb.append("\n<a href=\"").append(esc(url).replace("\"", "&quot;")).append("\">Link gốc</a>");

        HotTarget target = hotTarget(h.item);
        List<List<Map<String, Object>>> rows = new ArrayList<>();
        if (target != null) rows.add(List.of(button(shorten("Duyệt → " + target.label, 40), "hq:" + h.item.getId())));
        rows.add(List.of(button(target != null ? "Sửa / chọn Trang" : "Duyệt (chọn Trang)", "he:" + h.item.getId()),
                button("Bỏ", "hx:" + h.item.getId())));
        Object markup = keyboard(rows);

        String cover = str(p.get("previewCover"), null);
        if (cover == null && p.get("images") instanceof List<?> imgs && !imgs.isEmpty()) cover = String.valueOf(imgs.get(0));
        if (cover != null && !cover.isBlank()) {
            try {
                TelegramSupport.Fetched f = support.fetchMedia(absolute(cover), MAX_PHOTO_BYTES);
                if (f.contentType() == null || f.contentType().isBlank() || f.contentType().startsWith("image")) {
                    api.sendPhotoId(token, chatId, f.data(), "hot" + h.item.getId() + ".jpg", sb.toString(), markup);
                    return;
                }
            } catch (Exception e) {
                log.debug("[Telegram] Không gửi được ảnh bài hot {}: {}", h.item.getId(), e.getMessage());
            }
        }
        safeSend(token, chatId, sb.toString(), markup);
    }

    private static String statsLine(Map<String, Object> p) {
        List<String> parts = new ArrayList<>();
        addStat(parts, p.get("reactions"), "thích");
        addStat(parts, p.get("comments"), "bình luận");
        addStat(parts, p.get("shares"), "chia sẻ");
        addStat(parts, p.get("views"), "xem");
        return String.join(" · ", parts);
    }

    private static void addStat(List<String> parts, Object v, String label) {
        long n = Math.round(TrendScore.number(v));
        if (n > 0) parts.add(TelegramBotService.compactNumber(n) + " " + label);
    }

    record HotTarget(List<String> targets, String label) {
    }

    /** Trang để "Duyệt" bài hot: Trang mặc định của tuyến; không có thì các Trang chọn lần trước trong bot; không có nữa → null. */
    HotTarget hotTarget(ViralInboxItem item) {
        Long laneId = laneIdOf(item);
        if (laneId != null) {
            ContentLane lane = laneRepository.findById(laneId).orElse(null);
            if (lane != null && lane.getTargetFanpageId() != null && !lane.getTargetFanpageId().isBlank()) {
                String name = lane.getTargetFanpageName() != null ? lane.getTargetFanpageName() : "Trang của tuyến";
                return new HotTarget(List.of(lane.getTargetFanpageId()), name);
            }
        }
        List<Long> ids = config.defaultPages();
        if (ids.isEmpty()) return null;
        Map<Long, SocialAccount> pages = support.postingPages(support.botUser()).stream()
                .collect(Collectors.toMap(SocialAccount::getId, a -> a, (a, b) -> a));
        List<SocialAccount> chosen = ids.stream().map(pages::get).filter(Objects::nonNull).toList();
        if (chosen.isEmpty()) return null;
        String label = chosen.size() == 1 ? TelegramSupport.label(chosen.get(0)) : chosen.size() + " Trang";
        return new HotTarget(chosen.stream().map(TelegramSupport::targetValue).toList(), label);
    }

    private Long laneIdOf(ViralInboxItem item) {
        if (item.getSourceId() == null) return null;
        return sourceRepository.findById(item.getSourceId()).map(ViralSource::getLaneId).orElse(null);
    }

    private String queueHot(String token, long chatId, long messageId, boolean mediaMsg, long itemId) {
        ViralInboxItem item = inboxRepository.findById(itemId).orElse(null);
        if (item == null) return "Bài không còn trong Hộp bài";
        if (!"NEW".equals(item.getStatus())) return "Bài này đã " + ("QUEUED".equals(item.getStatus()) ? "vào hàng đợi" : "bỏ qua") + " rồi";
        HotTarget target = hotTarget(item);
        if (target == null) return editHot(token, chatId, messageId, mediaMsg, itemId);
        Map<String, Object> p = parse(item.getPayload());
        String caption = str(p.get("caption"), null);
        boolean video = "VIDEO".equalsIgnoreCase(str(p.get("mediaType"), ""));
        String media = null;
        if (!video) {
            List<String> imgs = new ArrayList<>();
            if (p.get("images") instanceof List<?> l) l.forEach(o -> imgs.add(absolute(String.valueOf(o))));
            else if (p.get("previewCover") != null) imgs.add(absolute(String.valueOf(p.get("previewCover"))));
            media = imgs.isEmpty() ? null : String.join(",", imgs);
        }
        List<Object> urls = new ArrayList<>(), captions = new ArrayList<>(), medias = new ArrayList<>(), targets = new ArrayList<>();
        for (String t : target.targets) {
            urls.add(item.getPostUrl());
            captions.add(caption);
            medias.add(media);
            targets.add(t);
        }
        Map<String, Object> body = new HashMap<>();
        body.put("urls", urls);
        body.put("customCaptions", captions);
        body.put("customMediaUrls", medias);
        body.put("targetFanpageIds", targets);
        body.put("targetFanpageId", targets.get(0));
        body.put("scheduleMode", "QUEUE");
        editAny(token, chatId, messageId, mediaMsg, "Đang đưa bài vào hàng đợi → <b>" + esc(target.label) + "</b>…", null);
        support.jobs.submit(() -> {
            try {
                Map<String, Object> res = support.postLocal("/api/queue/add-from-urls", body);
                if (res == null || Boolean.FALSE.equals(res.get("success"))) {
                    safeSend(token, chatId, "Không thêm được: " + esc(res != null ? String.valueOf(res.get("message")) : "phản hồi rỗng"), null);
                    return;
                }
                List<Long> ids = new ArrayList<>();
                if (res.get("items") instanceof List<?> list) {
                    for (Object o : list) if (o instanceof Map<?, ?> m && m.get("id") != null) ids.add(TelegramSupport.num(m.get("id")));
                }
                if (!ids.isEmpty()) postQueueRepository.markApproved(ids, LocalDateTime.now());
                markInbox(itemId, "QUEUED");
                config.watch(ids, chatId);
                List<PostQueue> created = new ArrayList<>(postQueueRepository.findAllById(ids));
                created.sort(Comparator.comparing(PostQueue::getScheduledAt, Comparator.nullsLast(Comparator.naturalOrder())));
                StringBuilder sb = new StringBuilder("<b>Đã duyệt bài hot</b> → ").append(esc(target.label)).append('\n');
                for (PostQueue q : created) {
                    sb.append("<code>").append(q.getScheduledAt() != null ? q.getScheduledAt().format(TIME) : "--:--").append("</code> #")
                            .append(q.getId()).append(' ').append(esc(shorten(TelegramBotService.titleOf(q), 50))).append('\n');
                }
                sb.append("Bot sẽ nhắn khi bài đăng xong hoặc lỗi.");
                safeSend(token, chatId, sb.toString(), null);
            } catch (HttpStatusCodeException e) {
                safeSend(token, chatId, "Không thêm được: " + esc(shorten(TelegramSupport.errorMessageOf(e), 300)), null);
            } catch (Exception e) {
                safeSend(token, chatId, "Không thêm được: " + esc(shorten(e.getMessage(), 300)), null);
            }
        });
        return "Đang đưa vào hàng đợi…";
    }

    private String editHot(String token, long chatId, long messageId, boolean mediaMsg, long itemId) {
        ViralInboxItem item = inboxRepository.findById(itemId).orElse(null);
        if (item == null) return "Bài không còn trong Hộp bài";
        editAny(token, chatId, messageId, mediaMsg, "<b>Đã mở bài nháp</b> — xem trước, sửa caption, chọn Trang rồi bấm Đăng ngay / Nối đuôi ở bảng bên dưới.", null);
        composer.addLinks(token, chatId, List.of(item.getPostUrl()));
        return null;
    }

    private String dismissHot(String token, long chatId, long messageId, boolean mediaMsg, long itemId) {
        ViralInboxItem item = inboxRepository.findById(itemId).orElse(null);
        if (item == null) return "Bài không còn trong Hộp bài";
        markInbox(itemId, "DISMISSED");
        editAny(token, chatId, messageId, mediaMsg, "<b>Đã bỏ qua</b> · " + esc(shorten(item.getSourceName(), 40)), null);
        return "Đã bỏ qua";
    }

    private void markInbox(long itemId, String status) {
        inboxRepository.findById(itemId).ifPresent(it -> {
            it.setStatus(status);
            inboxRepository.save(it);
            inboxLiteCache.invalidate(it.getId());
        });
    }

    // ---- bài hot đã gửi (lưu trong app_settings để khởi động lại không gửi trùng) ----

    private Map<Long, Long> hotSent(long now) {
        String v = config.read(KEY_HOT_SENT);
        Map<Long, Long> m = new HashMap<>();
        if (v != null) {
            try {
                m = json.readValue(v, new TypeReference<HashMap<Long, Long>>() {
                });
            } catch (Exception e) {
                log.debug("[Telegram] hot_alerted hỏng: {}", e.getMessage());
            }
        }
        m.values().removeIf(t -> now - t > (HOT_LOOKBACK_HOURS + 24) * 3600_000L);
        return m;
    }

    private void writeHotSent(Map<Long, Long> m) {
        try {
            config.write(KEY_HOT_SENT, json.writeValueAsString(m));
        } catch (Exception e) {
            log.warn("[Telegram] Không ghi được hot_alerted: {}", e.getMessage());
        }
    }

    // ---- tiện ích ----

    private void editAny(String token, long chatId, long messageId, boolean mediaMsg, String html, Object markup) {
        try {
            if (mediaMsg) api.editCaption(token, chatId, messageId, html, markup);
            else api.editMessage(token, chatId, messageId, html, markup);
        } catch (TelegramException e) {
            log.debug("[Telegram] sửa tin {}: {}", messageId, e.getMessage());
        }
    }

    private void safeSend(String token, long chatId, String html, Object markup) {
        try {
            api.sendMessage(token, chatId, html, markup);
        } catch (TelegramException e) {
            log.warn("[Telegram] Không gửi được tới {}: {}", chatId, e.getMessage());
        }
    }

    private static String str(Object o, String fallback) {
        return o instanceof String s && !s.isBlank() ? s : fallback;
    }
}
