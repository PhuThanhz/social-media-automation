package com.autopost.saas.controller;

import com.autopost.saas.util.LocalServices;
import com.autopost.saas.service.FacebookGraphApiService;
import com.autopost.saas.util.PooledRestTemplateFactory;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.RestTemplate;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/tools")
@CrossOrigin(originPatterns = "*")
@Slf4j
@RequiredArgsConstructor
public class VideoToolController {

    private final RestTemplate restTemplate = PooledRestTemplateFactory.create(10000, 300000);
    private final FacebookGraphApiService facebookGraphApiService;
    private final com.autopost.saas.service.GeminiService geminiService;
    private final com.autopost.saas.repository.SocialAccountRepository socialAccountRepository;
    private final com.autopost.saas.repository.PostQueueRepository postQueueRepository;
    private final com.autopost.saas.service.RedditService redditService;
    private final com.autopost.saas.service.ScraperService scraperService;
    private final com.autopost.saas.service.KeywordWebHuntService keywordWebHuntService;
    /** Săn bài chia đều 3001/3002 (trước cố định 3001 → săn tay xếp hàng sau vòng quét nền). */
    private final com.autopost.saas.service.WorkerRouterService workerRouterService;

    /** Săn theo từ khoá ở Báo / Reddit (không cần worker). body: {keyword, platforms:[NEWS,REDDIT], limit} */
    @PostMapping("/hunt-keyword-web")
    public ResponseEntity<Map<String, Object>> huntKeywordWeb(@RequestBody Map<String, Object> body) {
        String kw = body.get("keyword") == null ? "" : body.get("keyword").toString().trim();
        if (kw.isEmpty()) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Thiếu từ khoá"));
        List<String> platforms = body.get("platforms") instanceof List<?> l
                ? l.stream().map(String::valueOf).toList() : List.of("NEWS", "REDDIT");
        int limit = body.get("limit") instanceof Number n ? n.intValue() : 10;
        var r = keywordWebHuntService.hunt(kw, platforms, limit);
        Map<String, Object> out = new HashMap<>();
        out.put("success", true);
        out.put("items", r.items());
        out.put("errors", r.errors());
        return ResponseEntity.ok(out);
    }

