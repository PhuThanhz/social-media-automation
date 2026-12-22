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

/** Group kín: chỉ nick 2 là thành viên → phải tự đổi sang nick 2 và nhớ cho lần sau. */
class ScanNickFallbackTest {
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
            boolean member = nick.equals("2") && req.contains("groups/kin");
            byte[] out = (member ? "{\"success\":true,\"items\":[{\"url\":\"https://www.facebook.com/groups/kin/posts/9\",\"caption\":\"a\"}]}"
                    : "{\"success\":false,\"code\":\"PRIVATE_GROUP_NO_ACCESS\",\"error\":\"Via đang chọn chưa tham gia nhóm riêng tư này\"}").getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(member ? 200 : 400, out.length);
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

    private static SocialAccount nick(long id) {
        return SocialAccount.builder().id(id).platform("FACEBOOK").tokenStatus("OK").accessToken("c_user=" + id + "; xs=x").build();
    }

    private ResponseEntity<Map<String, Object>> hunt(String group) {
        return controller.huntFacebookGroup(new HashMap<>(Map.of("groupUrl", "https://www.facebook.com/groups/" + group)));
    }

    @Test
    void switchesToMemberNickAndRemembersIt() {
        for (int i = 0; i < 4; i++) {
            assertThat(hunt("kin").getBody()).containsEntry("success", true);
        }
        assertThat(nicksTried.get(nicksTried.size() - 1)).isEqualTo("2");
        // Nick 1 và 3 mỗi nick chỉ bị thử tối đa 1 lần cho group này
        assertThat(nicksTried.stream().filter("1"::equals).count()).isLessThanOrEqualTo(1);
        assertThat(nicksTried.stream().filter("3"::equals).count()).isLessThanOrEqualTo(1);
    }

    @Test
    void failsClearlyWhenNoNickIsMember() {
        ResponseEntity<Map<String, Object>> r = hunt("khac");
        assertThat(r.getStatusCode().is4xxClientError()).isTrue();
        assertThat(nicksTried).containsExactlyInAnyOrder("1", "2", "3");
    }
}
