package com.autopost.saas.controller;

import com.autopost.saas.entity.FacebookSchedule;
import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.repository.*;
import com.autopost.saas.service.FacebookScheduleGateway;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.server.ResponseStatusException;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.Instant;
import java.util.*;

@RestController
@RequestMapping("/api/facebook-schedules")
@RequiredArgsConstructor
public class FacebookScheduleController {
    private final UserRepository users;
    private final SocialAccountRepository accounts;
    private final FacebookScheduleRepository receipts;
    private final FacebookScheduleGateway graph;

    public record Request(Long accountId, long publishAt, String message, String photo) {}

    private Long owner(Principal principal) {
        if (principal == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        return users.findByEmail(principal.getName()).orElseThrow(
                () -> new ResponseStatusException(HttpStatus.FORBIDDEN)).getId();
    }

    private SocialAccount page(Long accountId, Long ownerId) {
        return accounts.findByIdAndUserId(accountId, ownerId)
                .filter(a -> "FACEBOOK_PAGE".equals(a.getPlatform()) && "PAGE_TOKEN".equals(a.getAccountType()))
                .filter(a -> a.getPlatformAccountId() != null && a.getPlatformAccountId().matches("[0-9]+"))
                .filter(a -> a.getAccessToken() != null && !a.getAccessToken().isBlank()
                        && !"EXPIRED".equals(a.getTokenStatus()))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.FORBIDDEN));
    }

    @GetMapping
    public List<FacebookSchedule> history(Principal principal) {
        return receipts.findTop100ByOwnerIdOrderByIdDesc(owner(principal));
    }

    @PostMapping
    public FacebookSchedule schedule(@RequestBody Request req, Principal principal) throws NoSuchAlgorithmException {
        Long user = owner(principal);
        long delay = req.publishAt() - Instant.now().getEpochSecond();
        String text = Objects.toString(req.message(), "").strip();
        String photo = Objects.toString(req.photo(), "").strip();
        if (req.accountId() == null || delay < 600 || delay > 75L * 86400 || text.isEmpty()
                || text.length() > 63206 || photo.length() > 4096 || (!photo.isEmpty() && !photo.matches("https://[^\\s]+")))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        SocialAccount account = page(req.accountId(), user);
        if (Boolean.TRUE.equals(account.getPaused())) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        FacebookSchedule row = new FacebookSchedule();
        row.setOwnerId(user);
        row.setAccountId(account.getId());
        row.setPageId(account.getPlatformAccountId());
        row.setPageName(account.getPageName());
        row.setPublishAt(req.publishAt());
        row.setPreview(text.substring(0, text.offsetByCodePoints(0, Math.min(100, text.codePointCount(0, text.length())))));
        row.setState("UNKNOWN");
        String key = user + "|" + row.getPageId() + "|" + req.publishAt() + "|" + photo.length() + "|" + photo + text;
        row.setFingerprint(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(key.getBytes(StandardCharsets.UTF_8))));
        // Commit the unique reservation before POST. A lost response must never trigger a second post.
        try {
            row = receipts.saveAndFlush(row);
        } catch (DataIntegrityViolationException duplicate) {
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        }
        try {
            row.setRemoteId(graph.schedule(row.getPageId(), account.getAccessToken(), text, photo, req.publishAt()));
        } catch (HttpClientErrorException rejected) {
            row.setState("REJECTED");
            row.setFingerprint(null);
            return receipts.save(row);
        } catch (RuntimeException uncertain) {
            return row;
        }
        row = receipts.saveAndFlush(row);
        return verify(row, account);
    }

    @PostMapping("/{id}/check")
    public FacebookSchedule check(@PathVariable Long id, Principal principal) {
        Long user = owner(principal);
        FacebookSchedule row = receipts.findByIdAndOwnerId(id, user)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        if (row.getRemoteId() == null) return row;
        SocialAccount account = page(row.getAccountId(), user);
        if (!row.getPageId().equals(account.getPlatformAccountId())) throw new ResponseStatusException(HttpStatus.CONFLICT);
        return verify(row, account);
    }

    private FacebookSchedule verify(FacebookSchedule row, SocialAccount account) {
        try {
            row.setState(graph.check(row.getRemoteId(), account.getAccessToken(), row.getPublishAt()));
        } catch (RuntimeException unavailable) {
            row.setState("UNKNOWN");
        }
        return receipts.save(row);
    }
}
