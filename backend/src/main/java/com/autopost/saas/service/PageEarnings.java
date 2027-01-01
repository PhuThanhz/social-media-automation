package com.autopost.saas.service;

import com.autopost.saas.entity.PageDailyStat;
import com.fasterxml.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.*;

/**
 * Tiền ước tính từ Kiếm tiền nội dung (content_monetization_earnings) — hàm thuần, không đụng CSDL hay mạng.
 *
 * Tài liệu Meta KHÔNG ghi đơn vị. Đo thật 01/01/2027: {"currency":"USD","microAmount":274000000} nghĩa là 274 XU = 2,74 $,
 * không phải 274 $ (nhiều ngày ra đúng số nguyên xu, và user xác nhận số đọc theo đô là sai). CSDL giữ nguyên con số gốc ×
 * 1.000.000; chỉ đổi sang đơn vị chính ở {@link #amount}. currency null = Facebook không ghi loại tiền → không đổi.
 */
final class PageEarnings {

    static final String METRIC = "content_monetization_earnings";
    private static final BigDecimal MICRO = BigDecimal.valueOf(1_000_000);

    private PageEarnings() {}

    record Money(long micros, String currency) {}

    /** Tổng 1 kỳ: days = số ngày thật sự có số; to = ngày cuối có số. */
    record Period(double amount, Double previous, Double pct, String currency, int days, LocalDate to) {}

    /** Nhận số trần, {currency, microAmount|amount} hoặc object tách theo nguồn (cộng lại). Không đọc được → null, không phải 0. */
    static Money parse(JsonNode v) {
        if (v == null || v.isNull() || v.isMissingNode()) return null;
        if (v.isNumber()) return new Money(micros(v.decimalValue()), null);
        if (!v.isObject()) return null;
        String currency = v.path("currency").asText(null);
        for (String f : List.of("microAmount", "micro_amount")) {
            if (v.path(f).isNumber()) return new Money(v.path(f).asLong(), currency);
        }
        if (v.path("amount").isNumber()) return new Money(micros(v.path("amount").decimalValue()), currency);
        Money sum = null;
        for (JsonNode part : v) {
            Money m = parse(part);
            if (m == null) continue;
            if (sum != null && !Objects.equals(sum.currency(), m.currency())) return null;
            sum = new Money((sum == null ? 0 : sum.micros()) + m.micros(), m.currency());
        }
        return sum;
    }

    private static long micros(BigDecimal n) {
        return n.multiply(MICRO).setScale(0, RoundingMode.HALF_UP).longValue();
    }

    /** Số gốc → đơn vị chính của loại tiền (USD chia 100 xu, VND không có đơn vị lẻ). */
    static Double amount(Long micros, String currency) {
        return micros == null ? null : micros / 1_000_000.0 / minorUnits(currency);
    }

    private static double minorUnits(String currency) {
        if (currency == null) return 1;
        try {
            return Math.pow(10, Math.max(0, Currency.getInstance(currency).getDefaultFractionDigits()));
        } catch (IllegalArgumentException e) {
            return 100;
        }
    }

    static Period period(List<PageDailyStat> rows, int length) {
        return period(rows, PageGrowth.Range.of(length, null, null));
    }

    static Period period(List<PageDailyStat> rows, PageGrowth.Range range) {
        List<PageDailyStat> has = rows.stream().filter(r -> r.getEarningsMicros() != null)
                .sorted(Comparator.comparing(PageDailyStat::getStatDate)).toList();
        if (has.isEmpty()) return null;
        PageDailyStat last = has.get(has.size() - 1);
        // Facebook đổi loại tiền giữa chừng → không cộng lẫn
        if (has.stream().anyMatch(r -> !Objects.equals(r.getEarningsCurrency(), last.getEarningsCurrency()))) {
            has = has.stream().filter(r -> Objects.equals(r.getEarningsCurrency(), last.getEarningsCurrency())).toList();
        }
        LocalDate end = range.fixed() ? range.to() : last.getStatDate();
        PageGrowth.Delta d = PageGrowth.delta(has, end.minusDays(range.days() - 1L), end, PageDailyStat::getEarningsMicros);
        if (d.current() == null) return null;
        String currency = last.getEarningsCurrency();
        Double previous = amount(d.previous(), currency);
        Double pct = previous != null && previous >= 1 ? d.pct() : null; // mốc dưới 1 đơn vị thì % vô nghĩa
        return new Period(amount(d.current(), currency), previous, pct, currency, d.days(), end);
    }

    /** Tổng mọi page; khác loại tiền thì không cộng (null). */
    static Map<String, Object> total(Collection<Period> periods) {
        List<Period> has = periods.stream().filter(Objects::nonNull).toList();
        if (has.isEmpty() || has.stream().map(Period::currency).distinct().count() > 1) return null;
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("amount", has.stream().mapToDouble(Period::amount).sum());
        m.put("currency", has.get(0).currency());
        m.put("pages", has.size());
        return m;
    }
}
