package com.autopost.saas.controller;

import com.autopost.saas.entity.ViralInboxItem;
import com.autopost.saas.entity.ViralSource;
import com.autopost.saas.repository.ViralInboxItemRepository;
import com.autopost.saas.repository.ViralSourceRepository;
import com.autopost.saas.service.RedditService;
import com.autopost.saas.service.RssFeedService;
import com.autopost.saas.service.ViralSourceScanService;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.*;

/** Kho Nguồn Mục Tiêu + hộp bài mới do bộ quét tự động tìm được (trang Săn bài Viral). */
@RestController
@RequestMapping("/api/viral-sources")
@CrossOrigin(originPatterns = "*")
@RequiredArgsConstructor
@Slf4j
public class ViralSourceController {

    private final ViralSourceRepository sourceRepository;
    private final ViralInboxItemRepository inboxRepository;
    private final ViralSourceScanService scanService;
    private final RedditService redditService;
    private final RssFeedService rssFeedService;
    private final com.autopost.saas.service.GoogleTrendsService googleTrendsService;
    private final com.autopost.saas.service.GeminiService geminiService;

    /** "Đang hot trên Google" — từ khoá người Việt đang tìm nhiều nhất + bài báo đi kèm + nhãn Mới nổi / Đang lên. */
    @GetMapping("/google-trends")
    public ResponseEntity<?> googleTrends() {
        try {
            return ResponseEntity.ok(Map.of("success", true, "items", googleTrendsService.trends()));
        } catch (Exception e) {
            return ResponseEntity.ok(Map.of("success", false, "error", "Không đọc được Google Trends: " + e.getMessage(), "items", List.of()));
        }
    }
    private final com.autopost.saas.repository.SocialAccountRepository socialAccountRepository;
    private final com.autopost.saas.repository.FacebookPageAccessRepository pageAccessRepository;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @GetMapping
    public List<ViralSource> list() {
        return sourceRepository.findAllByOrderByCreatedAtDesc();
    }

