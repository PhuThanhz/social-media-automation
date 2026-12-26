package com.autopost.saas.desktop;

import com.autopost.saas.entity.User;
import com.autopost.saas.repository.ExtensionPairingRepository;
import com.autopost.saas.repository.UserRepository;
import com.autopost.saas.security.DesktopSessionTokenFilter;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;

import java.time.Clock;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;

/** Ghép nối extension: mã dùng 1 lần, token chỉ mở đúng các API cho phép (H2 trong bộ nhớ). */
@DataJpaTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:extpair;MODE=MySQL;DATABASE_TO_LOWER=TRUE;CASE_INSENSITIVE_IDENTIFIERS=TRUE;NON_KEYWORDS=VALUE,KEY,USER,YEAR,MONTH,DAY,HOUR,MINUTE,SECOND",
        "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password=",
        "spring.jpa.database-platform=org.hibernate.dialect.H2Dialect",
        "spring.jpa.hibernate.ddl-auto=create-drop", "spring.flyway.enabled=false"})
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
class ExtensionPairingTest {

    @Autowired ExtensionPairingRepository pairings;
    @Autowired UserRepository users;
    ExtensionPairingService service;
    User an;
    User binh;

    @BeforeEach
    void setUp() {
        service = new ExtensionPairingService(pairings, users);
        an = users.save(User.builder().username("An").email("an").password("x").build());
        binh = users.save(User.builder().username("Binh").email("binh").password("x").build());
    }

    @AfterEach
    void clear() {
        SecurityContextHolder.clearContext();
    }

    private String token(User u) {
        return service.pair(service.createCode(u.getId()), "Chrome").orElseThrow().token();
    }

    @Test
    void codeWorksOnceAndOnlyHashIsStored() {
        String code = service.createCode(an.getId());
        String typed = " " + code.substring(0, 4).toLowerCase() + "-" + code.substring(4) + " ";
        String token = service.pair(typed, null).orElseThrow().token();
        assertThat(service.pair(code, null)).isEmpty();
        assertThat(service.authenticate(token)).get().extracting(User::getEmail).isEqualTo("an");
        assertThat(service.list(an.getId())).singleElement()
                .satisfies(p -> assertThat(p.getTokenHash()).isNotEqualTo(token).hasSize(64));
    }

    @Test
    void expiredCodeIsRejected() {
        String code = service.createCode(an.getId());
        service.clock = Clock.offset(Clock.systemDefaultZone(), Duration.ofMinutes(5).plusSeconds(1));
        assertThat(service.pair(code, null)).isEmpty();
    }

    @Test
    void fiveWrongCodesCancelPendingCode() {
        String code = service.createCode(an.getId());
        for (int i = 0; i < 5; i++) assertThat(service.pair("SAI" + i, null)).isEmpty();
        assertThat(service.pair(code, null)).isEmpty();
    }

    @Test
    void lockedUserAndRevokedTokenStopWorking() {
        String a = token(an);
        String b = token(binh);
        an.setDisabled(true);
        users.save(an);
        assertThat(service.authenticate(a)).isEmpty();
        service.revokeToken(b);
        assertThat(service.authenticate(b)).isEmpty();
    }

    @Test
    void usersOnlySeeAndRevokeTheirOwnPairings() {
        String a = token(an);
        Long id = service.list(an.getId()).get(0).getId();
        assertThat(service.list(binh.getId())).isEmpty();
        assertThat(service.revoke(binh.getId(), id)).isFalse();
        assertThat(service.authenticate(a)).isPresent();
        assertThat(service.revoke(an.getId(), id)).isTrue();
        assertThat(service.authenticate(a)).isEmpty();
    }

    @Test
    void pairRequiresExtensionOrigin() {
        var controller = new ExtensionPairingController(service, users, null);
        String code = service.createCode(an.getId());
        assertThat(controller.pair(null, Map.of("code", code)).getStatusCode().value()).isEqualTo(403);
        assertThat(controller.pair("https://evil.example", Map.of("code", code)).getStatusCode().value()).isEqualTo(403);
        assertThat(controller.pair("chrome-extension://abc", Map.of("code", code)).getStatusCode().value()).isEqualTo(200);
    }

    @Test
    void tokenOnlyOpensAllowedRoutesAsPairedUser() throws Exception {
        String t = token(binh);
        assertThat(call("GET", "/api/content-lanes", t)).isEqualTo("200 binh");
        assertThat(call("POST", "/api/viral-sources/telegram-import", t)).isEqualTo("200 binh");
        assertThat(call("POST", "/api/connections/12/scan-managed-pages", t)).isEqualTo("200 binh");
        assertThat(call("GET", "/api/connections", t)).isEqualTo("403 null");
        assertThat(call("POST", "/api/connections", t)).isEqualTo("403 null");
        assertThat(call("POST", "/api/queue/add-from-urls", t)).isEqualTo("403 null");
        assertThat(call("POST", "/api/desktop/extension/code", t)).isEqualTo("403 null");
        assertThat(call("GET", "/api/content-lanes/../connections", t)).isEqualTo("403 null");
        assertThat(call("GET", "/api/content-lanes", "sai")).isEqualTo("401 null");
        assertThat(call("GET", "/api/content-lanes", null)).isEqualTo("401 null");
    }

    /** "mã HTTP + người dùng" mà controller phía sau sẽ thấy */
    private String call(String method, String path, String token) throws Exception {
        SecurityContextHolder.clearContext();
        var filter = new DesktopSessionTokenFilter("phien", "worker", service::authenticate);
        var req = new MockHttpServletRequest(method, path);
        if (token != null) req.addHeader(DesktopSessionTokenFilter.EXTENSION_HEADER, token);
        var res = new MockHttpServletResponse();
        AtomicReference<String> name = new AtomicReference<>();
        filter.doFilter(req, res, (a, b) -> name.set(SecurityContextHolder.getContext().getAuthentication().getName()));
        return res.getStatus() + " " + name.get();
    }
}
