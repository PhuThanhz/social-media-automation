package com.autopost.saas.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.List;
import java.util.function.LongSupplier;
import java.util.function.Predicate;

/** Máy có đang nối mạng không — hỏi thật vài địa chỉ, nhớ kết quả ít giây để vòng xếp lịch 5 giây không gọi liên tục. */
@Service
@Slf4j
public class NetworkStatusService {

    private static final List<String> HOSTS = List.of("www.facebook.com", "www.google.com", "1.1.1.1");
    static final long ONLINE_CACHE_MS = 15_000;
    static final long OFFLINE_CACHE_MS = 4_000;

    private final Predicate<String> probe;
    private final LongSupplier clock;
    private boolean online = true;
    private long checkedAt = Long.MIN_VALUE / 2;

    public NetworkStatusService() {
        this(NetworkStatusService::canConnect, System::currentTimeMillis);
    }

    NetworkStatusService(Predicate<String> probe, LongSupplier clock) {
        this.probe = probe;
        this.clock = clock;
    }

    /** true nếu nối được ít nhất một địa chỉ. */
    public synchronized boolean isOnline() {
        long now = clock.getAsLong();
        if (now - checkedAt < (online ? ONLINE_CACHE_MS : OFFLINE_CACHE_MS)) return online;
        boolean result = HOSTS.stream().anyMatch(probe);
        if (result != online) {
            log.warn(result ? "📡 Máy đã có mạng lại — tiếp tục đăng bài." : "📡 Máy đang mất mạng — tạm ngưng nhận bài, giữ nguyên hàng đợi.");
        }
        online = result;
        checkedAt = clock.getAsLong();
        return online;
    }

    private static boolean canConnect(String host) {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(host, 443), 1500);
            return true;
        } catch (Exception e) {
            return false;
        }
    }
}