    /** Thêm hoặc cập nhật nguồn (khớp theo url). */
    @PostMapping
    public ResponseEntity<?> upsert(@RequestBody Map<String, Object> body) {
        String type0 = str(body.get("type"));
        // Tin theo từ khoá (mọi báo): chỉ cần từ khoá
        if ("NEWS_SEARCH".equals(type0) && str(body.get("keyword")) != null) {
            String kw = str(body.get("keyword"));
            body = new HashMap<>(body);
            body.put("url", RssFeedService.newsSearchUrl(kw));
            if (str(body.get("name")) == null) body.put("name", "Tin: " + kw);
            if (body.get("description") == null) body.put("description", "Tin mọi báo theo từ khoá");
        }
        // Threads: "@tên", link threads.net/threads.com/@tên, hoặc từ khoá tìm kiếm
        if ("THREADS".equals(type0)) {
            String raw = str(body.get("url")) != null ? str(body.get("url")) : str(body.get("keyword"));
            if (raw == null) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Thiếu tài khoản hoặc từ khoá Threads"));
            String t = raw.trim().replaceAll("(?i)threads\\.com", "threads.net");
            String user = null;
            java.util.regex.Matcher um = java.util.regex.Pattern.compile("(?:threads\\.net/)?@([A-Za-z0-9._]{1,40})").matcher(t);
            if (um.find()) user = um.group(1);
            body = new HashMap<>(body);
            body.put("url", user != null ? "https://www.threads.net/@" + user
                    : "https://www.threads.net/search?q=" + java.net.URLEncoder.encode(t, java.nio.charset.StandardCharsets.UTF_8) + "&serp_type=default");
            if (str(body.get("name")) == null) body.put("name", user != null ? "Threads @" + user : "Threads: " + t);
            if (body.get("description") == null) body.put("description", user != null ? "Tài khoản Threads" : "Tìm kiếm Threads");
        }
        String url = str(body.get("url"));
        if (url == null) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Thiếu link nguồn"));
        // TikTok / Instagram / Telegram / Facebook (miễn phí, không cần nick) → feed RSSHub tự host
        String platform = str(body.get("platform"));
        RssFeedService.HubFeed hub = RssFeedService.rssHubFeed(url, "SOCIAL".equals(type0) ? platform : null);
        if (hub != null) {
            body = new HashMap<>(body);
            body.put("type", "RSS");
            if (body.get("description") == null || "Nguồn người dùng lưu".equals(str(body.get("description")))) body.put("description", hub.description());
            url = hub.feedUrl();
            try {
                // Đọc thử 1 bài: vừa kiểm tra nguồn còn sống, vừa lấy tên thật của kênh
                var sample = rssFeedService.fetch(url, 1);
                String channel = sample.isEmpty() ? null : str(sample.get(0).get("author"));
                if (str(body.get("name")) == null) body.put("name", channel != null && !channel.isBlank() ? channel : hub.name());
            } catch (Exception e) {
                return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Không đọc được " + hub.description() + ": " + (e.getMessage() == null ? "lỗi" : e.getMessage())));
            }
            return ResponseEntity.ok(upsertOne(body, url));
        }
        if ("REDDIT".equals(str(body.get("type"))) || RedditService.isRedditSource(url)) {
            url = RedditService.normalizeSourceUrl(url);
            if (url == null) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Nguồn Reddit không hợp lệ (VD: r/cats, hoặc từ khóa tìm kiếm). Link 1 bài thì dùng ô dán link bài."));
            body = new HashMap<>(body);
            body.put("type", "REDDIT");
        } else if (RssFeedService.isYoutubeChannel(url) || ("SITE".equals(str(body.get("type"))) && RssFeedService.isSiteHome(url))) {
            // Kênh YouTube / trang chủ web → tìm link RSS (Atom) tương ứng, lấy tên + logo kênh
            try {
                RssFeedService.Resolved r = rssFeedService.resolve(url);
                body = new HashMap<>(body);
                body.put("type", "RSS");
                if (str(body.get("name")) == null && r.name() != null) body.put("name", r.name());
                if (r.logoUrl() != null) body.put("logoUrl", r.logoUrl());
                if (body.get("description") == null || "Nguồn người dùng lưu".equals(str(body.get("description"))))
                    body.put("description", RssFeedService.isYoutubeChannel(url) ? "Kênh YouTube" : "Trang web (RSS)");
                url = r.feedUrl();
            } catch (Exception e) {
                return ResponseEntity.badRequest().body(Map.of("success", false, "error", e.getMessage() == null ? "Không đọc được trang" : e.getMessage()));
            }
        } else if ("RSS".equals(str(body.get("type"))) || RssFeedService.isRssUrl(url)) {
            body = new HashMap<>(body);
            body.put("type", "RSS");
        }
        return ResponseEntity.ok(upsertOne(body, url));
    }

    /** Lưu ảnh (còn hạn) của các bài đang chờ trong hộp về máy chủ — chạy nền. */
    @PostMapping("/inbox/cache-images")
    public ResponseEntity<?> cacheInboxImages() {
        scanService.cacheInboxImagesAsync();
        return ResponseEntity.ok(Map.of("success", true, "started", true));
    }

    /** Quét ngay 1 nguồn vào hộp duyệt (dùng cho nguồn Reddit — không qua worker Playwright). */
    @PostMapping("/{id}/scan")
    public ResponseEntity<?> scanOne(@PathVariable Long id) {
        Optional<ViralSource> source = sourceRepository.findById(id);
        if (source.isEmpty()) return ResponseEntity.notFound().build();
        int added = scanService.scanSourceNow(source.get());
        if (added < 0) {
            return ResponseEntity.status(409).body(Map.of("success", false, "error", "Đang có lượt quét khác chạy, thử lại sau ít phút."));
        }
        ViralSource fresh = sourceRepository.findById(id).orElse(source.get());
        if ("ERROR".equals(fresh.getLastScanStatus()) || "RETRY".equals(fresh.getLastScanStatus())) {
            return ResponseEntity.ok(Map.of("success", false, "error", String.valueOf(fresh.getLastScanError()), "source", fresh));
        }
        return ResponseEntity.ok(Map.of("success", true, "added", added, "source", fresh, "newCount", inboxRepository.countByStatus("NEW")));
    }