    @GetMapping("/proxy-image")
    public ResponseEntity<byte[]> proxyImage(@RequestParam String url) {
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36");
            HttpEntity<Void> entity = new HttpEntity<>(headers);
            ResponseEntity<byte[]> response = restTemplate.exchange(url, org.springframework.http.HttpMethod.GET, entity, byte[].class);

            HttpHeaders responseHeaders = new HttpHeaders();
            if (response.getHeaders().getContentType() != null) {
                responseHeaders.setContentType(response.getHeaders().getContentType());
            } else {
                responseHeaders.setContentType(MediaType.IMAGE_JPEG);
            }
            responseHeaders.setCacheControl("public, max-age=86400");
            return new ResponseEntity<>(response.getBody(), responseHeaders, HttpStatus.OK);
        } catch (Exception e) {
            log.warn("Lỗi proxy ảnh: {} - URL: {}", e.getMessage(), url);
            return ResponseEntity.notFound().build();
        }
    }

    @SuppressWarnings("unchecked")
    @PostMapping("/extract-video")
    public ResponseEntity<Map<String, Object>> extractVideo(@RequestBody Map<String, String> body) {
        try {
            Map<String, String> payload = new java.util.HashMap<>(body);
            String url = payload.get("url");

            // Tự động nạp Facebook Cookie còn hoạt động tốt nhất nếu chưa có
            String cookieString = payload.get("cookieString");
            if ((cookieString == null || cookieString.isBlank()) && url != null
                    && (url.contains("facebook.com") || url.contains("fb.watch") || url.contains("fb.me"))) {
                cookieString = scraperService.resolveBestFacebookCookie(null);
                if (cookieString != null && !cookieString.isBlank()) {
                    payload.put("cookieString", cookieString);
                }
            }

            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            HttpEntity<Map<String, String>> request = new HttpEntity<>(payload, headers);
            Map<String, Object> response = restTemplate.postForObject(
                    LocalServices.WORKER_BASE + "/api/extract-video", request, Map.class);
            if (response != null && Boolean.TRUE.equals(response.get("success"))) {
                String sourceType = String.valueOf(response.get("sourceType"));
                String caption = (String) response.get("content");
                if (caption == null) caption = (String) response.get("title");
                
                // Nếu là nguồn Douyin hoặc có tiếng Trung, tự động dùng Gemini dịch sang tiếng Việt tự nhiên
                if (("DOUYIN".equalsIgnoreCase(sourceType) || containsChinese(caption)) && caption != null && !caption.isBlank()) {
                    try {
                        String translated = geminiService.translateAndAdaptChineseCaption(caption);
                        if (translated != null && !translated.isBlank() && !translated.equalsIgnoreCase(caption)) {
                            response = new java.util.HashMap<>(response);
                            response.put("originalCaption", caption);
                            response.put("content", translated);
                            response.put("title", translated.length() > 120 ? translated.substring(0, 120) : translated);
                            response.put("isTranslated", true);
                        }
                    } catch (Exception ex) {
                        log.warn("Không thể dịch caption Douyin: {}", ex.getMessage());
                    }
                }
            }
            return ResponseEntity.ok(response != null ? response : Map.of("success", false, "error", "Không nhận được phản hồi từ Worker"));
        } catch (HttpStatusCodeException e) {
            log.warn("Worker trả lỗi khi trích xuất video: {}", e.getResponseBodyAsString());
            return ResponseEntity.ok(Map.of("success", false, "error", e.getResponseBodyAsString()));
        } catch (Exception e) {
            log.error("Lỗi khi gọi Worker trích xuất video: {}", e.getMessage());
            return ResponseEntity.ok(Map.of("success", false, "error", e.getMessage()));
        }
    }

    @SuppressWarnings("unchecked")
    @PostMapping("/scrape-article")
    public ResponseEntity<Map<String, Object>> scrapeArticle(@RequestBody Map<String, String> body) {
        String url = body != null ? body.get("url") : null;
        if (url != null && (url.contains("reddit.com") || url.contains("redd.it"))) {
            try {
                Map<String, Object> rPost = redditService.fetchSinglePost(url.trim());
                List<String> mediaUrls = (List<String>) rPost.getOrDefault("mediaUrls", List.of());
                String coverImage = (String) rPost.get("previewCover");
                if (coverImage == null && !mediaUrls.isEmpty()) {
                    coverImage = mediaUrls.get(0);
                }
                List<Map<String, String>> images = mediaUrls.stream()
                        .map(mUrl -> Map.of("url", mUrl, "caption", ""))
                        .toList();
                String caption = (String) rPost.getOrDefault("caption", "");
                String title = caption.contains("\n") ? caption.substring(0, caption.indexOf("\n")).trim() : caption;
                if (title.isBlank()) title = "Reddit " + rPost.getOrDefault("subreddit", "");

                Map<String, Object> res = new HashMap<>();
                res.put("success", true);
                res.put("url", url);
                res.put("title", title);
                res.put("sapo", "");
                res.put("content", caption);
                res.put("coverImage", coverImage != null ? coverImage : "");
                res.put("images", images);
                res.put("siteName", "Reddit " + rPost.getOrDefault("subreddit", ""));
                res.put("domain", "reddit.com");
                return ResponseEntity.ok(res);
            } catch (Exception re) {
                log.warn("Lỗi cào Reddit bài đơn: {}", re.getMessage());
                return ResponseEntity.ok(Map.of("success", false, "error", "Không thể lấy bài Reddit: " + re.getMessage()));
            }
        }
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            HttpEntity<Map<String, String>> request = new HttpEntity<>(body, headers);
            Map<String, Object> response = restTemplate.postForObject(
                    LocalServices.WORKER_BASE + "/api/scrape-article", request, Map.class);
            return ResponseEntity.ok(response);
        } catch (HttpStatusCodeException e) {
            log.warn("Worker trả lỗi khi cào bài báo: {}", e.getResponseBodyAsString());
            return ResponseEntity.status(e.getStatusCode()).body(Map.of("success", false, "error", e.getResponseBodyAsString()));
        } catch (Exception e) {
            log.error("Lỗi khi gọi Worker cào bài báo: {}", e.getMessage());
            return ResponseEntity.internalServerError().body(Map.of("success", false, "error", e.getMessage()));
        }
    }

    @SuppressWarnings("unchecked")
    @PostMapping("/scrape-category-links")
    public ResponseEntity<Map<String, Object>> scrapeCategoryLinks(@RequestBody Map<String, Object> body) {
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            HttpEntity<Map<String, Object>> request = new HttpEntity<>(body, headers);
            Map<String, Object> response = restTemplate.postForObject(
                    LocalServices.WORKER_BASE + "/api/scrape-category-links", request, Map.class);
            return ResponseEntity.ok(response);
        } catch (HttpStatusCodeException e) {
            log.warn("Worker trả lỗi khi quét chuyên mục bài báo: {}", e.getResponseBodyAsString());
            return ResponseEntity.status(e.getStatusCode()).body(Map.of("success", false, "error", e.getResponseBodyAsString()));
        } catch (Exception e) {
            log.error("Lỗi khi gọi Worker quét chuyên mục bài báo: {}", e.getMessage());
            return ResponseEntity.internalServerError().body(Map.of("success", false, "error", e.getMessage()));
        }
    }

    @SuppressWarnings("unchecked")
    @PostMapping("/parse-rss")
    public ResponseEntity<Map<String, Object>> parseRssFeed(@RequestBody Map<String, Object> body) {
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            HttpEntity<Map<String, Object>> request = new HttpEntity<>(body, headers);
            Map<String, Object> response = restTemplate.postForObject(
                    LocalServices.WORKER_BASE + "/api/parse-rss", request, Map.class);
            return ResponseEntity.ok(response);
        } catch (HttpStatusCodeException e) {
            log.warn("Worker trả lỗi khi đọc RSS feed: {}", e.getResponseBodyAsString());
            return ResponseEntity.status(e.getStatusCode()).body(Map.of("success", false, "error", e.getResponseBodyAsString()));
        } catch (Exception e) {
            log.error("Lỗi khi gọi Worker đọc RSS feed: {}", e.getMessage());
            return ResponseEntity.internalServerError().body(Map.of("success", false, "error", e.getMessage()));
        }
    }

    private boolean containsChinese(String text) {
        if (text == null) return false;
        for (char c : text.toCharArray()) {
            Character.UnicodeScript sc = Character.UnicodeScript.of(c);
            if (sc == Character.UnicodeScript.HAN) return true;
        }
        return false;
    }

    /** Viết lại bài báo/tin tức BĐS bằng Gemini AI theo phong cách lựa chọn */
    @PostMapping("/rewrite-article-ai")
    public ResponseEntity<Map<String, Object>> rewriteArticleAi(@RequestBody Map<String, String> body) {
        String title = body.get("title");
        String sapo = body.get("sapo");
        String content = body.get("content");
        String style = body.get("style");
        String apiKey = body.get("apiKey");

        if ((content == null || content.trim().isEmpty()) && (title == null || title.trim().isEmpty())) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Thiếu nội dung hoặc tiêu đề bài báo để AI xử lý"));
        }

        try {
            String rewrittenContent = geminiService.rewriteRealEstateArticle(title, sapo, content, style, body.get("source"), apiKey);
            return ResponseEntity.ok(Map.of("success", true, "rewrittenContent", rewrittenContent));
        } catch (Exception e) {
            log.error("Lỗi khi Gemini AI viết lại bài báo BĐS: {}", e.getMessage());
            return ResponseEntity.internalServerError().body(Map.of("success", false, "error", e.getMessage()));
        }
    }

    /** Viết lại bài đăng Viral (Facebook/Threads) bằng Gemini AI */
    @PostMapping("/gemini-rewrite")
    public ResponseEntity<Map<String, Object>> geminiRewrite(@RequestBody Map<String, String> body) {
        String content = body.getOrDefault("content", "").trim();
        String mode = body.getOrDefault("mode", "REWRITE").trim();
        String platform = body.getOrDefault("platform", "FACEBOOK").trim();
        String apiKey = body.get("apiKey");

        if (content.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Chưa có nội dung để AI xử lý"));
        }

        try {
            String rewritten = geminiService.rewriteViralPost(content, platform, mode,
                    "true".equalsIgnoreCase(body.get("keepLanguage")), apiKey);
            return ResponseEntity.ok(Map.of("success", true, "rewritten", rewritten));
        } catch (IllegalStateException e) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", e.getMessage()));
        } catch (Exception e) {
            log.warn("Gemini rewrite error: {}", e.getMessage());
            return ResponseEntity.internalServerError().body(Map.of("success", false, "error", "Lỗi AI: " + e.getMessage()));
        }
    }

    /** Dùng Gemini AI để phân tích, chấm điểm chất lượng (1-100) và lọc bài viết cào được */
    @SuppressWarnings("unchecked")
    @PostMapping("/gemini-curate-posts")
    public ResponseEntity<Map<String, Object>> geminiCuratePosts(@RequestBody Map<String, Object> body) {
        List<Map<String, Object>> posts = (List<Map<String, Object>>) body.get("posts");
        String topic = (String) body.getOrDefault("topic", "Nội dung chất lượng");
        String apiKey = (String) body.get("apiKey");

        if (posts == null || posts.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Danh sách bài viết trống"));
        }

        try {
            List<Map<String, Object>> curated = geminiService.curateAndScoreViralPosts(posts, topic, apiKey);
            return ResponseEntity.ok(Map.of("success", true, "items", curated));
        } catch (Exception e) {
            log.error("Lỗi Gemini Curate Posts: {}", e.getMessage());
            return ResponseEntity.internalServerError().body(Map.of("success", false, "error", e.getMessage()));
        }
    }


    /** Bài mới nhất của page/group công khai, đọc không cần nick. Không ném lỗi: hỏng thì success=false. */
    @SuppressWarnings("unchecked")
    public Map<String, Object> peekFacebook(String url) {
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            Map<String, Object> r = restTemplate.postForObject(workerRouterService.getScrapingWorkerUrl("/api/peek-facebook"),
                    new HttpEntity<>(Map.of("url", url), headers), Map.class);
            return r != null ? r : Map.of("success", false);
        } catch (Exception e) {
            return Map.of("success", false, "blocked", true, "error", String.valueOf(e.getMessage()));
        }
    }

    @SuppressWarnings("unchecked")
    @PostMapping("/hunt-threads")
    public ResponseEntity<Map<String, Object>> huntThreads(@RequestBody Map<String, Object> body) {
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            HttpEntity<Map<String, Object>> request = new HttpEntity<>(body, headers);
            Map<String, Object> response = restTemplate.postForObject(
                    workerRouterService.getScrapingWorkerUrl("/api/hunt-threads"), request, Map.class);
            if (response != null && Boolean.TRUE.equals(response.get("success")) && response.get("items") instanceof List) {
                List<Map<String, Object>> items = (List<Map<String, Object>>) response.get("items");
                try {
                    // 1000 bài gần nhất như nhánh Facebook (trước findAll() cả bảng hàng đợi mỗi lần săn)
                    List<com.autopost.saas.entity.PostQueue> allPosts = postQueueRepository.findTop1000ByOrderByIdDesc();
                    // Link: so theo mã bài trên cả lịch sử (hàng đợi thường lưu threads.com, kết quả tìm là threads.net)
                    Map<String, String> usedCodes = new java.util.HashMap<>();
                    for (Object[] row : postQueueRepository.findThreadsLinks()) {
                        String code = com.autopost.saas.util.ThreadsPostIds.code((String) row[0]);
                        if (code != null) usedCodes.put(code, row[1] == null ? "PUBLISHED" : row[1].toString());
                    }
                    int alreadyCount = 0;
                    for (Map<String, Object> item : items) {
                        String url = (String) item.get("url");
                        String caption = (String) item.get("caption");
                        if (caption == null) caption = (String) item.get("content");
                        String status = usedCodes.get(com.autopost.saas.util.ThreadsPostIds.code(url));
                        boolean already = status != null;
                        if (!already && caption != null && !caption.isBlank()) {
                            for (com.autopost.saas.entity.PostQueue pq : allPosts) {
                                if (com.autopost.saas.util.FacebookPostIds.isSameContent(caption, pq.getContent())) {
                                    already = true;
                                    status = pq.getStatus();
                                    break;
                                }
                            }
                        }
                        item.put("isAlreadyImported", already);
                        if (already) {
                            alreadyCount++;
                            item.put("postStatus", status != null ? status : "PUBLISHED");
                        }
                    }
                    response.put("alreadyImportedCount", alreadyCount);
                } catch (Exception ex) {
                    log.warn("Không thể kiểm tra trùng Threads: {}", ex.getMessage());
                }
            }
            return ResponseEntity.ok(response != null ? response : Map.of("success", false, "error", "Không nhận được phản hồi từ Worker"));
        } catch (Exception e) {
            log.error("Lỗi khi gọi Worker hunt-threads: {}", e.getMessage());
            return ResponseEntity.internalServerError().body(Map.of("success", false, "error", e.getMessage()));
        }
    }

    @SuppressWarnings("unchecked")
    @PostMapping("/hunt-groups-by-keyword")
    public ResponseEntity<Map<String, Object>> huntGroupsByKeyword(@RequestBody Map<String, Object> body) {
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            Map<String, Object> reqBody = new java.util.HashMap<>(body);
            List<String> cookies = scanCookiesFor((String) reqBody.get("cookieString"), null);
            Map<String, Object> response = null;
            // Nick đã đăng xuất (hoặc bị Facebook trả trang trống) thì tìm lại bằng nick khác
            for (int i = 0; i < Math.max(1, Math.min(3, cookies.size())); i++) {
                if (!cookies.isEmpty()) reqBody.put("cookieString", cookies.get(i));
                response = restTemplate.postForObject(LocalServices.WORKER_BASE + "/api/hunt-facebook-groups-by-keyword",
                        new HttpEntity<>(reqBody, headers), Map.class);
                if (response != null && response.get("groups") instanceof List<?> groups && !groups.isEmpty()) break;
                if (response != null && Boolean.TRUE.equals(response.get("loggedOut"))) coolDownScanCookie((String) reqBody.get("cookieString"));
            }
            return ResponseEntity.ok(response != null ? response : Map.of("success", false, "error", "Không nhận được phản hồi từ Worker"));
        } catch (Exception e) {
            log.error("Lỗi khi gọi Worker hunt-groups-by-keyword: {}", e.getMessage());
            return ResponseEntity.internalServerError().body(Map.of("success", false, "error", e.getMessage()));
        }
    }



    @SuppressWarnings("unchecked")
    @PostMapping("/hunt-tiktok-channel")
    public ResponseEntity<Map<String, Object>> huntTikTokChannel(@RequestBody Map<String, Object> body) {
        try {
            Map<String, Object> reqBody = new java.util.HashMap<>(body);
            // Thu thập các link / ID TikTok đã có trong Lịch Đăng (post_queue)
            java.util.Map<String, String> existingPostsMap = new java.util.HashMap<>();
            java.util.List<String> excludeIds = new java.util.ArrayList<>();
            try {
                List<com.autopost.saas.entity.PostQueue> allPosts = postQueueRepository.findAll();
                for (com.autopost.saas.entity.PostQueue pq : allPosts) {
                    if (pq.getOriginalUrl() != null && !pq.getOriginalUrl().isBlank()) {
                        String orig = pq.getOriginalUrl().trim();
                        String status = pq.getStatus() != null ? pq.getStatus() : "PENDING";
                        existingPostsMap.put(orig.toLowerCase(), status);
                        String tId = extractTikTokVideoId(orig);
                        if (tId != null) {
                            existingPostsMap.put(tId, status);
                            excludeIds.add(tId);
                        }
                    }
                }
                reqBody.put("excludeIds", excludeIds);
            } catch (Exception ex) {
                log.warn("Không thể lấy danh sách bài TikTok đã đăng: {}", ex.getMessage());
            }

            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            HttpEntity<Map<String, Object>> request = new HttpEntity<>(reqBody, headers);
            Map<String, Object> response = restTemplate.postForObject(
                    LocalServices.WORKER_BASE + "/api/hunt-tiktok-channel", request, Map.class);

            if (response != null && Boolean.TRUE.equals(response.get("success")) && response.get("items") instanceof List) {
                List<Map<String, Object>> items = (List<Map<String, Object>>) response.get("items");
                int alreadyImportedCount = 0;
                for (Map<String, Object> item : items) {
                    String vId = item.get("id") != null ? item.get("id").toString().trim() : "";
                    String vUrl = item.get("url") != null ? item.get("url").toString().trim() : "";
                    boolean already = false;
                    String status = null;

                    if (!vId.isBlank() && existingPostsMap.containsKey(vId)) {
                        already = true;
                        status = existingPostsMap.get(vId);
                    } else if (!vUrl.isBlank() && existingPostsMap.containsKey(vUrl.toLowerCase())) {
                        already = true;
                        status = existingPostsMap.get(vUrl.toLowerCase());
                    } else {
                        for (Map.Entry<String, String> entry : existingPostsMap.entrySet()) {
                            if (isSameTikTokVideo(vId, vUrl, entry.getKey())) {
                                already = true;
                                status = entry.getValue();
                                break;
                            }
                        }
                    }

                    item.put("isAlreadyImported", already);
                    if (status != null) {
                        item.put("postStatus", status);
                    }
                    if (already) {
                        alreadyImportedCount++;
                    }
                }
                response.put("alreadyImportedCount", alreadyImportedCount);
                log.info("🎯 Quét TikTok xong: {} video, trong đó {} video ĐÃ TỪNG ĐĂNG / ĐÃ CÓ trong lịch.", items.size(), alreadyImportedCount);
            }
            return ResponseEntity.ok(response);
        } catch (Exception e) {
            log.error("Lỗi gọi Worker hunt-tiktok-channel: {}", e.getMessage());
            return ResponseEntity.internalServerError().body(Map.of("success", false, "error", e.getMessage()));
        }
    }

    @SuppressWarnings("unchecked")
    @PostMapping("/post-tiktok")
    public ResponseEntity<Map<String, Object>> postTikTok(@RequestBody Map<String, Object> body) {
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            HttpEntity<Map<String, Object>> request = new HttpEntity<>(body, headers);
            Map<String, Object> response = restTemplate.postForObject(
                    LocalServices.WORKER_BASE + "/api/post-tiktok", request, Map.class);
            return ResponseEntity.ok(response);
        } catch (Exception e) {
            log.error("Lỗi gọi Worker post-tiktok: {}", e.getMessage());
            return ResponseEntity.internalServerError().body(Map.of("success", false, "error", e.getMessage()));
        }
    }

    @SuppressWarnings("unchecked")
    private static final int MAX_SCAN_NICK_TRIES = 6;
    /** Quét được từ ngần này bài trở xuống thì coi là nick chỉ thấy phần xem trước của nhóm. */
    static final int SPARSE_ITEMS = 2;
    private static final int MAX_SPARSE_RETRIES = 2;

    private static int itemCount(Map<String, Object> response) {
        return response != null && response.get("items") instanceof List<?> l ? l.size() : 0;
    }

    /**
     * Có nên quét lại bằng nick khác không. Cào liên tục (có knownUrls) thì vài bài là bình thường vì dừng ở bài đã
     * biết, chỉ thử lại khi không ra bài nào. Lọc theo ngày cũng có thể ít bài thật nên không coi là thiếu.
     */
    static boolean shouldTryAnotherNick(Map<String, Object> req, int found, int targetLimit, boolean dateMode) {
        if (isKeywordSearch(req)) return found == 0; // có nick bị Facebook trả trang tìm kiếm trống
        if (!Boolean.TRUE.equals(req.get("readTimes"))) return false;
        if (found == 0) return true;
        boolean incremental = req.get("knownUrls") instanceof java.util.Collection<?> known && !known.isEmpty();
        return !incremental && !dateMode && targetLimit > SPARSE_ITEMS && found <= SPARSE_ITEMS;
    }

    /** Săn theo từ khoá trên toàn Facebook (không chỉ định group/page). */
    static boolean isKeywordSearch(Map<String, Object> req) {
        return blank(req.get("groupUrl")) && !blank(req.get("keyword"));
    }

    private static boolean blank(Object o) {
        return o == null || o.toString().isBlank();
    }

    /** Nick đang chọn đứng đầu, theo sau là các nick khác (mỗi c_user một lần) để đổi khi nick đầu không ra bài. */
    static List<String> chosenFirst(String chosen, List<String> others) {
        String cUser = com.autopost.saas.service.SocialAccountService.extractCUser(chosen);
        List<String> out = new java.util.ArrayList<>(List.of(chosen));
        for (String c : others) {
            if (!java.util.Objects.equals(cUser, com.autopost.saas.service.SocialAccountService.extractCUser(c))) out.add(c);
        }
        return out;
    }

    /** Nghỉ tăng dần khi bị đăng xuất + trần số lượt mở nguồn mỗi giờ cho từng nick cào. */
    private final com.autopost.saas.service.ScanNickLimits nickLimits = new com.autopost.saas.service.ScanNickLimits();
    /** Mã trả về khi lượt cào tự động phải chờ vì mọi nick đã đủ lượt trong giờ. */
    public static final String SCAN_NICK_BUSY = "SCAN_NICK_BUSY";
    private final java.util.concurrent.atomic.AtomicInteger scanCookieCursor = new java.util.concurrent.atomic.AtomicInteger();

    /**
     * Cookie Facebook để cào: chỉ lấy cookie thật có c_user (bỏ Threads/TikTok/Graph token), tokenStatus OK,
     * nick không tạm dừng, không đang bị tạm bỏ qua; mỗi c_user một lần; xoay vòng để không dồn vào một nick.
     */
    private List<String> pickScanCookies() {
        return pickScanCookies(null);
    }

    /** Nick người dùng chọn đứng đầu (trừ khi vừa bị Facebook đăng xuất), sau đó là các nick khác để đổi khi cần. */
    private List<String> scanCookiesFor(String chosen, Object url) {
        List<String> others = pickScanCookies(url);
        if (blank(chosen)) return others;
        return isCoolingDown(chosen) && !others.isEmpty() ? others : chosenFirst(chosen, others);
    }

    /** Trả số giờ cookie này phải nghỉ. */
    private long coolDownScanCookie(String cookie) {
        return blank(cookie) ? 0 : nickLimits.loggedOut(cookie, System.currentTimeMillis());
    }

    private boolean isCoolingDown(String cookie) {
        return nickLimits.resting(cookie, System.currentTimeMillis());
    }

    /** Nick đang mở Facebook để cào: luồng khác ưu tiên nick rảnh. */
    private final java.util.Set<String> scanCookiesInUse = java.util.concurrent.ConcurrentHashMap.newKeySet();
    /** "link|c_user" → tạm bỏ qua: nick không phải thành viên group kín này. */
    private final Map<String, Long> groupNoAccessUntil = new java.util.concurrent.ConcurrentHashMap<>();
    private static final long GROUP_NO_ACCESS_MS = 6 * 60 * 60 * 1000L;

    private static String accessKey(Object url, String cUser) {
        return String.valueOf(url).trim().replaceAll("[?#].*$", "").replaceAll("/+$", "").toLowerCase() + "|" + cUser;
    }

    /** Số nick đang dùng được để cào. */
    public int usableScanNickCount() {
        return usableScanCookies().size();
    }

    /** Số nick chắc chắn còn cào được: không tính nick vừa bị đăng xuất và chưa cào lại được lần nào. */
    public int healthyScanNickCount() {
        return (int) usableScanCookies().stream().filter(c -> !nickLimits.suspect(c)).count();
    }

    /** Có nick nhưng nick nào cũng đã đủ lượt trong giờ → vòng cào tự động nên chờ. */
    public boolean scanNicksSpent() {
        List<String> list = usableScanCookies();
        return !list.isEmpty() && list.stream().allMatch(this::isSpent);
    }

    private boolean isSpent(String cookie) {
        return nickLimits.spent(com.autopost.saas.service.SocialAccountService.extractCUser(cookie), System.currentTimeMillis());
    }

    /** Còn lượt trước, vào được link này, đang rảnh, rồi tới nick người dùng ưu tiên để cào; còn lại xoay vòng. */
    private List<String> pickScanCookies(Object url) {
        List<String> list = usableScanCookies();
        if (list.size() > 1) java.util.Collections.rotate(list, -Math.floorMod(scanCookieCursor.getAndIncrement(), list.size()));
        long now = System.currentTimeMillis();
        java.util.Set<String> preferred = nicksWithRole(SCAN_PREFER);
        Map<String, Integer> rank = new java.util.HashMap<>();
        for (String c : list) {
            String cUser = com.autopost.saas.service.SocialAccountService.extractCUser(c);
            Long until = url == null ? null : groupNoAccessUntil.get(accessKey(url, cUser));
            rank.put(c, (isSpent(c) ? 8 : 0) + (until != null && until > now ? 4 : 0)
                    + (scanCookiesInUse.contains(cUser) ? 2 : 0) + (preferred.contains(cUser) ? 0 : 1));
        }
        list.sort(java.util.Comparator.comparingInt(rank::get));
        return list;
    }

    private static final String SCAN_PREFER = com.autopost.saas.service.SocialAccountService.SCAN_PREFER;
    private static final String SCAN_NEVER = com.autopost.saas.service.SocialAccountService.SCAN_NEVER;

    /** Vai trò cào đặt ở một kết nối thì áp dụng cho cả nick (kết nối thêm sau cũng theo). */
    private java.util.Set<String> nicksWithRole(String role) {
        java.util.Set<String> out = new java.util.HashSet<>();
        socialAccountRepository.findAll().stream().filter(a -> role.equals(a.getScanRole())).forEach(a -> {
            String cUser = com.autopost.saas.service.SocialAccountService.extractCUser(a.getAccessToken());
            if (cUser != null) out.add(cUser);
        });
        return out;
    }

    private List<String> usableScanCookies() {
        Map<String, String> byCUser = new java.util.LinkedHashMap<>();
        try {
            java.util.Set<String> never = nicksWithRole(SCAN_NEVER);
            socialAccountRepository.findAll().stream()
                    .filter(a -> "OK".equalsIgnoreCase(a.getTokenStatus()) && !Boolean.TRUE.equals(a.getPaused()))
                    .filter(a -> a.getPlatform() == null || a.getPlatform().toUpperCase().startsWith("FACEBOOK"))
                    .sorted((a, b) -> Long.compare(b.getId(), a.getId()))
                    .forEach(a -> {
                        String c = a.getAccessToken();
                        String cUser = com.autopost.saas.service.SocialAccountService.extractCUser(c);
                        if (cUser == null || !c.contains("xs=") || never.contains(cUser)) return;
                        if (isCoolingDown(c)) return;
                        byCUser.putIfAbsent(cUser, c);
                    });
        } catch (Exception e) {
            log.warn("Không lấy được cookie để cào: {}", e.getMessage());
        }
        return new java.util.ArrayList<>(byCUser.values());
    }

    @PostMapping("/hunt-facebook-group")
    public ResponseEntity<Map<String, Object>> huntFacebookGroup(@RequestBody Map<String, Object> body) {
        try {
            Map<String, Object> reqBody = new java.util.HashMap<>(body);
            int targetLimit = 10;
            if (reqBody.get("limit") != null) {
                try {
                    targetLimit = Integer.parseInt(reqBody.get("limit").toString());
                } catch (Exception ignored) {}
            }
            // Worker đếm bài CHƯA ĐĂNG (loại trừ theo excludeUrls, excludeIds và excludeSnippets)
            // nên chuyển targetLimit trực tiếp sang Worker để Worker cuộn sâu đến khi đủ số bài MỚI yêu cầu
            int rawLimit = Math.min(Math.max(targetLimit, 5), 100);
            // Lọc theo ngày (dateFrom/dateTo dạng YYYY-MM-DD): Worker tự dừng khi cuộn qua ngày bắt đầu,
            // nên cho phép lấy nhiều hơn để vẫn đủ bài mới sau khi lọc trùng
            boolean dateMode = (reqBody.get("dateFrom") != null && !reqBody.get("dateFrom").toString().isBlank())
                    || (reqBody.get("dateTo") != null && !reqBody.get("dateTo").toString().isBlank());
            if (dateMode) {
                rawLimit = 200;
            }
            reqBody.put("limit", rawLimit);

            String cookieString = (String) reqBody.get("cookieString");
            boolean isProvidedCookieExpired = false;
            if (cookieString != null && !cookieString.isBlank()) {
                String cUser = com.autopost.saas.service.SocialAccountService.extractCUser(cookieString);
                if (cUser != null) {
                    isProvidedCookieExpired = socialAccountRepository.findAll().stream()
                            .anyMatch(a -> "EXPIRED".equalsIgnoreCase(a.getTokenStatus())
                                    && a.getAccessToken() != null
                                    && a.getAccessToken().contains("c_user=" + cUser));
                }
            }

            // Lượt cào tự động (không phải người dùng bấm) phải giữ trần lượt mở mỗi giờ của từng nick
            boolean background = Boolean.TRUE.equals(reqBody.remove("background"));
            // Tự chọn cookie (khi không truyền / cookie truyền vào đã hết hạn) — có thể thử lần lượt vài via
            List<String> fallbackCookies = java.util.Collections.emptyList();
            if (cookieString == null || cookieString.isBlank() || isProvidedCookieExpired) {
                fallbackCookies = pickScanCookies(reqBody.get("groupUrl"));
                if (background && !fallbackCookies.isEmpty()) {
                    fallbackCookies = fallbackCookies.stream().filter(c -> !isSpent(c)).toList();
                    if (fallbackCookies.isEmpty()) {
                        return ResponseEntity.ok(Map.of("success", false, "code", SCAN_NICK_BUSY,
                                "error", "Các nick đã đủ lượt cào trong giờ này, tự cào lại sau"));
                    }
                }
                if (!fallbackCookies.isEmpty()) {
                    cookieString = fallbackCookies.get(0);
                    reqBody.put("cookieString", cookieString);
                }
            } else {
                fallbackCookies = scanCookiesFor(cookieString, reqBody.get("groupUrl"));
                if (!fallbackCookies.isEmpty()) reqBody.put("cookieString", fallbackCookies.get(0));
            }

            // Lấy danh sách URL, ID và trích đoạn nội dung các bài viết đã có trong Lịch Đăng để báo cho Worker cuộn sâu lấy đủ số bài MỚI chưa đăng
            java.util.Set<String> existingUrls = new java.util.HashSet<>();
            java.util.Set<String> existingIds = new java.util.HashSet<>();
            java.util.List<String> existingSnippets = new java.util.ArrayList<>();
            List<com.autopost.saas.entity.PostQueue> allPosts = java.util.Collections.emptyList();
            try {
                allPosts = postQueueRepository.findTop1000ByOrderByIdDesc();
                for (com.autopost.saas.entity.PostQueue pq : allPosts) {
                    if (pq.getOriginalUrl() != null && !pq.getOriginalUrl().isBlank()) {
                        String orig = pq.getOriginalUrl().trim();
                        existingUrls.add(orig);
                        String id = com.autopost.saas.util.FacebookPostIds.extractPostId(orig);
                        if (id != null && !id.isBlank()) existingIds.add(id);
                    }
                    if (pq.getPublishedPostUrl() != null && !pq.getPublishedPostUrl().isBlank()) {
                        String pub = pq.getPublishedPostUrl().trim();
                        existingUrls.add(pub);
                        String id = com.autopost.saas.util.FacebookPostIds.extractPostId(pub);
                        if (id != null && !id.isBlank()) existingIds.add(id);
                    }
                    if (pq.getContent() != null && !pq.getContent().isBlank()) {
                        String clean = com.autopost.saas.util.FacebookPostIds.normalizeContentForDedup(pq.getContent());
                        if (clean.length() >= 30) {
                            existingSnippets.add(clean.substring(0, Math.min(clean.length(), 100)));
                        }
                    }
                }
                reqBody.put("excludeUrls", new java.util.ArrayList<>(existingUrls));
                reqBody.put("excludeIds", new java.util.ArrayList<>(existingIds));
                reqBody.put("excludeSnippets", existingSnippets);
            } catch (Exception ex) {
                log.warn("Không thể lấy danh sách bài đã đăng: {}", ex.getMessage());
            }

            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            Map<String, Object> response = null;
            String scanCUserBefore = null;
            int attempts = Math.max(1, Math.min(MAX_SCAN_NICK_TRIES, fallbackCookies.size()));
            for (int attempt = 0; attempt < attempts; attempt++) {
                if (attempt > 0) reqBody.put("cookieString", fallbackCookies.get(attempt));
                HttpEntity<Map<String, Object>> request = new HttpEntity<>(reqBody, headers);
                String scanCUser = com.autopost.saas.service.SocialAccountService.extractCUser((String) reqBody.get("cookieString"));
                boolean marked = scanCUser != null && scanCookiesInUse.add(scanCUser);
                nickLimits.opened(scanCUser, System.currentTimeMillis());
                try {
                    Map<String, Object> got = restTemplate.postForObject(
                            workerRouterService.getScrapingWorkerUrl("/api/hunt-facebook-group"), request, Map.class);
                    nickLimits.worked((String) reqBody.get("cookieString"));
                    int before = itemCount(response), now = itemCount(got);
                    // Giữ kết quả nhiều bài hơn; nick thấy ít hẳn (nhóm chỉ hiện bài xem trước) thì lần sau xếp cuối
                    boolean firstWasSparse = response != null && now > Math.max(SPARSE_ITEMS, before);
                    if (firstWasSparse && scanCUserBefore != null) {
                        groupNoAccessUntil.put(accessKey(reqBody.get("groupUrl"), scanCUserBefore), System.currentTimeMillis() + GROUP_NO_ACCESS_MS);
                    }
                    if (response == null || now > before) response = got;
                    scanCUserBefore = scanCUser;
                    if (shouldTryAnotherNick(reqBody, now, targetLimit, dateMode) && attempt < MAX_SPARSE_RETRIES && attempt + 1 < attempts) {
                        log.info("Quét {} chỉ thấy {} bài với nick này, thử nick khác", reqBody.get("groupUrl"), now);
                        continue;
                    }
                    break;
                } catch (HttpStatusCodeException hse) {
                    String err = hse.getResponseBodyAsString();
                    boolean cookieDead = err != null && (err.contains("hết hạn") || err.contains("đăng xuất") || err.contains("checkpoint"));
                    if (response != null) break; // nick trước đã trả lời (không có bài) → giữ kết quả đó
                    boolean noAccess = err != null && err.contains("PRIVATE_GROUP_NO_ACCESS");
                    if (noAccess && scanCUser != null && !fallbackCookies.isEmpty()) {
                        groupNoAccessUntil.put(accessKey(reqBody.get("groupUrl"), scanCUser), System.currentTimeMillis() + GROUP_NO_ACCESS_MS);
                        log.info("Nick c_user={} chưa vào nhóm {}{}", scanCUser, reqBody.get("groupUrl"), attempt + 1 < attempts ? ", thử nick khác" : "");
                        if (attempt + 1 >= attempts) throw hse;
                        continue;
                    }
                    if (!cookieDead || fallbackCookies.isEmpty()) throw hse;
                    long restHours = coolDownScanCookie((String) reqBody.get("cookieString"));
                    log.warn("Cookie quét c_user={} đã chết khi cào — tạm bỏ qua cookie này {}h{}", scanCUser, restHours, attempt + 1 < attempts ? ", thử via khác" : "");
                    if (attempt + 1 >= attempts) throw hse;
                } finally {
                    if (marked) scanCookiesInUse.remove(scanCUser);
                }
            }

            if (response != null && Boolean.TRUE.equals(response.get("success")) && response.get("items") instanceof List) {
                List<Map<String, Object>> items = (List<Map<String, Object>>) response.get("items");
                try {
                    int alreadyCount = 0;
                    for (Map<String, Object> item : items) {
                        String url = (String) item.get("url");
                        String caption = (String) item.get("caption");
                        if (caption == null) caption = (String) item.get("content");
                        if (caption == null) caption = (String) item.get("title");

                        boolean alreadyImported = false;
                        String postStatus = null;

                        // 1. Kiểm tra theo URL và Post ID Facebook
                        if (url != null && !url.isBlank()) {
                            String trimmedUrl = url.trim();
                            for (com.autopost.saas.entity.PostQueue pq : allPosts) {
                                if (isSameFacebookPostUrl(trimmedUrl, pq.getOriginalUrl())
                                        || isSameFacebookPostUrl(trimmedUrl, pq.getPublishedPostUrl())) {
                                    alreadyImported = true;
                                    postStatus = pq.getStatus();
                                    break;
                                }
                            }
                        }

                        // 2. Kiểm tra theo nội dung Caption / Content (so trùng triệt để giữa link share và permalink)
                        if (!alreadyImported && caption != null && !caption.isBlank()) {
                            for (com.autopost.saas.entity.PostQueue pq : allPosts) {
                                if (com.autopost.saas.util.FacebookPostIds.isSameContent(caption, pq.getContent())
                                        || com.autopost.saas.util.FacebookPostIds.isSameContent(caption, pq.getTitle())) {
                                    alreadyImported = true;
                                    postStatus = pq.getStatus();
                                    break;
                                }
                            }
                        }

                        // 3. Nếu Worker đã đánh dấu trùng từ trước qua excludeIds/excludeSnippets
                        if (!alreadyImported && Boolean.TRUE.equals(item.get("isAlreadyImported"))) {
                            alreadyImported = true;
                        }

                        item.put("isAlreadyImported", alreadyImported);
                        if (alreadyImported) {
                            alreadyCount++;
                            item.put("postStatus", postStatus != null ? postStatus : "PUBLISHED");
                        }
                    }
                    response.put("alreadyImportedCount", alreadyCount);
                    log.info("🎯 Kiểm tra trùng Facebook: tổng {} bài, có {} bài ĐÃ TỪNG ĐĂNG / ĐÃ CÓ trong lịch.", items.size(), alreadyCount);
                } catch (Exception ex) {
                    log.warn("Không thể kiểm tra trùng bài viết: {}", ex.getMessage());
                }
            }
            return ResponseEntity.ok(response);
        } catch (HttpStatusCodeException hse) {
            String errorMsg = hse.getResponseBodyAsString();
            try {
                com.fasterxml.jackson.databind.ObjectMapper mapper = new com.fasterxml.jackson.databind.ObjectMapper();
                Map<?, ?> errMap = mapper.readValue(errorMsg, Map.class);
                if (errMap.get("error") != null) {
                    errorMsg = errMap.get("error").toString();
                }
            } catch (Exception ignored) {}
            log.error("Lỗi gọi Worker hunt-facebook-group: {}", errorMsg);
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", errorMsg));
        } catch (Exception e) {
            log.error("Lỗi gọi Worker hunt-facebook-group: {}", e.getMessage());
            return ResponseEntity.internalServerError().body(Map.of("success", false, "error", e.getMessage()));
        }
    }

    /**
     * Lấy danh sách video đã đăng trên Fanpage qua Graph API
     * GET /api/tools/page-videos?pageId=...&accessToken=...
     */
    @GetMapping("/page-videos")
    public ResponseEntity<Map<String, Object>> getPageVideos(
            @RequestParam String pageId,
            @RequestParam String accessToken) {
        try {
            Map<String, Object> result = facebookGraphApiService.getPageVideos(pageId, accessToken);
            return ResponseEntity.ok(result);
        } catch (Exception e) {
            log.error("Lỗi lấy video Fanpage: {}", e.getMessage());
            return ResponseEntity.internalServerError().body(Map.of("success", false, "error", e.getMessage()));
        }
    }

    /**
     * Đăng chéo một video đã tải lên sang các Fanpage khác
     * POST /api/tools/crosspost-video
     * Body: { videoId, originalAccessToken, targetPages: [{pageId, accessToken, title?, description?}] }
     */
    @SuppressWarnings("unchecked")
    @PostMapping("/crosspost-video")
    public ResponseEntity<Map<String, Object>> crosspostVideo(@RequestBody Map<String, Object> body) {
        try {
            String videoId = (String) body.get("videoId");
            String originalAccessToken = (String) body.get("originalAccessToken");
            List<Map<String, String>> targetPages = (List<Map<String, String>>) body.get("targetPages");

            if (videoId == null || originalAccessToken == null || targetPages == null || targetPages.isEmpty()) {
                return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Thiếu videoId, originalAccessToken hoặc targetPages"));
            }

            // Bước 1: Enable crossposting cho tất cả target pages
            List<String> targetPageIds = targetPages.stream().map(p -> p.get("pageId")).toList();
            facebookGraphApiService.allowVideoCrossposting(videoId, originalAccessToken, targetPageIds);

            // Bước 2: Crosspost sang từng trang
            int success = 0;
            for (Map<String, String> target : targetPages) {
                String targetPageId = target.get("pageId");
                String targetToken = target.get("accessToken");
                String title = target.get("title");
                String description = target.get("description");
                Map<String, Object> res = facebookGraphApiService.crosspostVideo(targetPageId, targetToken, videoId, title, description);
                if (res != null && res.containsKey("id")) {
                    success++;
                    log.info("✅ Đăng chéo thành công sang Fanpage {} (PostID: {})", targetPageId, res.get("id"));
                }
            }
            return ResponseEntity.ok(Map.of("success", true, "crosspostedCount", success, "totalTargets", targetPages.size()));
        } catch (Exception e) {
            log.error("Lỗi khi Đăng Chéo Video: {}", e.getMessage());
            return ResponseEntity.internalServerError().body(Map.of("success", false, "error", e.getMessage()));
        }
    }

    /**
     * Cho phép crosspost video sang tất cả trang trong Business Manager
     * POST /api/tools/allow-bm-crosspost
     * Body: { videoId, accessToken }
     */
    @PostMapping("/allow-bm-crosspost")
    public ResponseEntity<Map<String, Object>> allowBmCrosspost(@RequestBody Map<String, String> body) {
        try {
            String videoId = body.get("videoId");
            String accessToken = body.get("accessToken");
            String url = "https://graph.facebook.com/v26.0/" + videoId + "?allow_bm_crossposting=true&access_token=" + accessToken;
            Map result = restTemplate.postForObject(url, null, Map.class);
            return ResponseEntity.ok(result != null ? result : Map.of("success", false));
        } catch (Exception e) {
            return ResponseEntity.internalServerError().body(Map.of("success", false, "error", e.getMessage()));
        }
    }

    private boolean isSameFacebookPostUrl(String url1, String url2) {
        return com.autopost.saas.util.FacebookPostIds.isSameFacebookPostUrl(url1, url2);
    }

    private String extractTikTokVideoId(String url) {
        return com.autopost.saas.util.FacebookPostIds.extractTikTokVideoId(url);
    }

    private boolean isSameTikTokVideo(String targetId, String targetUrl, String existingUrl) {
        return com.autopost.saas.util.FacebookPostIds.isSameTikTokVideo(targetId, targetUrl, existingUrl);
    }
}

