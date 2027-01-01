package com.autopost.saas.service;

import com.autopost.saas.entity.*;
import com.autopost.saas.repository.*;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.*;

/**
 * Template nguồn theo công ty: gói tuyến (từ khoá + lịch quét) + nguồn FB/Reddit/RSS + chủ đề Tin nóng
 * + nhóm FB mặc định thành một JSON. Xuất từ máy đã thiết lập sẵn, nạp vào máy khách.
 * Nạp kiểu bổ sung: không xoá, không ghi đè những gì khách đã chỉnh.
 */
@Service
@RequiredArgsConstructor
public class SourceTemplateService {

    public static final String FORMAT = "phusocial-source-template";
    private static final String GROUP_PLATFORM = "FACEBOOK_GROUP";

    private final ContentLaneRepository laneRepository;
    private final ViralSourceRepository sourceRepository;
    private final ContentTopicRepository topicRepository;
    private final SocialAccountRepository socialAccountRepository;
    private final UserRepository userRepository;

    /** Bộ tuyến + nguồn mặc định đóng gói trong app (resources/default-source-template.json). */
    @SuppressWarnings("unchecked")
    public Map<String, Object> defaultTemplate() {
        try (var in = getClass().getResourceAsStream("/default-source-template.json")) {
            if (in == null) return Map.of();
            return new com.fasterxml.jackson.databind.ObjectMapper().readValue(in, Map.class);
        } catch (Exception e) {
            return Map.of();
        }
    }

    /** Dấu phiên bản của bộ mặc định (đổi file json → các máy tự bổ sung phần mới một lần). */
    public String defaultTemplateVersion() {
        try (var in = getClass().getResourceAsStream("/default-source-template.json")) {
            if (in == null) return "";
            byte[] hash = java.security.MessageDigest.getInstance("SHA-256").digest(in.readAllBytes());
            return java.util.HexFormat.of().formatHex(hash, 0, 8);
        } catch (Exception e) {
            return "";
        }
    }

    /**
     * Bắt buộc mọi máy có đủ tuyến + nguồn mặc định: nạp bổ sung (không xoá / ghi đè gì của khách)
     * mỗi khi bộ mặc định đổi phiên bản. Trả về số mục đã thêm, hoặc null nếu phiên bản này đã nạp.
     */
    @Transactional
    public Map<String, Integer> ensureDefaultTemplate(AppSettingRepository settings) {
        String version = defaultTemplateVersion();
        if (version.isEmpty()) return null;
        String key = "source_template.default_applied";
        if (settings.findById(key).map(AppSetting::getValue).filter(version::equals).isPresent()) return null;
        Map<String, Object> data = defaultTemplate();
        if (data.isEmpty()) return null;
        Map<String, Integer> added = apply(data);
        settings.save(new AppSetting(key, version));
        return added;
    }

