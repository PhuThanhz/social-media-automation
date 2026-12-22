package com.autopost.saas.service.telegram;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpStatusCodeException;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import static com.autopost.saas.service.telegram.TelegramApi.esc;
import static com.autopost.saas.service.telegram.TelegramText.shorten;

/** "/tai link" hoặc nút "Tải về máy": lấy video/ảnh của bài rồi gửi vào chat để lưu vào điện thoại. Không tạo bài đăng. */
@Component
@RequiredArgsConstructor
@Slf4j
public class TelegramDownloader {

    /** Bot API chỉ nhận tối đa 50MB cho mỗi lần gửi (cả album cộng lại). */
    static final long MAX_SEND_BYTES = 49L * 1024 * 1024;
    private static final int ALBUM_SIZE = 10;
    private static final int MAX_TEXT = 3500;

    private final TelegramApi api;
    private final TelegramSupport support;
    private final ThreadsMediaFetcher threads;

    void start(String token, long chatId, List<String> urls) {
        api.sendMessage(token, chatId, urls.size() == 1 ? "Đang tải…"
                : "Đang tải " + urls.size() + " link, xong link nào gửi link đó…", null);
        for (String url : urls) {
            support.jobs.submit(() -> {
                String problem;
                try {
                    problem = download(token, chatId, url);
                } catch (Exception e) {
                    problem = TelegramApi.sanitize(e.getMessage(), token);
                }
                if (problem == null) return;
                log.info("[Telegram] Tải {} lỗi: {}", shorten(url, 80), shorten(problem, 200));
                try {
                    api.sendMessage(token, chatId, "Không tải được " + esc(shorten(url, 90)) + "\n" + esc(shorten(problem, 400)), null);
                } catch (Exception e) {
                    log.warn("[Telegram] Không báo được lỗi tải: {}", TelegramApi.sanitize(e.getMessage(), token));
                }
            });
        }
    }

    /** @return null = đã gửi đủ; ngược lại là lý do (có thể vẫn gửi được một phần). */
    String download(String token, long chatId, String url) {
        ThreadsMediaFetcher.Result direct = threads.fetch(url).orElse(null);
        if (direct != null && direct.gone()) return "Bài không còn tồn tại, để riêng tư, hoặc link sai.";
        List<ThreadsMediaFetcher.Media> media;
        String caption;
        if (direct != null) {
            media = direct.media();
            caption = direct.caption();
        } else {
            Map<String, Object> res;
            try {
                res = support.postLocal("/api/queue/preview-url", Map.of("url", url));
            } catch (HttpStatusCodeException e) {
                return TelegramSupport.errorMessageOf(e);
            }
            if (res == null || !Boolean.TRUE.equals(res.get("success")) || !(res.get("item") instanceof Map<?, ?> item)) {
                return res != null && res.get("message") != null ? String.valueOf(res.get("message")) : "Không đọc được bài này.";
            }
            List<?> urls = item.get("mediaUrls") instanceof List<?> l ? l : List.of();
            List<?> kinds = item.get("mediaKinds") instanceof List<?> k ? k : List.of();
            media = new ArrayList<>();
            caption = item.get("content") != null ? String.valueOf(item.get("content")).strip() : "";
            for (int i = 0; i < urls.size(); i++) {
                media.add(new ThreadsMediaFetcher.Media(i < kinds.size() && "video".equals(kinds.get(i)), String.valueOf(urls.get(i)), 0, 0));
            }
        }
        if (media.isEmpty()) {
            sendCaption(api, token, chatId, caption);
            return "Bài này không có video hay ảnh.";
        }

        List<String> problems = new ArrayList<>();
        List<TelegramApi.Upload> batch = new ArrayList<>();
        long batchBytes = 0;
        for (int i = 0; i < media.size(); i++) {
            String name = "File " + (i + 1) + "/" + media.size();
            TelegramApi.Upload upload;
            try {
                ThreadsMediaFetcher.Media item = media.get(i);
                TelegramSupport.Fetched f = fetchWithRetry(item.url());
                boolean video = isVideo(f.contentType(), item.video());
                upload = new TelegramApi.Upload(video ? "video" : "photo", f.data(), "tai-ve-" + (i + 1) + (video ? ".mp4" : ".jpg"), null,
                        item.width(), item.height());
            } catch (Exception e) {
                String m = String.valueOf(e.getMessage());
                problems.add(name + ": " + (m.startsWith("quá lớn") ? m + ", Telegram chỉ cho bot gửi tối đa 50MB" : shorten(m, 80)));
                continue;
            }
            if (batch.size() == ALBUM_SIZE || batchBytes + upload.data().length > MAX_SEND_BYTES) {
                send(token, chatId, batch, problems);
                batch = new ArrayList<>();
                batchBytes = 0;
            }
            batch.add(upload);
            batchBytes += upload.data().length;
        }
        send(token, chatId, batch, problems);
        sendCaption(api, token, chatId, caption);
        log.info("[Telegram] Tải {} → {} file, {} lỗi", shorten(url, 80), media.size(), problems.size());
        return problems.isEmpty() ? null : String.join("\n", problems);
    }

