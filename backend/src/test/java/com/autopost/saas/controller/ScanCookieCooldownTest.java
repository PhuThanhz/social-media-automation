package com.autopost.saas.controller;

import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.repository.PostQueueRepository;
import com.autopost.saas.repository.SocialAccountRepository;
import com.autopost.saas.service.WorkerRouterService;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

/** Cookie bị đăng xuất khi cào thì nghỉ, nhưng nick có cookie mới phải cào lại ngay (sự cố 24/12: chờ oan 50 phút). */
class ScanCookieCooldownTest {
    private HttpServer worker;
    private final AtomicInteger deadCookieCalls = new AtomicInteger();
    private final SocialAccount nick = SocialAccount.builder().id(1L).platform("FACEBOOK_PROFILE").tokenStatus("OK")
            .accessToken("c_user=1; xs=cu").build();
    private VideoToolController controller;

    @BeforeEach
    void setUp() throws Exception {
        worker = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        worker.createContext("/", ex -> {
            boolean alive = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8).contains("xs=moi");
            if (!alive) deadCookieCalls.incrementAndGet();
            byte[] out = (alive ? "{\"success\":true,\"items\":[{\"url\":\"https://www.facebook.com/a/posts/9\",\"caption\":\"a\"}]}"
                    : "{\"success\":false,\"error\":\"Cookie đã hết hạn hoặc phiên đăng nhập đã đăng xuất\"}").getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(alive ? 200 : 400, out.length);
            ex.getResponseBody().write(out);
            ex.close();
        });
        worker.start();
        SocialAccountRepository accounts = Mockito.mock(SocialAccountRepository.class);
        when(accounts.findAll()).thenReturn(List.of(nick));
        WorkerRouterService router = Mockito.mock(WorkerRouterService.class);
        when(router.getScrapingWorkerUrl(any())).thenReturn("http://127.0.0.1:" + worker.getAddress().getPort() + "/api/hunt-facebook-group");
        controller = new VideoToolController(null, null, accounts, Mockito.mock(PostQueueRepository.class), null, null, null, router);
    }

    @AfterEach
    void tearDown() {
        worker.stop(0);
    }

    private Map<String, Object> hunt() {
        return controller.huntFacebookGroup(new HashMap<>(Map.of("groupUrl", "https://www.facebook.com/a"))).getBody();
    }

    @Test
    void deadCookieRestsButNewCookieIsUsedAtOnce() {
        assertThat(controller.usableScanNickCount()).isEqualTo(1);
        hunt();
        assertThat(deadCookieCalls).hasValue(1);
        assertThat(controller.usableScanNickCount()).as("cookie chết vẫn phải nghỉ").isZero();

        nick.setAccessToken("c_user=1; xs=moi");
        assertThat(controller.usableScanNickCount()).isEqualTo(1);
        assertThat(hunt()).containsEntry("success", true);
        assertThat(deadCookieCalls).as("không thử lại cookie cũ").hasValue(1);
    }
}