    /**
     * Nguồn cào riêng của nhóm (resources/team-sources.json, tạo bằng scripts/xuat-nguon.mjs): máy kéo code về
     * chỉ cần thêm nick là cào được. Mỗi phiên bản file nạp một lần; nguồn đã tự tắt thì giữ nguyên.
     */
    @Transactional
    @SuppressWarnings("unchecked")
    public Map<String, Integer> ensureTeamSources(AppSettingRepository settings) {
        byte[] raw;
        try (var in = getClass().getResourceAsStream("/team-sources.json")) {
            if (in == null) return null;
            raw = in.readAllBytes();
        } catch (java.io.IOException e) {
            return null;
        }
        String key = "source_template.team_applied";
        String version;
        Map<String, Object> data;
        try {
            version = java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(raw), 0, 8);
            data = new com.fasterxml.jackson.databind.ObjectMapper().readValue(raw, Map.class);
        } catch (Exception e) {
            return null;
        }
        if (settings.findById(key).map(AppSetting::getValue).filter(version::equals).isPresent()) return null;
        Map<String, Integer> result = apply(data);
        int off = 0;
        if (data.get("off") instanceof List<?> urls) {
            for (Object url : urls) {
                ViralSource s = sourceRepository.findByUrl(String.valueOf(url)).orElse(null);
                // Chỉ tắt nguồn chưa từng quét (máy mới); máy đang dùng thì giữ lựa chọn của người dùng
                if (s == null || s.getLastScannedAt() != null || !Boolean.TRUE.equals(s.getAutoScan())) continue;
                s.setAutoScan(false);
                sourceRepository.save(s);
                off++;
            }
        }
        result.put("off", off);
        Integer minutes = intOrNull(data.get("targetMinutes"));
        // Lần đầu nhận nguồn: bật cào luôn, kể cả máy từng để lịch cào ở mức tắt. Các lần sau giữ lựa chọn trên máy.
        // Đã gạt "Máy này tự lấy bài" thì công tắc đó vẫn chặn.
        boolean firstTime = settings.findById(key).isEmpty();
        boolean scanOff = settings.findById(ViralSourceScanService.KEY_TARGET_MINUTES).map(AppSetting::getValue).filter(v -> !"0".equals(v)).isEmpty();
        if (minutes != null && firstTime && scanOff) {
            settings.save(new AppSetting(ViralSourceScanService.KEY_TARGET_MINUTES, String.valueOf(minutes)));
        }
        settings.save(new AppSetting(key, version));
        return result;
    }

    public boolean hasLanes() {
        return laneRepository.count() > 0;
    }

    @Transactional(readOnly = true)
    public Map<String, Object> export(User user) {
        List<ViralSource> sources = sourceRepository.findAll();
        Map<Long, List<Map<String, Object>>> byLane = new HashMap<>();
        List<Map<String, Object>> unassigned = new ArrayList<>();
        for (ViralSource s : sources) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("name", s.getName());
            m.put("url", s.getUrl());
            m.put("type", s.getType());
            m.put("category", s.getCategory());
            m.put("description", s.getDescription());
            m.put("logoUrl", s.getLogoUrl());
            m.put("autoScan", s.getAutoScan());
            if (s.getTrust() != null) m.put("trust", s.getTrust());
            if (s.getLaneId() == null) unassigned.add(m);
            else byLane.computeIfAbsent(s.getLaneId(), k -> new ArrayList<>()).add(m);
        }

        List<Map<String, Object>> lanes = new ArrayList<>();
        laneRepository.findAll().stream()
                .sorted(Comparator.comparing(l -> l.getSortOrder() == null ? 0 : l.getSortOrder()))
                .forEach(l -> {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("name", l.getName());
                    m.put("keywords", l.getKeywords());
                    m.put("scanIntervalHours", l.getScanIntervalHours());
                    m.put("autoScan", l.getAutoScan());
                    m.put("sources", byLane.getOrDefault(l.getId(), List.of()));
                    lanes.add(m);
                });

        List<Map<String, Object>> topics = topicRepository.findAll().stream().map(t -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("name", t.getName());
            m.put("groupName", t.getGroupName());
            m.put("keywords", t.getKeywords());
            m.put("feedUrls", t.getFeedUrls());
            m.put("autoScan", t.getAutoScan());
            return m;
        }).toList();

        List<Map<String, Object>> groups = user == null ? List.of()
                : socialAccountRepository.findByUserIdAndPlatform(user.getId(), GROUP_PLATFORM).stream()
                .filter(g -> g.getPlatformAccountId() != null)
                .map(g -> {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("name", g.getPageName());
                    m.put("groupId", g.getPlatformAccountId());
                    return m;
                }).toList();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("format", FORMAT);
        out.put("formatVersion", 1);
        out.put("exportedAt", LocalDateTime.now().toString());
        out.put("lanes", lanes);
        out.put("unassignedSources", unassigned);
        out.put("topics", topics);
        out.put("groups", groups);
        return out;
    }

    /** Nạp template vào máy này (bổ sung). Trả về số mục đã thêm. */
    @Transactional
    public Map<String, Integer> apply(Map<String, Object> data) {
        int lanesAdded = 0, sourcesAdded = 0, topicsAdded = 0, groupsAdded = 0;

        Map<String, ContentLane> laneByName = new HashMap<>();
        laneRepository.findAll().forEach(l -> laneByName.put(key(l.getName()), l));
        int sortOrder = laneRepository.findAll().stream()
                .mapToInt(l -> l.getSortOrder() == null ? 0 : l.getSortOrder()).max().orElse(0);

        for (Map<String, Object> l : maps(data.get("lanes"))) {
            String name = str(l.get("name"));
            if (name == null) continue;
            ContentLane lane = laneByName.get(key(name));
            if (lane == null) {
                lane = ContentLane.builder()
                        .name(name)
                        .keywords(str(l.get("keywords")))
                        .scanIntervalHours(intOrNull(l.get("scanIntervalHours")))
                        .autoScan(bool(l.get("autoScan"), true))
                        .reviewMedia(str(l.get("reviewMedia")))
                        .captionLang(str(l.get("captionLang")))
                        .rawOnly(bool(l.get("rawOnly"), false) ? Boolean.TRUE : null)
                        .keywordMinLikes(intOrNull(l.get("keywordMinLikes")))
                        .sortOrder(++sortOrder)
                        .build();
                // lastScanAt để trống → vòng tự quét kéo bài ngay sau khi nạp, khách mở app là có bài
                lane = laneRepository.save(lane);
                laneByName.put(key(name), lane);
                lanesAdded++;
            } else if (str(lane.getKeywords()) == null && str(l.get("keywords")) != null) {
                lane.setKeywords(str(l.get("keywords")));
                laneRepository.save(lane);
            }
            for (Map<String, Object> s : maps(l.get("sources"))) {
                if (addSource(s, lane.getId())) sourcesAdded++;
            }
        }
        for (Map<String, Object> s : maps(data.get("unassignedSources"))) {
            if (addSource(s, null)) sourcesAdded++;
        }

        Set<String> topicNames = new HashSet<>();
        topicRepository.findAll().forEach(t -> topicNames.add(key(t.getName())));
        for (Map<String, Object> t : maps(data.get("topics"))) {
            String name = str(t.get("name"));
            if (name == null || topicNames.contains(key(name))) continue;
            ContentTopic topic = ContentTopic.builder()
                    .name(name)
                    .groupName(str(t.get("groupName")))
                    .keywords(str(t.get("keywords")))
                    .feedUrls(str(t.get("feedUrls")))
                    .autoScan(bool(t.get("autoScan"), true))
                    .build();
            topicRepository.save(topic);
            topicNames.add(key(name));
            topicsAdded++;
        }

        List<Map<String, Object>> groups = maps(data.get("groups"));
        if (!groups.isEmpty()) {
            for (User user : userRepository.findAll()) {
                for (Map<String, Object> g : groups) {
                    String groupId = str(g.get("groupId"));
                    if (groupId == null) continue;
                    if (socialAccountRepository.findByUserIdAndPlatformAndPlatformAccountId(user.getId(), GROUP_PLATFORM, groupId).isPresent()) continue;
                    SocialAccount acc = new SocialAccount();
                    acc.setUser(user);
                    acc.setPlatform(GROUP_PLATFORM);
                    acc.setPageName(Optional.ofNullable(str(g.get("name"))).orElse(groupId));
                    acc.setPlatformAccountId(groupId);
                    acc.setTokenStatus("OK");
                    socialAccountRepository.save(acc);
                    groupsAdded++;
                }
            }
        }

        Map<String, Integer> result = new LinkedHashMap<>();
        result.put("lanes", lanesAdded);
        result.put("sources", sourcesAdded);
        result.put("topics", topicsAdded);
        result.put("groups", groupsAdded);
        return result;
    }

    private boolean addSource(Map<String, Object> s, Long laneId) {
        String url = str(s.get("url"));
        if (url == null) return false;
        // File đi theo code ghi link kênh TikTok công khai; trong máy lưu dạng feed
        if (url.contains("tiktok.com/@")) {
            RssFeedService.HubFeed hub = RssFeedService.rssHubFeed(url, null);
            if (hub != null) url = hub.feedUrl();
        }
        Optional<ViralSource> existing = sourceRepository.findByUrl(url);
        if (existing.isPresent()) {
            ViralSource src = existing.get();
            boolean changed = false;
            if (src.getLaneId() == null && laneId != null) {
                src.setLaneId(laneId);
                changed = true;
            }
            if (src.getContinuous() == null && bool(s.get("continuous"), false)) {
                src.setContinuous(true);
                src.setAutoScan(true);
                changed = true;
            }
            if (changed) sourceRepository.save(src);
            return false;
        }
        ViralSource src = ViralSource.builder()
                .name(Optional.ofNullable(str(s.get("name"))).orElse(url))
                .url(url)
                .type(str(s.get("type")))
                .category(str(s.get("category")))
                .description(str(s.get("description")))
                .logoUrl(str(s.get("logoUrl")))
                .autoScan(bool(s.get("autoScan"), true))
                .trust(trustOrNull(s.get("trust")))
                .laneId(laneId)
                .continuous(bool(s.get("continuous"), false) ? Boolean.TRUE : null)
                .build();
        sourceRepository.save(src);
        return true;
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> maps(Object raw) {
        if (!(raw instanceof List<?> list)) return List.of();
        List<Map<String, Object>> out = new ArrayList<>();
        for (Object o : list) if (o instanceof Map<?, ?> m) out.add((Map<String, Object>) m);
        return out;
    }

    private static String key(String s) {
        return s == null ? "" : s.trim().toLowerCase(Locale.ROOT);
    }

    private static String str(Object o) {
        if (o == null) return null;
        String s = o.toString().trim();
        return s.isEmpty() ? null : s;
    }

    private static Integer intOrNull(Object o) {
        if (o == null) return null;
        try { return Math.max(1, Integer.parseInt(o.toString().trim())); } catch (NumberFormatException e) { return null; }
    }

    private static Integer trustOrNull(Object o) {
        if (o == null) return null;
        try { return Math.max(1, Math.min(5, Integer.parseInt(o.toString().trim()))); } catch (NumberFormatException e) { return null; }
    }

    private static boolean bool(Object o, boolean def) {
        return o == null ? def : Boolean.parseBoolean(o.toString());
    }
}