    /** Dán link 1 bài Reddit → lấy bài đó đưa thẳng vào hộp chờ duyệt (không lưu thành nguồn). */
    @PostMapping("/reddit-post")
    public ResponseEntity<?> addRedditPost(@RequestBody Map<String, Object> body) {
        try {
            Map<String, Object> item = redditService.fetchSinglePost(str(body.get("url")));
            String url = item.get("url").toString();
            ViralInboxItem existing = inboxRepository.findByPostUrl(url).orElse(null);
            if (existing != null) {
                existing.setStatus("NEW");
                inboxRepository.save(existing);
            } else {
                Map<String, Object> payload = new HashMap<>(item);
                payload.put("sourceGroup", item.get("subreddit"));
                inboxRepository.save(ViralInboxItem.builder()
                        .sourceName(String.valueOf(item.get("subreddit")))
                        .postUrl(url)
                        .payload(objectMapper.writeValueAsString(payload))
                        .viralScore(item.get("viralScore") instanceof Number n ? n.intValue() : 0)
                        .status("NEW")
                        .build());
            }
            return ResponseEntity.ok(Map.of("success", true, "newCount", inboxRepository.countByStatus("NEW")));
        } catch (Exception e) {
            return ResponseEntity.ok(Map.of("success", false, "error", String.valueOf(e.getMessage())));
        }
    }

    // ── Kết nối Reddit (cookie hoặc app OAuth của người dùng) ──
    @GetMapping("/reddit-config")
    public Map<String, Object> redditConfig() {
        return redditService.getConfig();
    }

    @PutMapping("/reddit-config")
    public Map<String, Object> saveRedditConfig(@RequestBody Map<String, Object> body) {
        redditService.saveConfig(
                body.get("clientId") != null ? body.get("clientId").toString() : null,
                body.get("clientSecret") != null ? body.get("clientSecret").toString() : null,
                body.get("username") != null ? body.get("username").toString() : null);
        if (body.get("cookie") != null && !body.get("cookie").toString().isBlank()) redditService.saveCookie(body.get("cookie").toString());
        if (Boolean.TRUE.equals(body.get("clearCookie"))) redditService.saveCookie("");
        if (body.get("includeVideo") != null) redditService.setIncludeVideo(Boolean.parseBoolean(body.get("includeVideo").toString()));
        return redditService.getConfig();
    }

    @PostMapping("/reddit-config/test")
    public Map<String, Object> testReddit(@RequestBody(required = false) Map<String, Object> body) {
        return redditService.testConnection(body != null ? str(body.get("subreddit")) : null);
    }

    /** Chuyển danh sách nguồn cũ đang lưu trong trình duyệt (localStorage) lên CSDL — bỏ qua link đã có. */
    @PostMapping("/import")
    public ResponseEntity<?> importAll(@RequestBody List<Map<String, Object>> list) {
        int added = 0;
        for (Map<String, Object> body : list) {
            String url = str(body.get("url"));
            if (url == null || sourceRepository.findByUrl(url).isPresent()) continue;
            upsertOne(body, url);
            added++;
        }
        return ResponseEntity.ok(Map.of("success", true, "added", added, "sources", list()));
    }