    /** Caption gửi thành tin riêng, không thêm chữ nào khác: trên điện thoại bấm giữ là copy được nguyên đoạn. */
    static void sendCaption(TelegramApi api, String token, long chatId, String caption) {
        for (String part : splitCaption(caption)) {
            try {
                api.sendMessage(token, chatId, esc(part), null);
            } catch (TelegramApi.TelegramException e) {
                log.warn("[Telegram] Không gửi được caption: {}", e.getMessage());
                return;
            }
        }
    }

    /** Telegram giới hạn 4096 ký tự / tin; cắt ở chỗ xuống dòng hoặc khoảng trắng nếu có. */
    static List<String> splitCaption(String caption) {
        List<String> parts = new ArrayList<>();
        String rest = caption == null ? "" : caption.strip();
        while (rest.length() > MAX_TEXT) {
            int cut = rest.lastIndexOf('\n', MAX_TEXT);
            if (cut < MAX_TEXT / 2) cut = rest.lastIndexOf(' ', MAX_TEXT);
            if (cut < MAX_TEXT / 2) cut = Character.isHighSurrogate(rest.charAt(MAX_TEXT - 1)) ? MAX_TEXT - 1 : MAX_TEXT;
            parts.add(rest.substring(0, cut).strip());
            rest = rest.substring(cut).strip();
        }
        if (!rest.isEmpty()) parts.add(rest);
        return parts;
    }

    /** CDN thỉnh thoảng ngắt giữa chừng → thử lại 1 lần (file quá lớn thì khỏi). */
    private TelegramSupport.Fetched fetchWithRetry(String url) throws Exception {
        try {
            return support.fetchMedia(url, MAX_SEND_BYTES);
        } catch (Exception e) {
            if (e instanceof InterruptedException || String.valueOf(e.getMessage()).startsWith("quá lớn")) throw e;
            return support.fetchMedia(url, MAX_SEND_BYTES);
        }
    }

    /** Album lỗi (thường do 1 file Telegram không nhận) thì gửi lẻ để vẫn lấy được phần còn lại. */
    private void send(String token, long chatId, List<TelegramApi.Upload> batch, List<String> problems) {
        if (batch.isEmpty()) return;
        try {
            api.sendMedia(token, chatId, batch);
        } catch (TelegramApi.TelegramException e) {
            if (batch.size() == 1) {
                problems.add(batch.get(0).filename() + ": " + shorten(e.getMessage(), 120));
                return;
            }
            for (TelegramApi.Upload u : batch) send(token, chatId, List.of(u), problems);
        }
    }

    /** Tin Content-Type của file trước, loại do bộ cào báo sau. */
    static boolean isVideo(String contentType, boolean declaredVideo) {
        String ct = contentType == null ? "" : contentType.toLowerCase(Locale.ROOT);
        if (ct.startsWith("video/")) return true;
        if (ct.startsWith("image/")) return false;
        return declaredVideo;
    }
}
