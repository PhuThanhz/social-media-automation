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

import org.springframework.core.io.ByteArrayResource;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Base64;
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
            String picture = change.picture() == null ? "" : change.picture().strip();
            var form = new LinkedMultiValueMap<String,String>();
            if (picture.startsWith(JPEG_PREFIX)) {
                String photoId = uploadPhoto(change.pageId(), page.getAccessToken(), picture);
                if (photoId == null) return new Result("UNKNOWN", 0);
                form.set("photo", photoId);
            } else {
                var uri = URI.create(picture);
                if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null ||
                        uri.getUserInfo() != null || picture.length() > 4096)
                    throw new IllegalArgumentException();
                form.set("picture", uri.toASCIIString());
            }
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

    private static final String JPEG_PREFIX = "data:image/jpeg;base64,";

    private String uploadPhoto(String pageId, String token, String data) {
        if (data.length() > 4_000_000) throw new IllegalArgumentException();
        byte[] bytes = Base64.getDecoder().decode(data.substring(JPEG_PREFIX.length()));
        try (var stream = new MemoryCacheImageInputStream(new ByteArrayInputStream(bytes))) {
            var readers = ImageIO.getImageReaders(stream);
            if (!readers.hasNext()) throw new IllegalArgumentException();
            var reader = readers.next();
            try {
                reader.setInput(stream);
                if (!"JPEG".equalsIgnoreCase(reader.getFormatName()) || reader.getWidth(0) > 1024
                        || reader.getWidth(0) != reader.getHeight(0)) throw new IllegalArgumentException();
                reader.read(0);
            } finally {
                reader.dispose();
            }
        } catch (IOException invalid) {
            throw new IllegalArgumentException(invalid);
        }
        var form = new LinkedMultiValueMap<String,Object>();
        form.set("published", "false");
        form.set("source", new ByteArrayResource(bytes) {
            @Override public String getFilename() { return "avatar.jpg"; }
        });
        var headers = new HttpHeaders();
        headers.setBearerAuth(token);
        headers.setContentType(MediaType.MULTIPART_FORM_DATA);
        JsonNode response = graph.postForObject("https://graph.facebook.com/v24.0/" + pageId + "/photos",
                new HttpEntity<>(form, headers), JsonNode.class);
        String id = response == null ? "" : response.path("id").asText("");
        return id.matches("[0-9]+") ? id : null;
    }
}
