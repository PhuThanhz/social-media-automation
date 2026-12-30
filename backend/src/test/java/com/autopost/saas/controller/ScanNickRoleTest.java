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
import org.springframework.http.ResponseEntity;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

/** Vai trò cào của nick và trần lượt mở mỗi giờ. */
class ScanNickRoleTest {
    private HttpServer worker;
    private final List<String> nicksTried = new CopyOnWriteArrayList<>();
    private VideoToolController controller;

    @BeforeEach
    void setUp() throws Exception {
        worker = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        worker.createContext("/", ex -> {
            String req = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            Matcher m = Pattern.compile("c_user=(\\d+)").matcher(req);
            String nick = m.find() ? m.group(1) : "";
            nicksTried.add(nick);
            StringBuilder items = new StringBuilder();
            for (int i = 0; i < 5; i++) items.append(i > 0 ? "," : "").append("{\"url\":\"https://www.facebook.com/groups/mo/posts/").append(i).append("\",\"caption\":\"a\"}");
            byte[] out = ("{\"success\":true,\"items\":[" + items + "]}").getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(200, out.length);
            ex.getResponseBody().write(out);
            ex.close();
        });
        worker.start();
        SocialAccountRepository accounts = Mockito.mock(SocialAccountRepository.class);
        when(accounts.findAll()).thenReturn(List.of(nick(1), nick(2), nick(3)));
        PostQueueRepository queue = Mockito.mock(PostQueueRepository.class);
        WorkerRouterService router = Mockito.mock(WorkerRouterService.class);
        when(router.getScrapingWorkerUrl(any())).thenReturn("http://127.0.0.1:" + worker.getAddress().getPort() + "/api/hunt-facebook-group");
        controller = new VideoToolController(null, null, accounts, queue, null, null, null, router);
    }

    @AfterEach
    void tearDown() {
        worker.stop(0);
    }

    private final Map<Long, SocialAccount> nicks = new HashMap<>();

    private SocialAccount nick(long id) {
        return nicks.computeIfAbsent(id, k -> SocialAccount.builder().id(k).platform("FACEBOOK_PROFILE").tokenStatus("OK")
                .accessToken("c_user=" + k + "; xs=x" + k).build());
    }

    private Map<String, Object> hunt(boolean background) {
        Map<String, Object> req = new HashMap<>(Map.of("groupUrl", "https://www.facebook.com/groups/mo", "limit", 5));
        if (background) req.put("background", true);
        return controller.huntFacebookGroup(req).getBody();
    }

    @Test
    void neverNickIsNotUsedAndPreferredNickGoesFirst() {
        nick(1).setScanRole("NEVER");
        nick(3).setScanRole("PREFER");
        assertThat(controller.usableScanNickCount()).isEqualTo(2);
        for (int i = 0; i < 4; i++) hunt(true);
        assertThat(nicksTried).containsOnly("3");
    }

    @Test
    void backgroundScanSwitchesNickThenWaitsButManualStillRuns() {
        nick(1).setScanRole("NEVER");
        nick(3).setScanRole("PREFER");
        for (int i = 0; i < 60; i++) assertThat(hunt(true)).containsEntry("success", true);
        assertThat(java.util.Collections.frequency(nicksTried, "3")).isEqualTo(30);
        assertThat(java.util.Collections.frequency(nicksTried, "2")).isEqualTo(30);
        assertThat(controller.scanNicksSpent()).isTrue();
        assertThat(hunt(true)).containsEntry("code", VideoToolController.SCAN_NICK_BUSY);
        assertThat(nicksTried).hasSize(60);
        assertThat(hunt(false)).containsEntry("success", true);
    }
}