    @PatchMapping("/{id}")
    public ResponseEntity<?> patch(@PathVariable Long id, @RequestBody Map<String, Object> body) {
        return sourceRepository.findById(id).map(s -> {
            if (body.get("autoScan") != null) s.setAutoScan(Boolean.parseBoolean(body.get("autoScan").toString()));
            if (str(body.get("name")) != null) s.setName(str(body.get("name")));
            if (body.containsKey("laneId")) s.setLaneId(toLong(body.get("laneId")));
            if (body.containsKey("trust")) {
                Long t = toLong(body.get("trust"));
                s.setTrust(t == null ? null : (int) Math.max(1, Math.min(5, t)));
            }
            return ResponseEntity.ok((Object) sourceRepository.save(s));
        }).orElse(ResponseEntity.notFound().build());
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<?> delete(@PathVariable Long id) {
        sourceRepository.deleteById(id);
        return ResponseEntity.ok(Map.of("success", true));
    }

    // ── Quét tự động ──
    @GetMapping("/auto-scan")
    public Map<String, Object> autoScanStatus() {
        return scanService.getStatus();
    }

    @PutMapping("/auto-scan")
    public Map<String, Object> updateAutoScan(@RequestBody Map<String, Object> body) {
        Boolean enabled = body.get("enabled") != null ? Boolean.parseBoolean(body.get("enabled").toString()) : null;
        Integer hours = null;
        try {
            if (body.get("intervalHours") != null) hours = Integer.parseInt(body.get("intervalHours").toString());
        } catch (NumberFormatException ignored) {}
        scanService.updateSettings(enabled, hours);
        return scanService.getStatus();
    }

    @PostMapping("/scan-now")
    public ResponseEntity<?> scanNow() {
        boolean started = scanService.startScanAll("bấm tay");
        Map<String, Object> status = new LinkedHashMap<>(scanService.getStatus());
        status.put("started", started);
        return ResponseEntity.ok(status);
    }

    // ── Hộp bài mới chờ duyệt ──
    /**
     * days: chỉ lấy bài tìm thấy trong N ngày (Hộp bài mặc định 7 — hộp giữ 14 ngày, tải hết ~5MB làm trang khựng).
     * lite: bỏ trường giao diện không dùng (id worker, cờ cũ, ảnh bìa trùng ảnh đầu) để nhẹ hơn.
     */
    @GetMapping("/inbox")
    public List<Map<String, Object>> inbox(@RequestParam(required = false) Integer days,
                                           @RequestParam(defaultValue = "false") boolean lite) {
        List<ViralInboxItem> rows = days != null && days > 0
                ? inboxRepository.findByStatusAndFoundAtAfterOrderByFoundAtDesc("NEW", java.time.LocalDateTime.now().minusDays(days))
                : inboxRepository.findByStatusOrderByFoundAtDesc("NEW");
        List<Map<String, Object>> out = inboxMaps(rows);
        if (lite) {
            for (Map<String, Object> m : out) {
                for (String k : List.of("id", "isAlreadyImported", "isViral", "publishedAt", "viralScore", "videoUrl", "status")) m.remove(k);
                if (m.get("postedAt") != null) m.remove("postedTime");
                // Toàn văn bài báo chiếm ~2/3 dung lượng hộp (47MB/73MB với 19K bài) → chỉ gửi độ dài, mở bài mới tải /inbox/{id}/content
                Object content = m.remove("content");
                if (content instanceof String c && !c.isEmpty()) m.put("contentLen", c.length());
                Object imgs = m.get("images");
                if (imgs instanceof List<?> l && !l.isEmpty() && Objects.equals(l.get(0), m.get("previewCover"))) m.remove("previewCover");
            }
        }
        return out;
    }

    /** Toàn văn 1 bài trong hộp (bản lite không kèm content). */
    @GetMapping("/inbox/{id}/content")
    public ResponseEntity<?> inboxContent(@PathVariable Long id) {
        return inboxRepository.findById(id).map(it -> {
            Object content = null;
            try {
                Map<String, Object> m = objectMapper.readValue(it.getPayload() == null ? "{}" : it.getPayload(), new TypeReference<Map<String, Object>>() {});
                content = m.get("content");
            } catch (Exception ignored) { }
            Map<String, Object> body = new HashMap<>();
            body.put("inboxId", id);
            body.put("content", content);
            return ResponseEntity.ok(body);
        }).orElse(ResponseEntity.notFound().build());
    }

    /**
     * Tin hot: gộp bài cùng sự việc từ nhiều nguồn, xếp theo số nguồn độc lập đưa tin trong 48h (HotNewsService).
     * Tính lại mỗi lần gọi; bài đã đưa Studio/bỏ qua vẫn tính độ hot nhưng sự kiện chỉ hiện khi còn bài chưa xử lý.
     */
    @GetMapping("/inbox/hot")
    public Map<String, Object> hot() {
        long t0 = System.currentTimeMillis();
        List<ViralInboxItem> recent = inboxRepository.findByFoundAtAfter(java.time.LocalDateTime.now().minusDays(7));
        Set<String> own = new HashSet<>();
        socialAccountRepository.findAll().forEach(a -> addName(own, a.getPageName()));
        pageAccessRepository.findAll().forEach(a -> {
            addName(own, a.getPageName());
            addName(own, a.getProfileName());
        });
        List<Map<String, Object>> events = com.autopost.saas.service.HotNewsService.compute(inboxMaps(recent), own, java.time.Instant.now());
        return Map.of("events", events, "windowHours", com.autopost.saas.service.HotNewsService.WINDOW_HOURS,
                "scanned", recent.size(), "tookMs", System.currentTimeMillis() - t0);
    }

    private static void addName(Set<String> set, String name) {
        if (name != null && !name.isBlank()) set.add(name.trim().toLowerCase());
    }

    private List<Map<String, Object>> inboxMaps(List<ViralInboxItem> rows) {
        List<Map<String, Object>> out = new ArrayList<>();
        // Tuyến của bài = tuyến của nguồn (theo sourceId; bài cũ không có sourceId thì khớp theo tên nguồn)
        Map<Long, Long> laneBySourceId = new HashMap<>();
        Map<String, ViralSource> sourceByName = new HashMap<>();
        for (ViralSource src : sourceRepository.findAll()) {
            if (src.getLaneId() != null) laneBySourceId.put(src.getId(), src.getLaneId());
            if (src.getName() != null) sourceByName.put(src.getName().trim().toLowerCase(), src);
        }
        for (ViralInboxItem it : rows) {
            Map<String, Object> m;
            try {
                m = objectMapper.readValue(it.getPayload() == null ? "{}" : it.getPayload(), new TypeReference<Map<String, Object>>() {});
            } catch (Exception e) {
                m = new HashMap<>();
                m.put("url", it.getPostUrl());
            }
            m.put("inboxId", it.getId());
            m.put("status", it.getStatus());
            m.put("sourceGroup", it.getSourceName());
            m.put("foundAt", it.getFoundAt() != null ? it.getFoundAt().toString() : null);
            Long sourceId = it.getSourceId();
            if (sourceId == null && it.getSourceName() != null) {
                ViralSource byName = sourceByName.get(it.getSourceName().trim().toLowerCase());
                if (byName != null) sourceId = byName.getId();
            }
            m.put("sourceId", sourceId);
            m.put("laneId", sourceId != null ? laneBySourceId.get(sourceId) : null);
            out.add(m);
        }
        return out;
    }

    /**
     * Dịch tiêu đề bài nước ngoài trong hộp sang tiếng Việt (Gemini, 1 lần gọi cho cả loạt, tối đa 30 bài).
     * Lưu vào payload.titleVi → mỗi bài chỉ dịch một lần. Key Gemini do máy khách gửi lên (lưu ở trình duyệt).
     */
    @PostMapping("/inbox/translate-titles")
    public ResponseEntity<?> translateTitles(@RequestBody Map<String, Object> body) {
        List<Long> ids = new ArrayList<>();
        if (body.get("ids") instanceof List<?> l) {
            for (Object o : l) {
                try { ids.add(Long.parseLong(o.toString())); } catch (NumberFormatException ignored) {}
                if (ids.size() >= 30) break;
            }
        }
        List<ViralInboxItem> rows = new ArrayList<>();
        List<Map<String, Object>> payloads = new ArrayList<>();
        List<String> texts = new ArrayList<>();
        for (ViralInboxItem it : inboxRepository.findAllById(ids)) {
            Map<String, Object> p;
            try {
                p = objectMapper.readValue(it.getPayload() == null ? "{}" : it.getPayload(), new TypeReference<Map<String, Object>>() {});
            } catch (Exception e) {
                continue;
            }
            if (str(p.get("titleVi")) != null) continue;
            String text = str(p.get("title"));
            if (text == null) {
                String cap = str(p.get("caption"));
                if (cap == null) continue;
                text = cap.split("\n", 2)[0];
            }
            rows.add(it);
            payloads.add(p);
            texts.add(text);
        }
        Map<String, String> out = new LinkedHashMap<>();
        if (texts.isEmpty()) return ResponseEntity.ok(Map.of("success", true, "titles", out));
        List<String> vi;
        try {
            vi = geminiService.translateTitlesToVietnamese(texts, str(body.get("apiKey")));
        } catch (Exception e) {
            return ResponseEntity.ok(Map.of("success", false, "error", e.getMessage() == null ? "Không dịch được" : e.getMessage()));
        }
        List<ViralInboxItem> changed = new ArrayList<>();
        for (int i = 0; i < rows.size(); i++) {
            String t = i < vi.size() ? vi.get(i) : "";
            if (t.isBlank()) continue;
            payloads.get(i).put("titleVi", t);
            try {
                rows.get(i).setPayload(objectMapper.writeValueAsString(payloads.get(i)));
                changed.add(rows.get(i));
                out.put(String.valueOf(rows.get(i).getId()), t);
            } catch (Exception ignored) {}
        }
        inboxRepository.saveAll(changed);
        return ResponseEntity.ok(Map.of("success", true, "titles", out));
    }

    /** Tóm tắt 1 bài trong hộp bằng Gemini; lưu vào payload.aiSummary → mỗi bài chỉ gọi AI một lần. */
    @PostMapping("/inbox/{id}/summary")
    public ResponseEntity<?> summarize(@PathVariable Long id, @RequestBody(required = false) Map<String, Object> body) {
        ViralInboxItem it = inboxRepository.findById(id).orElse(null);
        if (it == null) return ResponseEntity.ok(Map.of("success", false, "error", "Không tìm thấy bài"));
        Map<String, Object> p;
        try {
            p = objectMapper.readValue(it.getPayload() == null ? "{}" : it.getPayload(), new TypeReference<Map<String, Object>>() {});
        } catch (Exception e) {
            return ResponseEntity.ok(Map.of("success", false, "error", "Dữ liệu bài lỗi"));
        }
        if (p.get("aiSummary") instanceof Map<?, ?> cached) return ResponseEntity.ok(Map.of("success", true, "summary", cached));
        String sapo = str(p.get("sapo"));
        String content = str(p.get("content"));
        if (content == null) content = str(p.get("caption"));
        String text = ((sapo == null ? "" : sapo + "\n") + (content == null ? "" : content)).trim();
        if (text.length() < 80) return ResponseEntity.ok(Map.of("success", false, "error", "Bài quá ngắn, không cần tóm tắt"));
        try {
            Map<String, Object> sum = geminiService.summarizeArticle(str(p.get("title")), text, body == null ? null : str(body.get("apiKey")));
            p.put("aiSummary", sum);
            it.setPayload(objectMapper.writeValueAsString(p));
            inboxRepository.save(it);
            return ResponseEntity.ok(Map.of("success", true, "summary", sum));
        } catch (Exception e) {
            return ResponseEntity.ok(Map.of("success", false, "error", e.getMessage() == null ? "Không tóm tắt được" : e.getMessage()));
        }
    }

    /** Đánh dấu bài trong hộp: QUEUED (đã đưa vào Hàng đợi / Đăng tự động) hoặc DISMISSED (bỏ qua). */
    @PostMapping("/inbox/mark")
    public ResponseEntity<?> mark(@RequestBody Map<String, Object> body) {
        String status = str(body.get("status"));
        if (!"QUEUED".equals(status) && !"DISMISSED".equals(status)) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", "status phải là QUEUED hoặc DISMISSED"));
        }
        List<Long> ids = new ArrayList<>();
        if (body.get("ids") instanceof List<?> l) {
            for (Object o : l) {
                try { ids.add(Long.parseLong(o.toString())); } catch (NumberFormatException ignored) {}
            }
        }
        List<ViralInboxItem> items = inboxRepository.findAllById(ids);
        items.forEach(i -> i.setStatus(status));
        inboxRepository.saveAll(items);
        return ResponseEntity.ok(Map.of("success", true, "updated", items.size(), "newCount", inboxRepository.countByStatus("NEW")));
    }

