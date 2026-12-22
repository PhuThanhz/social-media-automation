package com.autopost.saas.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Đọc RSS của báo (VnExpress, Tuổi Trẻ, Dân trí, Thanh Niên, Kenh14, CafeF…) — không cần worker/cookie,
 * gần như không tốn chi phí. Đọc bằng regex thay vì XML parser vì RSS báo Việt hay có entity HTML lỗi.
 */
@Service
@Slf4j
public class RssFeedService {

    private static final String UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36";
    private static final Pattern ITEM = Pattern.compile("<item[\\s>].*?</item>|<entry[\\s>].*?</entry>", Pattern.DOTALL | Pattern.CASE_INSENSITIVE);
    private static final Pattern ATOM_LINK = Pattern.compile("<link[^>]*?href=[\"']([^\"']+)[\"'][^>]*>", Pattern.CASE_INSENSITIVE);
    private static final Pattern THUMB = Pattern.compile("<media:thumbnail[^>]+url=[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE);
    private static final Pattern IMG = Pattern.compile("<img[^>]+src=[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE);
    private static final Pattern POSTER = Pattern.compile("<video[^>]+poster=[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE);
    private static final Pattern VIDEO_SRC = Pattern.compile("<(?:video|source)[^>]+src=[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE);
    private static final Pattern ENCLOSURE = Pattern.compile("<(?:enclosure|media:content|media:thumbnail)[^>]+url=[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE);

    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .followRedirects(HttpClient.Redirect.NORMAL)
            .build();

    /** Nguồn "Tin theo từ khoá": RSS tìm kiếm Bing News (link thẳng tới bài báo gốc, có ảnh + tên báo). */
    public static String newsSearchUrl(String keyword) {
        return "https://www.bing.com/news/search?format=rss&setlang=vi-VN&cc=VN&q="
                + java.net.URLEncoder.encode(keyword.trim(), StandardCharsets.UTF_8);
    }

    public static boolean isRssUrl(String url) {
        if (url == null) return false;
        String u = url.toLowerCase();
        return u.startsWith("http") && (u.endsWith(".rss") || u.contains("/rss/") || u.endsWith("/rss") || u.endsWith("/feed") || u.endsWith("/feed/") || u.endsWith(".xml"));
    }

    /** Tên mặc định: "vnexpress.net · giai-tri". */
    public static String defaultName(String url) {
        try {
            URI uri = URI.create(url);
            String host = uri.getHost() == null ? url : uri.getHost().replaceFirst("^www\\.", "");
            String path = uri.getPath() == null ? "" : uri.getPath().replaceAll("(?i)\\.(rss|xml)$", "").replaceAll("(?i)/?rss/?", "/");
            String last = Arrays.stream(path.split("/")).filter(s -> !s.isBlank()).reduce((a, b) -> b).orElse("");
            return last.isBlank() || last.equalsIgnoreCase("home") ? host : host + " · " + last;
        } catch (Exception e) {
            return "Báo RSS";
        }
    }

    /** Kết quả đổi link người dùng dán (kênh YouTube, trang chủ web) thành link RSS/Atom. */
    public record Resolved(String feedUrl, String name, String logoUrl) {}

    public static boolean isYoutubeChannel(String url) {
        String u = url == null ? "" : url.toLowerCase();
        return u.contains("youtube.com/") && !u.contains("/feeds/") && !u.contains("/watch") && !u.contains("/shorts/")
                && (u.contains("/@") || u.contains("/channel/") || u.contains("/c/") || u.contains("/user/"));
    }

    /** Trang chủ web (không có đường dẫn bài) → thử tìm RSS trong thẻ <link rel="alternate">. */
    public static boolean isSiteHome(String url) {
        try {
            URI uri = URI.create(url.trim());
            String path = uri.getPath() == null ? "" : uri.getPath();
            return uri.getHost() != null && (path.isEmpty() || path.equals("/")) && !uri.getHost().contains("facebook.com") && !uri.getHost().contains("reddit.com");
        } catch (Exception e) {
            return false;
        }
    }

    public Resolved resolve(String url) throws Exception {
        String html = get(url.trim());
        String logo = firstGroup("<meta property=\"og:image\" content=\"([^\"]+)\"", html);
        String title = firstGroup("<title>([^<]+)</title>", html);
        title = title == null ? null : unescape(title).replaceAll("\\s*-\\s*YouTube$", "").trim();
        if (isYoutubeChannel(url)) {
            String id = firstGroup("<link rel=\"canonical\" href=\"https://www\\.youtube\\.com/channel/(UC[\\w-]{22})\"", html);
            if (id == null) id = firstGroup("\"externalId\":\"(UC[\\w-]{22})\"", html);
            if (id == null) throw new IllegalStateException("Không tìm thấy kênh YouTube từ link này");
            return new Resolved("https://www.youtube.com/feeds/videos.xml?channel_id=" + id, title, logo);
        }
        Matcher m = Pattern.compile("<link[^>]+type=[\"']application/(?:rss|atom)\\+xml[\"'][^>]*>", Pattern.CASE_INSENSITIVE).matcher(html);
        while (m.find()) {
            String href = firstGroup("href=[\"']([^\"']+)[\"']", m.group());
            if (href == null) continue;
            String abs = URI.create(url.trim()).resolve(href.replace("&amp;", "&")).toString();
            return new Resolved(abs, title, logo);
        }
        // Báo VN hay không khai báo <link rel=alternate> nhưng vẫn có RSS ở các đường quen thuộc.
        String guessed = guessFeedPath(url.trim());
        if (guessed != null) return new Resolved(guessed, title, logo);
        throw new IllegalStateException("Trang này không có RSS — thử dán link RSS của chuyên mục hoặc dùng nguồn \"Tin theo từ khoá\"");
    }

    private static final String[] COMMON_FEED_PATHS = {
            "/rss/home.rss", "/home.rss", "/rss/trang-chu.rss", "/rss/tin-moi-nhat.rss", "/rss.xml", "/feed", "/rss", "/index.rss", "/rss/trang-chu"};

    /** Thử lần lượt các đường RSS phổ biến; nhận đường đầu tiên trả XML có bài. */
    private String guessFeedPath(String url) {
        URI base = URI.create(url);
        for (String p : COMMON_FEED_PATHS) {
            String candidate = base.resolve(p).toString();
            try {
                String body = get(candidate);
                String head = body.substring(0, Math.min(body.length(), 600)).toLowerCase();
                boolean xml = head.contains("<rss") || head.contains("<feed") || head.contains("<?xml");
                if (xml && (body.contains("<item") || body.contains("<entry"))) return candidate;
            } catch (Exception ignored) {
            }
        }
        return null;
    }

    private static final String FEED_UA = "Mozilla/5.0 (compatible; RSSReader/1.0)";

    private HttpResponse<byte[]> sendFeed(String url, String ua) throws Exception {
        HttpRequest req = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(20))
                .header("User-Agent", ua)
                .header("Accept", "application/rss+xml, application/xml, text/xml, */*")
                .GET().build();
        return http.send(req, HttpResponse.BodyHandlers.ofByteArray());
    }

    private String get(String url) throws Exception {
        HttpRequest req = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(20))
                .header("User-Agent", UA).header("Accept-Language", "vi,en;q=0.8").GET().build();
        HttpResponse<byte[]> res = http.send(req, HttpResponse.BodyHandlers.ofByteArray());
        if (res.statusCode() == 403) res = sendFeed(url, FEED_UA);
        if (res.statusCode() >= 400) throw new IllegalStateException("Trang trả lỗi HTTP " + res.statusCode());
        return new String(gunzipIfNeeded(res.body()), StandardCharsets.UTF_8);
    }

    /** Vài báo (Tiền Phong, SGGP, Live Science…) luôn trả gzip dù không xin → giải nén theo dấu 1F 8B. */
    private static byte[] gunzipIfNeeded(byte[] b) {
        if (b == null || b.length < 2 || (b[0] & 0xff) != 0x1f || (b[1] & 0xff) != 0x8b) return b;
        try (var in = new java.util.zip.GZIPInputStream(new java.io.ByteArrayInputStream(b))) {
            return in.readNBytes(20_000_000);
        } catch (Exception e) {
            return b;
        }
    }

    private static String firstGroup(String regex, String s) {
        Matcher m = Pattern.compile(regex, Pattern.CASE_INSENSITIVE).matcher(s);
        return m.find() ? m.group(1) : null;
    }

    /** Dấu phiên bản feed lần trước (ETag / Last-Modified) để hỏi "có gì mới không" — báo trả 304 thì không tải lại. */
    private final Map<String, String[]> validators = new java.util.concurrent.ConcurrentHashMap<>();

    /**
     * Như fetch() nhưng hỏi có điều kiện: feed không đổi từ lần trước → trả danh sách rỗng ngay (gần như không tốn gì).
     * Dùng cho vòng quét báo nhanh vài phút một lần.
     */
    public List<Map<String, Object>> fetchIfChanged(String feedUrl, int limit) throws Exception {
        String[] v = validators.get(feedUrl);
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(feedUrl)).timeout(Duration.ofSeconds(20))
                .header("User-Agent", UA)
                .header("Accept", "application/rss+xml, application/xml, text/xml, */*");
        if (v != null && v[0] != null) b.header("If-None-Match", v[0]);
        if (v != null && v[1] != null) b.header("If-Modified-Since", v[1]);
        HttpResponse<byte[]> res = http.send(b.GET().build(), HttpResponse.BodyHandlers.ofByteArray());
        if (res.statusCode() == 304) return List.of();
        if (res.statusCode() == 403 || res.statusCode() == 429) return fetch(feedUrl, limit);
        if (res.statusCode() >= 400) throw new IllegalStateException("Báo trả lỗi HTTP " + res.statusCode());
        String etag = res.headers().firstValue("ETag").orElse(null);
        String lastMod = res.headers().firstValue("Last-Modified").orElse(null);
        if (etag != null || lastMod != null) validators.put(feedUrl, new String[]{etag, lastMod});
        return parseFeed(feedUrl, res, limit);
    }

    public List<Map<String, Object>> fetch(String feedUrl, int limit) throws Exception {
        HttpResponse<byte[]> res = sendFeed(feedUrl, UA);
        // Vài báo (VOV…) chặn UA giả Chrome vì lệch dấu vân tay TLS — UA trình đọc RSS thì cho qua.
        if (res.statusCode() == 403 || res.statusCode() == 429) res = sendFeed(feedUrl, FEED_UA);
        if (res.statusCode() >= 400) throw new IllegalStateException("Báo trả lỗi HTTP " + res.statusCode());
        return parseFeed(feedUrl, res, limit);
    }

    private List<Map<String, Object>> parseFeed(String feedUrl, HttpResponse<byte[]> res, int limit) {
        String xml = new String(gunzipIfNeeded(res.body()), StandardCharsets.UTF_8);
        String site = defaultName(feedUrl).split(" · ")[0];
        // RSSHub (Facebook/TikTok/Instagram/Telegram…): tên nguồn = tiêu đề kênh, không phải "localhost"
        int firstItem = Math.max(0, Math.min(indexOrMax(xml, "<item"), indexOrMax(xml, "<entry")));
        String channelTitle = text(tag(xml.substring(0, Math.min(firstItem, xml.length())), "title"))
                .replaceAll("\\s*\\|\\s*TikTok$", "").replaceAll("\\s*-\\s*Telegram Channel$", "").replaceAll("\\s*-\\s*Instagram$", "").trim();
        if (isRssHub(feedUrl) && !channelTitle.isBlank()) site = channelTitle;

        List<Map<String, Object>> out = new ArrayList<>();
        Matcher m = ITEM.matcher(xml);
        while (m.find() && out.size() < limit) {
            String item = m.group();
            String link = clean(tag(item, "link"));
            if (link.isBlank()) {
                // Atom (YouTube, blog): <link rel="alternate" href="..."/>
                Matcher al = ATOM_LINK.matcher(item);
                while (al.find()) {
                    if (!al.group().contains("rel=") || al.group().contains("alternate")) { link = al.group(1); break; }
                }
            }
            if (link.isBlank()) link = clean(tag(item, "guid"));
            link = link.replace("&amp;", "&");
            // Bing News: link qua apiclick.aspx?url=<link báo thật>
            if (link.contains("bing.com/news/apiclick")) {
                String real = firstGroup("[?&]url=([^&]+)", link);
                if (real != null) link = java.net.URLDecoder.decode(real, StandardCharsets.UTF_8);
            }
            // Một số phần mềm toà soạn báo tỉnh ghi link bài tương đối ("/ten-bai-123.html") → ghép với tên miền feed
            if (!link.isBlank() && !link.startsWith("http")) {
                try {
                    link = java.net.URI.create(feedUrl).resolve(link.trim()).toString();
                } catch (Exception ignored) { }
            }
            String title = text(tag(item, "title"));
            if (link.isBlank() || !link.startsWith("http") || title.isBlank()) continue;
            String rawDesc = cdata(tag(item, "description"));
            if (rawDesc.isBlank()) rawDesc = cdata(tag(item, "media:description"));
            if (rawDesc.isBlank()) rawDesc = cdata(tag(item, "summary"));
            if (rawDesc.isBlank()) rawDesc = cdata(tag(item, "content"));
            // RSSHub mã hoá HTML (&lt;p&gt;…) thay vì CDATA → giải mã 1 lần để lấy được ảnh/video
            String html = rawDesc.contains("<") ? rawDesc : unescape(rawDesc);
            String desc = text(html);
            String img = first(THUMB, item);
            if (img == null) {
                String bingImg = clean(tag(item, "News:Image"));
                if (!bingImg.isBlank()) img = bingImg.replace("&amp;", "&").replace("http://", "https://") + "&w=700&h=420&c=14";
            }
            if (img == null) {
                img = first(ENCLOSURE, item);
                if (img != null && (img.contains(".swf") || img.contains("youtube.com/v/"))) img = null;
            }
            List<String> images = all(IMG, html, 10);
            if (img == null && !images.isEmpty()) img = images.get(0);
            if (img == null) img = first(POSTER, html);
            String video = first(VIDEO_SRC, html);
            String social = socialKind(link);

            Map<String, Object> it = new LinkedHashMap<>();
            it.put("url", link);
            it.put("title", title);
            // Bài mạng xã hội: tiêu đề chỉ là đoạn đầu caption → không lặp lại
            String caption = social != null ? (desc.isBlank() ? title : desc)
                    : desc.isBlank() ? title : title + "\n\n" + desc;
            it.put("caption", caption);
            String author = text(tag(tag(item, "author"), "name"));
            if (author.isBlank()) author = text(tag(item, "News:Source"));
            if (author.isBlank()) author = text(tag(item, "source"));
            if (author.isBlank() && social != null) author = text(tag(item, "dc:creator"));
            if (social != null && isRssHub(feedUrl) && !channelTitle.isBlank()) author = channelTitle;
            it.put("author", author.isBlank() ? site : author);
            boolean yt = link.contains("youtube.com/watch") || link.contains("youtu.be/") || link.contains("youtube.com/shorts");
            if (social != null) {
                it.put("mediaType", video != null || "TIKTOK".equals(social) ? "VIDEO" : img != null ? "IMAGE" : "TEXT");
                it.put("kind", social);
                if (video != null) it.put("videoUrl", video);
            } else {
                it.put("mediaType", yt ? "VIDEO" : "ARTICLE");
                it.put("kind", yt ? "YOUTUBE" : "NEWS");
            }
            if (img != null) {
                List<String> imgs = social != null && images.size() > 1 ? images : List.of(img);
                it.put("images", imgs);
                it.put("previewCover", img);
                it.put("mediaCount", imgs.size());
            }
            String rawDate = clean(tag(item, "pubDate"));
            if (rawDate.isBlank()) rawDate = clean(tag(item, "published"));
            if (rawDate.isBlank()) rawDate = clean(tag(item, "updated"));
            if (rawDate.isBlank()) rawDate = clean(tag(item, "dc:date"));
            String posted = postedAt(rawDate, feedUrl, java.time.LocalDateTime.now(VN));
            if (posted != null) it.put("postedAt", posted);
            it.put("reactions", 0);
            it.put("comments", 0);
            it.put("shares", 0);
            out.add(it);
        }
        if (out.isEmpty()) throw new IllegalStateException("Không đọc được bài nào — link có phải RSS không?");
        return out;
    }

    private static String tag(String item, String name) {
        Matcher m = Pattern.compile("<" + name + "(?:\\s[^>]*)?>(.*?)</" + name + ">", Pattern.DOTALL | Pattern.CASE_INSENSITIVE).matcher(item);
        return m.find() ? m.group(1) : "";
    }

    private static String cdata(String s) {
        return s.replaceAll("(?s)<!\\[CDATA\\[(.*?)]]>", "$1");
    }

    private static String clean(String s) {
        return cdata(s).trim();
    }

    /** Bỏ thẻ HTML + giải entity phổ biến. */
    private static String text(String s) {
        String t = cdata(s).replaceAll("(?is)<br\\s*/?>", " ").replaceAll("(?s)<[^>]+>", " ");
        t = unescape(unescape(t));
        return t.replaceAll("\\s+", " ").trim();
    }

    private static final Map<String, String> ENTITIES = Map.ofEntries(
            Map.entry("amp", "&"), Map.entry("lt", "<"), Map.entry("gt", ">"), Map.entry("quot", "\""), Map.entry("apos", "'"),
            Map.entry("nbsp", " "), Map.entry("aacute", "á"), Map.entry("agrave", "à"), Map.entry("atilde", "ã"), Map.entry("acirc", "â"),
            Map.entry("eacute", "é"), Map.entry("egrave", "è"), Map.entry("ecirc", "ê"), Map.entry("iacute", "í"), Map.entry("igrave", "ì"),
            Map.entry("oacute", "ó"), Map.entry("ograve", "ò"), Map.entry("otilde", "õ"), Map.entry("ocirc", "ô"), Map.entry("uacute", "ú"),
            Map.entry("ugrave", "ù"), Map.entry("yacute", "ý"), Map.entry("Aacute", "Á"), Map.entry("Agrave", "À"), Map.entry("Acirc", "Â"),
            Map.entry("Eacute", "É"), Map.entry("Ecirc", "Ê"), Map.entry("Iacute", "Í"), Map.entry("Oacute", "Ó"), Map.entry("Ocirc", "Ô"),
            Map.entry("Uacute", "Ú"), Map.entry("Yacute", "Ý"), Map.entry("hellip", "…"), Map.entry("ndash", "–"), Map.entry("mdash", "—"),
            Map.entry("lsquo", "‘"), Map.entry("rsquo", "’"), Map.entry("ldquo", "“"), Map.entry("rdquo", "”"));
    private static final Pattern ENTITY = Pattern.compile("&(#x?[0-9a-fA-F]+|[a-zA-Z]+);");

    private static String unescape(String s) {
        Matcher m = ENTITY.matcher(s);
        StringBuilder sb = new StringBuilder();
        while (m.find()) {
            String e = m.group(1);
            String rep;
            try {
                if (e.startsWith("#x") || e.startsWith("#X")) rep = new String(Character.toChars(Integer.parseInt(e.substring(2), 16)));
                else if (e.startsWith("#")) rep = new String(Character.toChars(Integer.parseInt(e.substring(1))));
                else rep = ENTITIES.getOrDefault(e, m.group());
            } catch (Exception ex) {
                rep = m.group();
            }
            m.appendReplacement(sb, Matcher.quoteReplacement(rep));
        }
        m.appendTail(sb);
        return sb.toString();
    }

    public static final String RSSHUB_BASE = System.getenv().getOrDefault("RSSHUB_BASE", "http://localhost:1200");

    public record HubFeed(String feedUrl, String name, String description) {
    }

    /**
     * Link/tài khoản mạng xã hội → feed RSSHub. platform (TIKTOK/INSTAGRAM/TELEGRAM/FACEBOOK) bắt buộc khi người dùng
     * chỉ gõ "@tên"; link đầy đủ thì tự nhận. Facebook chỉ đổi khi người dùng chọn rõ (mặc định FB vẫn cào bằng nick để có lượt thích).
     */
    public static HubFeed rssHubFeed(String input, String platform) {
        if (input == null) return null;
        String t = input.trim();
        String p = platform == null ? "" : platform.toUpperCase();
        Matcher m;
        if ((m = Pattern.compile("tiktok\\.com/@([A-Za-z0-9._]{2,40})").matcher(t)).find() || ("TIKTOK".equals(p) && (m = Pattern.compile("^@?([A-Za-z0-9._]{2,40})$").matcher(t)).find()))
            return new HubFeed(RSSHUB_BASE + "/tiktok/user/@" + m.group(1), "TikTok @" + m.group(1), "Kênh TikTok");
        if ((m = Pattern.compile("instagram\\.com/([A-Za-z0-9._]{2,40})").matcher(t)).find() || ("INSTAGRAM".equals(p) && (m = Pattern.compile("^@?([A-Za-z0-9._]{2,40})$").matcher(t)).find())) {
            String u = m.group(1);
            if (!List.of("p", "reel", "reels", "explore", "stories").contains(u))
                return new HubFeed(RSSHUB_BASE + "/instagram/user/" + u, "Instagram @" + u, "Tài khoản Instagram");
        }
        if ((m = Pattern.compile("t\\.me/(?:s/)?([A-Za-z0-9_]{4,40})").matcher(t)).find() || ("TELEGRAM".equals(p) && (m = Pattern.compile("^@?([A-Za-z0-9_]{4,40})$").matcher(t)).find()))
            return new HubFeed(RSSHUB_BASE + "/telegram/channel/" + m.group(1), "Telegram @" + m.group(1), "Kênh Telegram");
        if ("FACEBOOK".equals(p)) {
            if ((m = Pattern.compile("facebook\\.com/groups/([A-Za-z0-9._-]+)").matcher(t)).find())
                return new HubFeed(RSSHUB_BASE + "/facebook/group/" + m.group(1), "Group FB " + m.group(1), "Group Facebook (không cần nick)");
            Matcher pid = Pattern.compile("profile\\.php\\?id=(\\d+)").matcher(t);
            String clean = pid.find() ? pid.group(1) : t.replaceAll("[?#].*$", "").replaceAll("/+$", "");
            if ((m = Pattern.compile("(?:facebook\\.com/)?@?([A-Za-z0-9._-]{3,80})$").matcher(clean)).find())
                return new HubFeed(RSSHUB_BASE + "/facebook/page/" + m.group(1), "Fanpage " + m.group(1), "Fanpage Facebook (không cần nick)");
        }
        return null;
    }

    private static int indexOrMax(String s, String needle) {
        int i = s.indexOf(needle);
        return i < 0 ? Integer.MAX_VALUE : i;
    }

    /** Feed do RSSHub tự host sinh ra (localhost:1200 hoặc cấu hình). */
    public static boolean isRssHub(String url) {
        return url != null && (url.startsWith(RSSHUB_BASE) || url.contains("localhost:1200") || url.contains("127.0.0.1:1200"));
    }

    /** Bài mạng xã hội qua RSSHub → loại hiển thị trong hộp bài. */
    private static String socialKind(String link) {
        String l = link.toLowerCase();
        if (l.contains("facebook.com/") || l.contains("fb.watch")) return "FACEBOOK";
        if (l.contains("tiktok.com/")) return "TIKTOK";
        if (l.contains("instagram.com/")) return "INSTAGRAM";
        if (l.contains("t.me/")) return "TELEGRAM";
        if (l.contains("threads.net/") || l.contains("threads.com/")) return "THREADS";
        return null;
    }

    private static List<String> all(Pattern p, String s, int max) {
        List<String> out = new ArrayList<>();
        Matcher m = p.matcher(s);
        while (m.find() && out.size() < max) {
            String u = m.group(1).replace("&amp;", "&");
            if (u.startsWith("http") && !out.contains(u)) out.add(u);
        }
        return out;
    }

    private static String first(Pattern p, String s) {
        Matcher m = p.matcher(s);
        return m.find() ? m.group(1).replace("&amp;", "&") : null;
    }

    private static final ZoneId VN = ZoneId.of("Asia/Ho_Chi_Minh");

    /** Báo ghi giờ VN nhưng gắn nhãn UTC ("2026-12-22T17:24:00+00:00" lúc 17:24 giờ VN) → cộng thêm 7 tiếng là sai. */
    private static final java.util.Set<String> VN_TIME_LABELED_UTC = java.util.concurrent.ConcurrentHashMap.newKeySet();
    static {
        VN_TIME_LABELED_UTC.addAll(List.of("baothanhhoa.vn", "baophutho.vn", "baosonla.vn"));
    }

    /** Giờ đăng (giờ VN); null nếu không đọc được hoặc vô lý (ở tương lai) → giao diện dùng giờ tìm thấy. */
    static String postedAt(String raw, String feedUrl, java.time.LocalDateTime now) {
        String parsed = parseDate(raw);
        if (parsed == null) return null;
        java.time.LocalDateTime t = java.time.LocalDateTime.parse(parsed);
        java.time.LocalDateTime limit = now.plusMinutes(10);
        if (raw.trim().matches(".*(Z|GMT|UTC|\\+00:?00)$")) {
            String host = ViralSourceScanService.hostOf(feedUrl);
            if (t.isAfter(limit) && host.endsWith(".vn") && !t.minusHours(7).isAfter(limit)) VN_TIME_LABELED_UTC.add(host);
            if (VN_TIME_LABELED_UTC.contains(host)) t = t.minusHours(7);
        }
        return t.isAfter(limit) ? null : t.toString();
    }

    /** pubDate các báo mỗi nơi một kiểu: RFC 1123, "07 Dec 26", "12/7/2026 4:45:00 PM", "+07". */
    private static String parseDate(String raw) {
        if (raw == null || raw.isBlank()) return null;
        String s = raw.trim().replaceAll(" \\+07$", " +0700").replaceAll("GMT\\+7$", "+0700");
        // SGGP, Tiền Phong, báo Hà Tĩnh…: "Tue, 22 Dec 2026 17:36:47 +07:00" → bỏ dấu ":" trong múi giờ
        if (s.matches("^[A-Za-z]{3},.*")) s = s.replaceAll("([+-]\\d{2}):(\\d{2})$", "$1$2");
        List<DateTimeFormatter> fmts = List.of(
                DateTimeFormatter.RFC_1123_DATE_TIME,
                DateTimeFormatter.ofPattern("EEE, dd MMM yyyy HH:mm:ss Z", Locale.ENGLISH),
                DateTimeFormatter.ofPattern("EEE, dd MMM yy HH:mm:ss Z", Locale.ENGLISH),
                DateTimeFormatter.ISO_OFFSET_DATE_TIME);
        // Báo tỉnh (cùng 1 phần mềm toà soạn): "2026-12-12 18:12:45" (giờ VN, không múi giờ)
        Matcher local = Pattern.compile("^(\\d{4})-(\\d{2})-(\\d{2})[ T](\\d{2}):(\\d{2})(?::(\\d{2}))?$").matcher(s);
        if (local.find()) {
            return java.time.LocalDateTime.of(Integer.parseInt(local.group(1)), Integer.parseInt(local.group(2)), Integer.parseInt(local.group(3)),
                    Integer.parseInt(local.group(4)), Integer.parseInt(local.group(5)), local.group(6) != null ? Integer.parseInt(local.group(6)) : 0).toString();
        }
        // Tuổi Trẻ, SKĐS: "12/7/2026 4:45:00 PM" (giờ VN)
        Matcher us = Pattern.compile("^(\\d{1,2})/(\\d{1,2})/(\\d{4}) (\\d{1,2}):(\\d{2})(?::(\\d{2}))?\\s*([AaPp][Mm])?").matcher(s);
        if (us.find()) {
            int h = Integer.parseInt(us.group(4)) % 12;
            if (us.group(7) != null && us.group(7).equalsIgnoreCase("pm")) h += 12;
            else if (us.group(7) == null) h = Integer.parseInt(us.group(4));
            return java.time.LocalDateTime.of(Integer.parseInt(us.group(3)), Integer.parseInt(us.group(1)), Integer.parseInt(us.group(2)),
                    h, Integer.parseInt(us.group(5)), us.group(6) != null ? Integer.parseInt(us.group(6)) : 0).toString();
        }
        for (DateTimeFormatter f : fmts) {
            try {
                OffsetDateTime t = OffsetDateTime.parse(s, f);
                if (t.getYear() < 100) t = t.plusYears(2000); // "07 Dec 26" → 2026
                return t.atZoneSameInstant(VN).toLocalDateTime().toString();
            } catch (Exception ignored) {
            }
        }
        try {
            return ZonedDateTime.parse(s).withZoneSameInstant(VN).toLocalDateTime().toString();
        } catch (Exception ignored) {
        }
        return null;
    }
}
