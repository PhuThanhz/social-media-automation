package com.autopost.saas.controller;

import com.autopost.saas.repository.SocialAccountRepository;
import com.autopost.saas.repository.UserRepository;
import com.fasterxml.jackson.databind.JsonNode;
import lombok.RequiredArgsConstructor;
import org.springframework.http.*;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.client.*;
import org.springframework.web.server.ResponseStatusException;

import java.net.URI;
import java.net.http.HttpClient;
import java.security.Principal;
import java.time.Duration;

@RestController
@RequestMapping("/api/page-avatars")
@RequiredArgsConstructor
public class PageAvatarController {
    private final UserRepository users;
    private final SocialAccountRepository accounts;
    private final RestTemplate graph = client();

    private static RestTemplate client() {
        var factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(10)).build());
        factory.setReadTimeout(Duration.ofSeconds(60));
        return new RestTemplate(factory);
    }

    public record Change(String pageId, String picture) {}
    public record Result(String state, int code) {}

    @PostMapping("/{id}")
    public Result change(@PathVariable Long id, @RequestBody Change change, Principal principal) {
        if (principal == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        var user = users.findByEmail(principal.getName()).orElseThrow(
                () -> new ResponseStatusException(HttpStatus.FORBIDDEN));
        var page = accounts.findByIdAndUserId(id, user.getId())
                .filter(a -> "FACEBOOK_PAGE".equals(a.getPlatform()) && "PAGE_TOKEN".equals(a.getAccountType()))
                .filter(a -> a.getPlatformAccountId() != null && a.getPlatformAccountId().matches("[0-9]+")
                        && a.getPlatformAccountId().equals(change.pageId()))
                .filter(a -> !Boolean.TRUE.equals(a.getPaused()) && !"EXPIRED".equals(a.getTokenStatus())
                        && a.getAccessToken() != null && !a.getAccessToken().isBlank())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.FORBIDDEN));
        try {
            var uri = URI.create(change.picture() == null ? "" : change.picture().strip());
            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null ||
                    uri.getUserInfo() != null || uri.toString().length() > 4096)
                throw new IllegalArgumentException();
            // Only Meta downloads the image. Never attach Page credentials to the image host.
            var form = new LinkedMultiValueMap<String,String>();
            form.set("picture", uri.toASCIIString());
            var headers = new HttpHeaders();
            headers.setBearerAuth(page.getAccessToken());
            headers.setContentType(MediaType.APPLICATION_FORM_URLENCODED);
            JsonNode body = graph.postForObject("https://graph.facebook.com/v24.0/" + change.pageId() + "/picture",
                    new HttpEntity<>(form, headers), JsonNode.class);
            boolean ok = body != null && !body.has("error") &&
                    (body.asBoolean(false) || body.path("success").asBoolean(false));
            return new Result(ok ? "OK" : "UNKNOWN", 0);
        } catch (IllegalArgumentException invalid) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        } catch (HttpClientErrorException rejected) {
            int code = 0;
            try {
                var error = rejected.getResponseBodyAs(JsonNode.class);
                if (error != null) code = error.path("error").path("code").asInt();
            } catch (RuntimeException ignored) { /* Don't expose raw Graph responses. */ }
            return new Result("REJECTED", code);
        } catch (RestClientException unavailable) {
            return new Result("UNKNOWN", 0);
        }
    }
}