    private ViralSource upsertOne(Map<String, Object> body, String url) {
        ViralSource s = sourceRepository.findByUrl(url).orElseGet(() -> ViralSource.builder().url(url).build());
        String type = str(body.get("type"));
        s.setType(type != null ? type : (url.contains("/groups/") ? "GROUP" : "PAGE"));
        String name = str(body.get("name"));
        String defaultName = "REDDIT".equals(s.getType())
                ? RedditService.defaultSourceName(url)
                : "RSS".equals(s.getType()) ? RssFeedService.defaultName(url)
                : ("GROUP".equals(s.getType()) ? "Group mục tiêu" : "Fanpage mục tiêu");
        s.setName(name != null ? name : defaultName);
        if (body.containsKey("description")) s.setDescription(str(body.get("description")));
        if (body.containsKey("category")) s.setCategory(str(body.get("category")));
        if (body.containsKey("laneId")) s.setLaneId(toLong(body.get("laneId")));
        if (str(body.get("logoUrl")) != null) s.setLogoUrl(str(body.get("logoUrl")));
        if (s.getAutoScan() == null) s.setAutoScan(true);
        return sourceRepository.save(s);
    }

    private static Long toLong(Object o) {
        if (o == null) return null;
        try {
            String v = o.toString().trim();
            return v.isEmpty() || "null".equals(v) ? null : Long.parseLong(v);
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private static String str(Object o) {
        if (o == null) return null;
        String s = o.toString().trim();
        return s.isEmpty() ? null : s;
    }
}
