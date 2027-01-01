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
    private final com.autopost.saas.service.TikTokTagService tikTokTagService;
    private final com.autopost.saas.service.GoogleTrendsService googleTrendsService;
    private final com.autopost.saas.service.GeminiService geminiService;
    private final com.autopost.saas.service.telegram.ThreadsMediaFetcher threadsMediaFetcher;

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
    private final com.autopost.saas.service.InboxLiteCache inboxLiteCache;
    private final com.autopost.saas.service.TelegramInboxService telegramInboxService;
    private final com.autopost.saas.repository.ContentLaneRepository laneRepository;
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
            // Link tìm kiếm (từ ô dán nguồn) → lấy lại từ khoá, không mã hoá link thêm lần nữa
            String t = str(body.get("keyword")) != null && raw.contains("/search?") ? str(body.get("keyword")).toLowerCase(Locale.ROOT) : raw.trim().replaceAll("(?i)threads\\.com", "threads.net");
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
                int at = url.indexOf("/tiktok/user/@");
                String name = null;
                try {
                    if (at >= 0) name = tikTokTagService.channelName(url.substring(at + "/tiktok/user/".length()));
                } catch (Exception ignored) { /* báo lỗi của lần đọc đầu */ }
                if (name != null) {
                    if (str(body.get("name")) == null) body.put("name", name);
                    return ResponseEntity.ok(upsertOne(body, url));
                }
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

    private static final int MAX_CONTINUOUS_LINKS = 200;

    /**
     * "Nguồn cào liên tục": dán nhiều link một lần. Tự nhận loại nguồn; nguồn đã có thì chỉ bật cào liên tục
     * (giữ nguyên tên + tuyến). Dòng dạng "link | tên tuyến" thì xếp vào đúng tuyến đó, kể cả nguồn đã có. Trả kết quả từng link để người dùng biết link nào hỏng và vì sao.
     */
    @PostMapping("/continuous")
    public ResponseEntity<?> addContinuous(@RequestBody Map<String, Object> body) {
        LinkedHashSet<String> links = new LinkedHashSet<>();
        if (body.get("urls") instanceof List<?> l) l.forEach(o -> { if (str(o) != null) links.add(str(o)); });
        if (links.isEmpty()) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Chưa có link nào"));
        if (links.size() > MAX_CONTINUOUS_LINKS)
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Mỗi lần thêm tối đa " + MAX_CONTINUOUS_LINKS + " link"));
        Long laneId = toLong(body.get("laneId"));
        List<Map<String, Object>> results = new ArrayList<>();
        List<ViralSource> all = new ArrayList<>(sourceRepository.findAll());
        Map<String, Long> laneByName = new HashMap<>();
        if (links.stream().anyMatch(l -> l.contains("|"))) {
            laneRepository.findAll().forEach(l -> laneByName.putIfAbsent(nameKey(l.getName()), l.getId()));
        }
        for (String line : links) {
            Map<String, Object> r = new LinkedHashMap<>();
            r.put("url", line);
            try {
                int bar = line.indexOf('|');
                String laneName = bar < 0 ? "" : line.substring(bar + 1).trim();
                Long named = laneName.isEmpty() ? null : laneByName.get(nameKey(laneName));
                if (!laneName.isEmpty() && named == null) {
                    r.put("status", "ERROR");
                    r.put("error", "Không có tuyến tên \"" + laneName + "\"");
                } else {
                    addContinuousOne(bar < 0 ? line : line.substring(0, bar).trim(), named != null ? named : laneId, named != null, all, r);
                }
            } catch (Exception e) {
                log.warn("Thêm nguồn cào liên tục lỗi: {}", e.getMessage());
                r.put("status", "ERROR");
                r.put("error", e.getMessage() == null ? "Không thêm được nguồn" : e.getMessage());
            }
            results.add(r);
        }
        return ResponseEntity.ok(Map.of("success", true, "results", results));
    }

    private static String nameKey(String name) {
        return name == null ? "" : java.text.Normalizer.normalize(name, java.text.Normalizer.Form.NFC).trim().replaceAll("\\s+", " ").toLowerCase(Locale.ROOT);
    }

    /** all: mọi nguồn đang có, đọc một lần cho cả loạt; nguồn vừa thêm được bổ sung vào đây. */
    private void addContinuousOne(String link, Long laneId, boolean moveLane, List<ViralSource> all, Map<String, Object> r) {
        Map<String, Object> req = continuousRequest(link);
        if (req.get("error") != null) {
            r.put("status", "ERROR");
            r.put("error", req.get("error"));
            return;
        }
        String url = req.get("url").toString();
        ViralSource saved = null;
        if (com.autopost.saas.service.TelegramInboxService.kindOf(url).equals("FACEBOOK")) {
            // Cùng group nhưng link khác đuôi "/" hoặc tham số chia sẻ → coi là một nguồn
            String key = com.autopost.saas.util.FacebookPostIds.normalizeFacebookUrl(url);
            saved = all.stream().filter(s -> ("PAGE".equals(s.getType()) || "GROUP".equals(s.getType()))
                    && key.equals(com.autopost.saas.util.FacebookPostIds.normalizeFacebookUrl(s.getUrl()))).findFirst().orElse(null);
        }
        boolean existed = saved != null;
        if (saved == null) {
            Map<Long, String> oldNames = new HashMap<>();
            all.forEach(s -> oldNames.put(s.getId(), s.getName()));
            ResponseEntity<?> resp = upsert(req);
            if (!(resp.getBody() instanceof ViralSource s)) {
                r.put("status", "ERROR");
                r.put("error", resp.getBody() instanceof Map<?, ?> m && m.get("error") != null ? m.get("error").toString() : "Không thêm được nguồn");
                return;
            }
            saved = s;
            existed = oldNames.containsKey(s.getId());
            if (existed) saved.setName(oldNames.get(s.getId()));
            else if (laneId != null) saved.setLaneId(laneId);
            if (!existed) all.add(saved);
        }
        if (moveLane) saved.setLaneId(laneId);
        r.put("status", !existed ? "ADDED" : Boolean.TRUE.equals(saved.getContinuous()) ? "ALREADY" : "ENABLED");
        saved.setContinuous(true);
        r.put("source", sourceRepository.save(saved));
    }

    /** Nhận loại nguồn từ link dán vào; link bài lẻ / link không rõ → trả "error" để không lưu nhầm thành nguồn. */
    static Map<String, Object> continuousRequest(String raw) {
        String u = raw.trim();
        if (!u.matches("(?i)^https?://.*") && u.matches("(?i)^(www\\.|m\\.)?[a-z0-9-]+(\\.[a-z0-9-]+)+(/.*)?$")) u = "https://" + u;
        Map<String, Object> req = new HashMap<>();
        if (RedditService.isRedditSource(u)) {
            if (u.contains("/comments/")) return Map.of("error", "Đây là link một bài viết, cần link subreddit");
            req.put("url", u);
            req.put("type", "REDDIT");
            return req;
        }
        if (u.startsWith("#") || u.toLowerCase(Locale.ROOT).contains("tiktok.com/tag/")) {
            String tag = com.autopost.saas.service.TikTokTagService.tagOf(u);
            if (tag == null) return Map.of("error", "Hashtag TikTok chỉ gồm chữ và số, ví dụ #mèocon");
            req.put("type", com.autopost.saas.service.TikTokTagService.SOURCE_TYPE);
            req.put("url", com.autopost.saas.service.TikTokTagService.urlOf(tag));
            req.put("name", "TikTok #" + tag);
            req.put("description", "Hashtag TikTok");
            return req;
        }
        if (u.matches("@[A-Za-z0-9._]{1,40}")) u = "https://www.threads.net/" + u;
        if (!u.matches("(?i)^https?://.*")) {
            // Không phải link → từ khoá tìm trên Threads. Có "/" hay "://" là link gõ sai, đừng biến thành từ khoá
            String kw = u.replaceAll("\\s+", " ");
            if (kw.contains("/") || kw.length() < 2 || kw.length() > 60) return Map.of("error", "Không phải link, cũng không phải từ khoá (2 đến 60 chữ)");
            req.put("type", "THREADS");
            req.put("keyword", kw);
            req.put("name", "Threads: " + kw);
            req.put("url", "https://www.threads.net/search?q=" + java.net.URLEncoder.encode(kw.toLowerCase(Locale.ROOT), java.nio.charset.StandardCharsets.UTF_8) + "&serp_type=default");
            return req;
        }
        String host = com.autopost.saas.service.TelegramInboxService.kindOf(u);
        if ("FACEBOOK".equals(host)) {
            if (u.matches("(?i).*/share/.*"))
                return Map.of("error", "Link chia sẻ rút gọn: mở link này rồi copy địa chỉ đầy đủ của group/page");
            java.util.regex.Matcher g = java.util.regex.Pattern.compile("(?i)facebook\\.com/groups/([A-Za-z0-9._-]+)(/[^?#]*)?").matcher(u);
            if (g.find()) {
                String rest = g.group(2) == null ? "" : g.group(2);
                if (rest.matches("(?i)/(posts|permalink)/.+") || u.contains("multi_permalinks="))
                    return Map.of("error", "Đây là link một bài viết, cần link group");
                if (Set.of("feed", "discover", "joins", "search").contains(g.group(1).toLowerCase()))
                    return Map.of("error", "Đây không phải link của một group cụ thể");
                req.put("url", "https://www.facebook.com/groups/" + g.group(1));
                req.put("type", "GROUP");
            } else {
                java.util.regex.Matcher pid = java.util.regex.Pattern.compile("(?i)facebook\\.com/profile\\.php\\?(?:.*&)?id=(\\d+)").matcher(u);
                java.util.regex.Matcher p = java.util.regex.Pattern.compile("(?i)facebook\\.com/([A-Za-z0-9._-]+)(?:/([^?#]*))?").matcher(u);
                if (pid.find()) req.put("url", "https://www.facebook.com/profile.php?id=" + pid.group(1));
                else if (!p.find()) return Map.of("error", "Không nhận ra group/page trong link này");
                else {
                    String slug = p.group(1).toLowerCase();
                    String rest = p.group(2) == null ? "" : p.group(2).toLowerCase();
                    if (Set.of("watch", "reel", "story.php", "permalink.php", "photo", "photo.php", "p").contains(slug) || rest.matches("(posts|videos|photos|reel)/.+"))
                        return Map.of("error", "Đây là link một bài viết, cần link page");
                    if (Set.of("events", "marketplace", "people", "stories", "search", "hashtag", "home.php", "login", "gaming").contains(slug))
                        return Map.of("error", "Không nhận ra group/page trong link này");
                    req.put("url", "https://www.facebook.com/" + p.group(1));
                }
                req.put("type", "PAGE");
            }
            req.put("name", ViralSourceScanService.placeholderName(req.get("url").toString()));
            req.put("description", "Nguồn người dùng lưu");
            return req;
        }
        req.put("url", u);
        if ("THREADS".equals(host)) {
            if (u.contains("/post/")) return Map.of("error", "Đây là link một bài viết, cần link tài khoản Threads");
            if (!u.contains("/@")) return Map.of("error", "Cần link tài khoản Threads dạng threads.net/@ten");
            req.put("type", "THREADS");
            return req;
        }
        if (RssFeedService.isYoutubeChannel(u)) return req;
        if ("TIKTOK".equals(host) && u.contains("/video/")) return Map.of("error", "Đây là link một video, cần link kênh TikTok");
        if (RssFeedService.rssHubFeed(u, null) != null) return req;
        if (RssFeedService.isRssUrl(u)) {
            req.put("type", "RSS");
            return req;
        }
        if (Set.of("TIKTOK", "YOUTUBE", "X", "INSTAGRAM").contains(host)) return Map.of("error", "Cần link kênh/tài khoản (X/Twitter chưa hỗ trợ cào theo tài khoản)");
        if (RssFeedService.isSiteHome(u)) {
            req.put("type", "SITE");
            return req;
        }
        return Map.of("error", "Không nhận ra nguồn: cần link group, page, kênh, RSS hoặc trang chủ web");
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
                inboxLiteCache.invalidate(existing.getId());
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
        scanService.resetBackoff("REDDIT"); // vừa kết nối lại → quét ở lượt kế tiếp, không chờ hết hạn nghỉ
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
            // null = bỏ khỏi "Nguồn cào liên tục", true = đang cào, false = tạm tắt
            if (body.containsKey("continuous") && !com.autopost.saas.service.TelegramInboxService.SOURCE_TYPE.equals(s.getType()))
                s.setContinuous(body.get("continuous") == null ? null : Boolean.parseBoolean(body.get("continuous").toString()));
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
        if (body.get("machineEnabled") != null) scanService.updateMachineEnabled(Boolean.parseBoolean(body.get("machineEnabled").toString()));
        if (body.get("targetParallel") != null) {
            try {
                scanService.updateTargetParallel(Integer.parseInt(body.get("targetParallel").toString()));
            } catch (NumberFormatException ignored) {}
        }
        if (body.get("targetMinutes") != null) {
            try {
                scanService.updateTargetMinutes(Integer.parseInt(body.get("targetMinutes").toString()));
            } catch (NumberFormatException ignored) {}
        }
        return scanService.getStatus();
    }

    /** Quét ngay mọi fanpage/group mục tiêu (luồng riêng, không chờ lượt tuyến). */
    @PostMapping("/scan-targets-now")
    public ResponseEntity<?> scanTargetsNow() {
        boolean keywords = scanService.startKeywordsNow();
        boolean started = scanService.startTargetScan("bấm tay") || keywords;
        Map<String, Object> status = new LinkedHashMap<>(scanService.getStatus());
        status.put("started", started);
        return ResponseEntity.ok(status);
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
    public ResponseEntity<?> inbox(@RequestParam(required = false) Integer days,
                                   @RequestParam(defaultValue = "false") boolean lite) {
        if (lite) {
            return ResponseEntity.ok().contentType(org.springframework.http.MediaType.APPLICATION_JSON).body(liteInboxJson(days));
        }
        List<ViralInboxItem> rows = days != null && days > 0
                ? inboxRepository.findByStatusAndFoundAtAfterOrderByFoundAtDesc("NEW", java.time.LocalDateTime.now().minusDays(days))
                : inboxRepository.findByStatusOrderByFoundAtDesc("NEW");
        return ResponseEntity.ok(inboxMaps(rows));
    }

    /** Đổi nhiều hơn ngần này thì tải lại cả hộp còn nhanh hơn gộp từng bài. */
    private static final int MAX_CHANGES = 5000;
    private static final int MAX_CHANGES_AGE_HOURS = 24;

    /**
     * Phần thay đổi của Hộp bài từ mốc since: items = bài mới / vừa đổi, removedIds = bài đã dùng hoặc bỏ qua.
     * full = true: mốc quá cũ hoặc đổi quá nhiều, trang nên tải lại cả hộp.
     */
    @GetMapping("/inbox/changes")
    public ResponseEntity<?> inboxChanges(@RequestParam String since) {
        java.time.LocalDateTime from;
        try {
            from = java.time.LocalDateTime.parse(since);
        } catch (java.time.format.DateTimeParseException e) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", "since không hợp lệ"));
        }
        java.time.LocalDateTime now = java.time.LocalDateTime.now();
        List<Object[]> heads = from.isBefore(now.minusHours(MAX_CHANGES_AGE_HOURS)) ? null
                : inboxRepository.findLiteHeadsChangedSince(from, org.springframework.data.domain.PageRequest.of(0, MAX_CHANGES + 1));
        boolean full = heads == null || heads.size() > MAX_CHANGES;
        List<Object[]> live = full ? List.of() : heads.stream().filter(h -> "NEW".equals(h[1])).toList();
        List<Object> removed = full ? List.of() : heads.stream().filter(h -> !"NEW".equals(h[1])).map(h -> h[0]).toList();
        String json = "{\"serverTime\":" + jsonStr(now.toString()) + ",\"full\":" + full
                + ",\"removedIds\":" + removed + ",\"items\":" + liteJson(live) + "}";
        return ResponseEntity.ok().contentType(org.springframework.http.MediaType.APPLICATION_JSON).body(json);
    }

    /** Các trường lấy từ cột DB (không cache, đổi được: trạng thái, tuyến của nguồn…). */
    private static final List<String> DYNAMIC_KEYS = List.of("inboxId", "status", "sourceGroup", "foundAt", "sourceId", "laneId");

    /** Vừa mở app: dựng sẵn Hộp bài 7 ngày ở nền, lần mở đầu khỏi chờ đọc lại toàn bộ bài. */
    @org.springframework.context.event.EventListener(org.springframework.boot.context.event.ApplicationReadyEvent.class)
    public void warmInbox() {
        Thread t = new Thread(() -> {
            try {
                Thread.sleep(3_000);
                liteInboxJson(7);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            } catch (Exception ignored) {
                // Chỉ là làm nóng trước; hỏng thì lần mở đầu tự dựng như cũ
            }
        }, "inbox-warm");
        t.setDaemon(true);
        t.setPriority(Thread.MIN_PRIORITY);
        t.start();
    }

    /** Bỏ trường giao diện không dùng; toàn văn chỉ gửi độ dài (mở bài mới tải /inbox/{id}/content). */
    private static void toLite(Map<String, Object> m) {
        for (String k : List.of("id", "isAlreadyImported", "isViral", "publishedAt", "viralScore", "status")) m.remove(k);
        if (m.get("postedAt") != null) m.remove("postedTime");
        Object content = m.remove("content");
        if (content instanceof String c && !c.isEmpty()) m.put("contentLen", c.length());
        Object imgs = m.get("images");
        if (imgs instanceof List<?> l && !l.isEmpty() && Objects.equals(l.get(0), m.get("previewCover"))) m.remove("previewCover");
    }

    /**
     * Hộp bài bản lite, dựng thẳng JSON: chỉ đọc cột nhẹ; phần payload đã rút gọn lấy từ
     * InboxLiteCache, chỉ bài mới/đổi mới đọc + parse payload (trước đây parse lại ~73MB mỗi lần mở).
     */
    private String liteInboxJson(Integer days) {
        List<Object[]> heads = days != null && days > 0
                ? new ArrayList<>(inboxRepository.findLiteHeads("NEW", java.time.LocalDateTime.now().minusDays(days)))
                : inboxRepository.findLiteHeadsAll("NEW");
        if (days != null && days > 0) {
            // Kho link Telegram để dành dùng sau → luôn gửi đủ, kể cả link cũ hơn số ngày đang xem
            List<Long> tgSources = telegramInboxService.telegramSourceIds();
            if (!tgSources.isEmpty()) {
                Set<Long> have = new HashSet<>();
                for (Object[] h : heads) have.add(((Number) h[0]).longValue());
                for (Object[] h : inboxRepository.findLiteHeadsBySourceIds("NEW", tgSources)) {
                    if (have.add(((Number) h[0]).longValue())) heads.add(h);
                }
            }
        }
        return liteJson(heads);
    }

    /** heads: [id, status, sourceId, sourceName, foundAt, lần đổi gần nhất] → mảng JSON bài bản lite. */
    private String liteJson(List<Object[]> heads) {
        if (heads.isEmpty()) return "[]";
        Map<Long, Long> laneBySourceId = new HashMap<>();
        Map<String, Long> sourceIdByName = new HashMap<>();
        for (ViralSource src : sourceRepository.findAll()) {
            if (src.getLaneId() != null) laneBySourceId.put(src.getId(), src.getLaneId());
            if (src.getName() != null) sourceIdByName.put(src.getName().trim().toLowerCase(), src.getId());
        }
        Map<Long, Object> versionById = new HashMap<>();
        List<Long> missing = new ArrayList<>();
        for (Object[] h : heads) {
            Long id = ((Number) h[0]).longValue();
            Object version = h[5];
            versionById.put(id, version);
            if (inboxLiteCache.get(id, version) == null) missing.add(id);
        }
        for (int i = 0; i < missing.size(); i += 500) {
            for (ViralInboxItem it : inboxRepository.findAllById(missing.subList(i, Math.min(missing.size(), i + 500)))) {
                Map<String, Object> m;
                try {
                    m = objectMapper.readValue(it.getPayload() == null ? "{}" : it.getPayload(), new TypeReference<Map<String, Object>>() {});
                } catch (Exception e) {
                    m = new HashMap<>();
                    m.put("url", it.getPostUrl());
                }
                toLite(m);
                DYNAMIC_KEYS.forEach(m::remove);
                try {
                    String json = objectMapper.writeValueAsString(m);
                    inboxLiteCache.put(it.getId(), versionById.get(it.getId()), json.substring(0, json.length() - 1));
                } catch (Exception ignored) { }
            }
        }
        StringBuilder sb = new StringBuilder(Math.max(1024, heads.size() * 1200));
        sb.append('[');
        boolean first = true;
        for (Object[] h : heads) {
            Long id = ((Number) h[0]).longValue();
            String prefix = inboxLiteCache.get(id, versionById.get(id));
            if (prefix == null) continue;
            String sourceName = (String) h[3];
            Long sourceId = h[2] == null ? null : ((Number) h[2]).longValue();
            if (sourceId == null && sourceName != null) sourceId = sourceIdByName.get(sourceName.trim().toLowerCase());
            Long laneId = sourceId != null ? laneBySourceId.get(sourceId) : null;
            if (!first) sb.append(',');
            first = false;
            sb.append(prefix);
            if (prefix.length() > 1) sb.append(',');
            sb.append("\"inboxId\":").append(id)
                    .append(",\"status\":").append(jsonStr(h[1] == null ? null : h[1].toString()))
                    .append(",\"sourceGroup\":").append(jsonStr(sourceName))
                    .append(",\"foundAt\":").append(jsonStr(h[4] == null ? null : h[4].toString()))
                    .append(",\"sourceId\":").append(sourceId)
                    .append(",\"laneId\":").append(laneId)
                    .append('}');
        }
        return sb.append(']').toString();
    }

    private String jsonStr(String s) {
        if (s == null) return "null";
        try {
            return objectMapper.writeValueAsString(s);
        } catch (Exception e) {
            return "null";
        }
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

    /** Link video còn hạn của bài Threads (link lưu lúc cào hết hạn sau vài ngày) → màn duyệt phát được tại chỗ. */
    @GetMapping("/inbox/{id}/video")
    public ResponseEntity<?> inboxVideo(@PathVariable Long id) {
        String url = inboxRepository.findById(id).map(ViralInboxItem::getPostUrl).orElse(null);
        if (com.autopost.saas.util.ThreadsPostIds.code(url) == null) return ResponseEntity.notFound().build();
        return threadsMediaFetcher.fetch(url)
                .flatMap(r -> r.media().stream().filter(m -> m.video()).findFirst())
                .<ResponseEntity<?>>map(m -> ResponseEntity.ok(Map.of("url", m.url())))
                .orElse(ResponseEntity.notFound().build());
    }

    /**
     * Tin hot: gộp bài cùng sự việc từ nhiều nguồn, xếp theo số nguồn độc lập đưa tin trong 48h (HotNewsService).
     * Tính lại mỗi lần gọi; bài đã đưa Studio/bỏ qua vẫn tính độ hot nhưng sự kiện chỉ hiện khi còn bài chưa xử lý.
     */
    private volatile Map<String, Object> hotCache;
    private volatile long hotCacheAt;
    private static final long HOT_CACHE_MS = 60_000;

    @GetMapping("/inbox/hot")
    public Map<String, Object> hot() {
        Map<String, Object> cached = hotCache;
        if (cached != null && System.currentTimeMillis() - hotCacheAt < HOT_CACHE_MS) return cached;
        long t0 = System.currentTimeMillis();
        // Cửa sổ tin hot là 48h theo giờ đăng; bài đăng trong 48h thì cũng được tìm thấy trong 48h → chỉ đọc ~50h (trước 7 ngày)
        List<ViralInboxItem> recent = new ArrayList<>(inboxRepository.findByFoundAtAfter(java.time.LocalDateTime.now()
                .minusHours(com.autopost.saas.service.HotNewsService.WINDOW_HOURS + 2)));
        Set<Long> tgSources = new HashSet<>(telegramInboxService.telegramSourceIds());
        if (!tgSources.isEmpty()) recent.removeIf(it -> it.getSourceId() != null && tgSources.contains(it.getSourceId()));
        Set<String> own = new HashSet<>();
        socialAccountRepository.findAll().forEach(a -> addName(own, a.getPageName()));
        pageAccessRepository.findAll().forEach(a -> {
            addName(own, a.getPageName());
            addName(own, a.getProfileName());
        });
        List<Map<String, Object>> events = com.autopost.saas.service.HotNewsService.compute(inboxMaps(recent), own, java.time.Instant.now());
        // Không gửi toàn văn trong từng sự kiện (mở bài sẽ tải /inbox/{id}/content như Hộp bài)
        for (Map<String, Object> ev : events) {
            if (ev.get("items") instanceof List<?> its) {
                for (Object o : its) {
                    if (o instanceof Map<?, ?> raw) {
                        @SuppressWarnings("unchecked") Map<String, Object> m = (Map<String, Object>) raw;
                        Object content = m.remove("content");
                        if (content instanceof String c && !c.isEmpty()) m.put("contentLen", c.length());
                    }
                }
            }
        }
        Map<String, Object> out = Map.of("events", events, "windowHours", com.autopost.saas.service.HotNewsService.WINDOW_HOURS,
                "scanned", recent.size(), "tookMs", System.currentTimeMillis() - t0);
        hotCache = out;
        hotCacheAt = System.currentTimeMillis();
        return out;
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
                inboxLiteCache.invalidate(rows.get(i).getId());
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
            inboxLiteCache.invalidate(it.getId());
            return ResponseEntity.ok(Map.of("success", true, "summary", sum));
        } catch (Exception e) {
            return ResponseEntity.ok(Map.of("success", false, "error", e.getMessage() == null ? "Không tóm tắt được" : e.getMessage()));
        }
    }

    /**
     * Kho link: dán / gửi hàng loạt link (từ Telegram hoặc ô "Dán nhiều link") → lưu vào Hộp bài mục "Từ Telegram",
     * lấy nội dung ở nền. Body: {urls: [...]} hoặc {text: "..."} + laneId (tuỳ chọn).
     */
    @PostMapping("/telegram-import")
    public ResponseEntity<?> telegramImport(@RequestBody Map<String, Object> body) {
        List<String> urls = new ArrayList<>();
        if (body.get("urls") instanceof List<?> l) for (Object o : l) if (o != null) urls.add(o.toString());
        if (body.get("text") instanceof String t) urls.addAll(com.autopost.saas.service.telegram.TelegramText.extractUrls(t));
        try {
            var r = telegramInboxService.importLinks(urls, toLong(body.get("laneId")), null, Boolean.TRUE.equals(body.get("fetchNow")));
            hotCache = null;
            return ResponseEntity.ok(Map.of("success", true, "batchId", r.batchId(), "added", r.added(), "moved", r.moved(),
                    "ids", r.ids(), "laneName", r.laneName() == null ? "" : r.laneName()));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", e.getMessage()));
        }
    }

    /** Các đợt link đã gửi vào kho (mới trước): tổng, chưa dùng, đang lấy nội dung, lỗi. */
    @GetMapping("/telegram-batches")
    public List<Map<String, Object>> telegramBatches(@RequestParam(defaultValue = "50") int limit) {
        return telegramInboxService.batches(Math.max(1, Math.min(200, limit)));
    }

    /** Link trong kho chưa dùng (bản gọn như Hộp bài lite) — mục "Từ Telegram" tải lại nhẹ khi đang lấy nội dung. */
    @GetMapping("/telegram-items")
    public List<Map<String, Object>> telegramItems() {
        List<Long> tgSources = telegramInboxService.telegramSourceIds();
        if (tgSources.isEmpty()) return List.of();
        List<ViralInboxItem> rows = inboxRepository.findBySourceIdIn(tgSources).stream()
                .filter(it -> "NEW".equals(it.getStatus())).toList();
        List<Map<String, Object>> out = inboxMaps(rows);
        out.forEach(ViralSourceController::toLite);
        return out;
    }

    /** "Lấy nội dung cả đợt": cào các link chưa lấy + link lỗi của đợt. */
    @PostMapping("/telegram-batches/{batchId}/fetch")
    public Map<String, Object> telegramFetchBatch(@PathVariable String batchId) {
        return Map.of("success", true, "started", telegramInboxService.fetchBatch(batchId, null));
    }

    /** "Lấy nội dung" cho các bài đang chọn: {ids: [...]}. */
    @PostMapping("/telegram-fetch")
    public Map<String, Object> telegramFetchItems(@RequestBody Map<String, Object> body) {
        List<Long> ids = new ArrayList<>();
        if (body.get("ids") instanceof List<?> l) for (Object o : l) {
            Long id = toLong(o);
            if (id != null) ids.add(id);
        }
        return Map.of("success", true, "started", telegramInboxService.fetchItems(ids));
    }

    /** Lấy lại nội dung các link lỗi của 1 đợt. */
    @PostMapping("/telegram-batches/{batchId}/retry")
    public Map<String, Object> telegramRetry(@PathVariable String batchId) {
        return Map.of("success", true, "retried", telegramInboxService.retryFailed(batchId, null));
    }

    /** Đánh dấu bài trong hộp: QUEUED (đã đưa vào Hàng đợi / Đăng tự động) hoặc DISMISSED (bỏ qua). */
    @PostMapping("/inbox/mark")
    public ResponseEntity<?> mark(@RequestBody Map<String, Object> body) {
        String status = str(body.get("status"));
        if (!"QUEUED".equals(status) && !"DISMISSED".equals(status) && !"NEW".equals(status)) { // NEW = hoàn tác bỏ qua
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", "status phải là QUEUED, DISMISSED hoặc NEW"));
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
        items.forEach(i -> inboxLiteCache.invalidate(i.getId()));
        hotCache = null;
        return ResponseEntity.ok(Map.of("success", true, "updated", items.size(), "newCount", inboxRepository.countByStatus("NEW")));
    }

    private ViralSource upsertOne(Map<String, Object> body, String url) {
        ViralSource s = sourceRepository.findByUrl(url).orElseGet(() -> ViralSource.builder().url(url).build());
        String type = str(body.get("type"));
        s.setType(type != null ? type : s.getType() != null ? s.getType() : (url.contains("/groups/") ? "GROUP" : "PAGE"));
        String name = str(body.get("name"));
        String defaultName = "REDDIT".equals(s.getType())
                ? RedditService.defaultSourceName(url)
                : "RSS".equals(s.getType()) ? RssFeedService.defaultName(url)
                : ("GROUP".equals(s.getType()) ? "Group mục tiêu" : "Fanpage mục tiêu");
        // Thêm lại nguồn đã có mà không gửi tên → giữ tên người dùng đang dùng
        s.setName(name != null ? name : s.getName() != null ? s.getName() : defaultName);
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
