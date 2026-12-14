package com.autopost.saas.service;

import java.net.http.HttpClient;
import java.time.Duration;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.http.*;
import org.springframework.stereotype.Service;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.RestTemplate;

@Service
public class FacebookScheduleGateway {
    private static final String BASE = "https://graph.facebook.com/v24.0/";
    private final RestTemplate http;

    public FacebookScheduleGateway() {
        var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
        var factory = new JdkClientHttpRequestFactory(client);
        factory.setReadTimeout(Duration.ofSeconds(65));
        http = new RestTemplate(factory);
    }

    private HttpHeaders headers(String token) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(token);
        headers.setContentType(MediaType.APPLICATION_FORM_URLENCODED);
        return headers;
    }

    private String submit(String path, String token, LinkedMultiValueMap<String,String> fields) {
        fields.set("published", "false");
        JsonNode result = http.postForObject(BASE + path, new HttpEntity<>(fields, headers(token)), JsonNode.class);
        String id = result == null ? "" : result.path("id").asText("");
        if (!id.matches("[0-9]+(_[0-9]+)?")) throw new IllegalStateException("Missing Facebook ID");
        return id;
    }

    public String schedule(String page, String token, String message, String photo, long at) {
        var fields = new LinkedMultiValueMap<String,String>();
        fields.set("message", message);
        fields.set("scheduled_publish_time", Long.toString(at));
        if (!photo.isBlank()) {
            var upload = new LinkedMultiValueMap<String,String>();
            upload.set("url", photo);
            String photoId = submit(page + "/photos", token, upload);
            fields.set("attached_media[0]", "{\"media_fbid\":\"" + photoId + "\"}");
        }
        return submit(page + "/feed", token, fields);
    }

    public String check(String id, String token, long at) {
        JsonNode post = http.exchange(BASE + id + "?fields=is_published,scheduled_publish_time",
                HttpMethod.GET, new HttpEntity<>(headers(token)), JsonNode.class).getBody();
        if (post == null || !post.path("is_published").isBoolean()) return "UNKNOWN";
        if (post.get("is_published").asBoolean()) return "PUBLISHED";
        return post.path("scheduled_publish_time").asLong() == at && at > java.time.Instant.now().getEpochSecond()
                ? "CONFIRMED" : "UNKNOWN";
    }
}
