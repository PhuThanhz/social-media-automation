package com.autopost.saas.service;

import lombok.extern.slf4j.Slf4j;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.jsoup.select.Elements;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;
import java.util.regex.Pattern;

/**
 * Cào toàn văn + ảnh bài báo bằng HTTP thường (không mở trình duyệt): báo Việt hầu hết trả sẵn nội dung
 * trong HTML. Thử bộ chọn quen của từng báo, không khớp thì lấy khối có nhiều đoạn văn nhất.
 * Trả null khi không tách được (trang dựng bằng JS, chặn bot…) → Studio vẫn tự cào bằng worker như cũ.
 */
@Service
@Slf4j
public class ArticleExtractorService {

    private static final String UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    private static final int MAX_HTML = 3_000_000;
    private static final int MIN_CONTENT_CHARS = 300;

    /** Khung nội dung quen của báo Việt + chuẩn chung (articleBody). Thứ tự = ưu tiên. */
    private static final List<String> CONTENT_SELECTORS = List.of(
            "[itemprop=articleBody]", ".fck_detail", ".detail-content", ".detail__content", ".detail-cmain",
            ".content-detail", ".singular-content", ".article__body", ".article-content", ".article-body",
            ".knc-content", ".entry-body", ".dt-news__content", ".maincontent", ".cms-body", ".post-content",
            ".news-content", "#main-detail-body", "#ArticleContent", "#abody", ".entry-content", "article"
    );
    private static final List<String> SAPO_SELECTORS = List.of(
            ".detail-sapo", ".sapo", ".description", ".article__sapo", ".singular-sapo", "h2.sapo", ".knc-sapo", ".dt-news__sapo"
    );
    /** Khối rác trong thân bài: tin liên quan, quảng cáo, chia sẻ, bình luận… */
    private static final String JUNK = "script, style, noscript, iframe, form, button, nav, aside, figure.video, video, "
            + ".related, .relate, .box-related, .tin-lien-quan, .tinlienquan, .link-content-footer, .box-tinlienquan, "
            + "[class*=advert], [class*=banner], [id*=advert], [class*=share], [class*=social], [class*=comment], "
            + "[class*=tag], [class*=toc], [class*=muc-luc], [class*=mucluc], [id*=toc], .author, .source, .footer, .box-news, .VCSortableInPreviewMode[type=RelatedNewsBox]";
    private static final Pattern FOOTER = Pattern.compile("(?i)(tòa soạn|toà soạn|giấy phép|trụ sở|bản quyền|cơ quan chủ quản|copyright)");
    private static final Pattern BAD_IMG = Pattern.compile("(?i)(logo|icon|avatar|sprite|banner|ads|tracking|pixel|blank|placeholder|loading|1x1|emoji)");

    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(8))
            .followRedirects(HttpClient.Redirect.NORMAL)
            .build();

    public record Article(String title, String sapo, String content, List<String> images, String cover, int words) {}

    public Article extract(String url) {
        try {
            HttpResponse<byte[]> res = http.send(HttpRequest.newBuilder(URI.create(url))
                    .timeout(Duration.ofSeconds(15))
                    .header("User-Agent", UA)
                    .header("Accept", "text/html,application/xhtml+xml")
                    .header("Accept-Language", "vi-VN,vi;q=0.9,en;q=0.7")
                    .header("Accept-Encoding", "gzip")
                    .GET().build(), HttpResponse.BodyHandlers.ofByteArray());
            // Trang chặn (403…) → bỏ qua, Studio tự cào bằng worker như cũ
            if (res.statusCode() >= 400 || res.body().length == 0) return null;
            byte[] body = gunzipIfNeeded(res.body());
            if (body.length > MAX_HTML) body = Arrays.copyOf(body, MAX_HTML);
            String finalUrl = res.uri() == null ? url : res.uri().toString();
            return parse(new String(body, StandardCharsets.UTF_8), finalUrl);
        } catch (Exception e) {
            log.debug("[Article] {} lỗi: {}", url, e.getMessage());
            return null;
        }
    }

    /** Nhiều báo trả gzip → giải nén theo dấu 1F 8B. */
    private static byte[] gunzipIfNeeded(byte[] b) {
        if (b.length < 2 || (b[0] & 0xff) != 0x1f || (b[1] & 0xff) != 0x8b) return b;
        try (var in = new java.util.zip.GZIPInputStream(new java.io.ByteArrayInputStream(b))) {
            return in.readNBytes(MAX_HTML);
        } catch (Exception e) {
            return b;
        }
    }

    Article parse(String html, String baseUrl) {
        Document doc = Jsoup.parse(html, baseUrl);
        String title = meta(doc, "og:title");
        if (title.isEmpty()) title = doc.title();
        Element h1 = doc.selectFirst("h1");
        if (h1 != null && h1.text().length() > 10) title = h1.text();

        String sapo = "";
        for (String sel : SAPO_SELECTORS) {
            Element e = doc.selectFirst(sel);
            if (e != null && e.text().length() > 30) { sapo = e.text().trim(); break; }
        }
        if (sapo.isEmpty()) sapo = meta(doc, "og:description");

        Element body = null;
        for (String sel : CONTENT_SELECTORS) {
            for (Element e : doc.select(sel)) {
                if (textLen(e) >= MIN_CONTENT_CHARS) { body = e; break; }
            }
            if (body != null) break;
        }
        if (body == null) body = densestBlock(doc);
        if (body == null) return null;

        Element clean = body.clone();
        clean.select(JUNK).remove();

        // Ảnh: lấy trước khi gom chữ (một số báo để ảnh trong <figure> có chú thích)
        LinkedHashSet<String> images = new LinkedHashSet<>();
        String cover = abs(meta(doc, "og:image"), baseUrl);
        for (Element img : body.select("img")) {
            String src = firstNonBlank(img.attr("data-original"), img.attr("data-src"), img.attr("data-lazy-src"), img.attr("src"));
            src = abs(src, baseUrl);
            if (src.isEmpty() || src.startsWith("data:") || BAD_IMG.matcher(src).find()) continue;
            String w = img.attr("width");
            if (!w.isEmpty() && w.matches("\\d+") && Integer.parseInt(w) < 200) continue;
            images.add(src);
            if (images.size() >= 20) break;
        }

        StringBuilder text = new StringBuilder();
        Elements found = clean.select("p, h2, h3, li, blockquote");
        final Elements blocks = found.isEmpty() ? new Elements(clean) : found;
        final Set<Element> blockSet = Collections.newSetFromMap(new IdentityHashMap<>());
        blockSet.addAll(blocks);
        for (Element p : blocks) {
            if (p.parents().stream().anyMatch(par -> par != clean && blockSet.contains(par))) continue; // tránh lặp p trong li/blockquote
            String t = p.text().trim();
            if (t.length() < 2 || t.equalsIgnoreCase(sapo)) continue;
            if (text.length() > 0) text.append("\n\n");
            text.append(t);
        }
        String content = text.toString().trim();
        if (content.length() < MIN_CONTENT_CHARS) return null;
        // Bài chỉ có video → dễ nhặt nhầm chân trang (địa chỉ toà soạn, giấy phép…) → coi như không tách được
        if (content.split("\\s+").length < 150 && FOOTER.matcher(content).find()) return null;
        if (content.length() > 20_000) content = content.substring(0, 20_000);
        if (cover.isEmpty() && !images.isEmpty()) cover = images.iterator().next();
        return new Article(title.trim(), sapo, content, new ArrayList<>(images), cover.isEmpty() ? null : cover,
                content.split("\\s+").length);
    }

    /** Khối có nhiều chữ trong các thẻ <p> con trực tiếp nhất. */
    private static Element densestBlock(Document doc) {
        Element best = null;
        int bestLen = 0;
        for (Element e : doc.select("div, section, article, main")) {
            int len = 0;
            for (Element p : e.children()) if ("p".equals(p.tagName())) len += p.text().length();
            if (len > bestLen) { bestLen = len; best = e; }
        }
        return bestLen >= MIN_CONTENT_CHARS ? best : null;
    }

    private static int textLen(Element e) {
        int n = 0;
        for (Element p : e.select("p")) n += p.text().length();
        return n;
    }

    private static String meta(Document doc, String prop) {
        Element m = doc.selectFirst("meta[property=" + prop + "], meta[name=" + prop + "]");
        return m == null ? "" : m.attr("content").trim();
    }

    private static String abs(String src, String base) {
        if (src == null || src.isBlank()) return "";
        src = src.trim();
        if (src.startsWith("//")) return "https:" + src;
        try {
            return URI.create(base).resolve(src.replace(" ", "%20")).toString();
        } catch (Exception e) {
            return src.startsWith("http") ? src : "";
        }
    }

    private static String firstNonBlank(String... vals) {
        for (String v : vals) if (v != null && !v.isBlank()) return v;
        return "";
    }
}
