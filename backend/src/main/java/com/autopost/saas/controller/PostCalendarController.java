package com.autopost.saas.controller;

import com.autopost.saas.entity.SocialAccount;
import com.autopost.saas.entity.User;
import com.autopost.saas.repository.FacebookScheduleRepository;
import com.autopost.saas.repository.PostQueueRepository;
import com.autopost.saas.repository.SocialAccountRepository;
import com.autopost.saas.repository.UserRepository;
import com.autopost.saas.service.PostCalendar;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.YearMonth;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** Tab "Lịch tháng" của trang Đăng tự động: bài của từng Via trong cả tháng. Chỉ đọc; đổi giờ dùng PATCH /api/queue/{id}/schedule. */
@RestController
@RequestMapping("/api/queue/calendar")
@RequiredArgsConstructor
public class PostCalendarController {

    private final PostQueueRepository postQueueRepository;
    private final FacebookScheduleRepository facebookScheduleRepository;
    private final SocialAccountRepository socialAccountRepository;
    private final UserRepository userRepository;

    @GetMapping("/month")
    public ResponseEntity<Map<String, Object>> month(@RequestParam String month, @RequestParam(required = false) String via,
                                                     @RequestParam(required = false) String pageId,
                                                     @RequestParam(required = false) PostCalendar.Channel channel, Authentication authentication) {
        YearMonth ym;
        try {
            ym = YearMonth.parse(month);
        } catch (DateTimeParseException e) {
            return ResponseEntity.badRequest().body(Map.of("message", "Tháng không đúng định dạng"));
        }
        LocalDateTime now = LocalDateTime.now();
        Long userId = resolveUser(authentication).getId();
        List<SocialAccount> accounts = socialAccountRepository.findByUserId(userId);
        List<PostCalendar.Item> items = load(userId, accounts, ym.atDay(1), ym.plusMonths(1).atDay(1), now);
        return ResponseEntity.ok(PostCalendar.month(items, accounts, ym, blankToNull(via), blankToNull(pageId), channel, now));
    }

    @GetMapping("/day")
    public ResponseEntity<Map<String, Object>> day(@RequestParam String date, @RequestParam(required = false) String via,
                                                   @RequestParam(required = false) String pageId,
                                                     @RequestParam(required = false) PostCalendar.Channel channel, Authentication authentication) {
        LocalDate d;
        try {
            d = LocalDate.parse(date);
        } catch (DateTimeParseException e) {
            return ResponseEntity.badRequest().body(Map.of("message", "Ngày không đúng định dạng"));
        }
        LocalDateTime now = LocalDateTime.now();
        Long userId = resolveUser(authentication).getId();
        List<SocialAccount> accounts = socialAccountRepository.findByUserId(userId);
        List<PostCalendar.Item> items = load(userId, accounts, d, d.plusDays(1), now);
        return ResponseEntity.ok(Map.of("date", date, "items", PostCalendar.day(items, d, blankToNull(via), blankToNull(pageId), channel, now)));
    }

    private List<PostCalendar.Item> load(Long userId, List<SocialAccount> accounts, LocalDate from, LocalDate to, LocalDateTime now) {
        List<Object[]> rows = new ArrayList<>(postQueueRepository.findPublishedForCalendar(userId, from.atStartOfDay(), to.atStartOfDay()));
        rows.addAll(postQueueRepository.findOpenForCalendar(userId, to.atStartOfDay()));
        List<PostCalendar.Item> items = new ArrayList<>(PostCalendar.items(rows, accounts, now));
        ZoneId zone = ZoneId.systemDefault();
        items.addAll(PostCalendar.metaItems(facebookScheduleRepository.findByOwnerIdAndPublishAtBetween(userId,
                from.atStartOfDay(zone).toEpochSecond(), to.atStartOfDay(zone).toEpochSecond() - 1), accounts, now));
        return items;
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s;
    }

    private User resolveUser(Authentication authentication) {
        if (authentication != null && authentication.getName() != null) {
            return userRepository.findByEmail(authentication.getName())
                    .orElseGet(() -> userRepository.findFirstByOrderByIdAsc().orElseThrow());
        }
        return userRepository.findByEmail("admin@gmail.com")
                .orElseGet(() -> userRepository.findFirstByOrderByIdAsc().orElseThrow());
    }
}
