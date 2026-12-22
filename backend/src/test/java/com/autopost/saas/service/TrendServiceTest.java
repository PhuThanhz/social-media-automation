package com.autopost.saas.service;

import com.autopost.saas.entity.TrendItem;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

class TrendServiceTest {

    @Test
    void parsesGoogleTrendingNowFromPageHtml() throws Exception {
        String html = "<script>AF_initDataCallback({key: 'ds:0', hash: '1', data:[null,[" +
                "[\"giá vàng\",null,\"VN\",[1797167400],null,null,5000,null,1000,[\"giá vàng\",\"giá vàng hôm nay\",\"sjc\"],[3],[[1,\"vi\",\"VN\"]],\"gia vang\"]," +
                "[\"fulham\",null,\"VN\",[1797094800],[1797096000],null,100,null,200,[\"fulham\"],[17],null,\"fulham\"]" +
                "]], sideChannel: {}});</script>";
        List<TrendItem> items = TrendService.parseGoogle(html);

        assertThat(items).hasSize(2);
        TrendItem gold = items.get(0);
        assertThat(gold.getTitle()).isEqualTo("giá vàng");
        assertThat(gold.getItemKey()).isEqualTo("gia vang");
        assertThat(gold.getVolume()).isEqualTo(5000L);
        assertThat(gold.getGrowthPct()).isEqualTo(1000);
        assertThat(gold.getCategories()).isEqualTo("3");
        assertThat(gold.getEndedAt()).isNull();
        assertThat(gold.getRelated()).isEqualTo("giá vàng hôm nay\nsjc");
        assertThat(items.get(1).getEndedAt()).isNotNull();
    }

    @Test
    void parsesMostReadListsOfBothOutlets() {
        String vne = "<h3 class=\"title-news\">\n <a data-medium=\"x\" href=\"https://vnexpress.net/a-1.html\" title=\"Người gốc Á đánh trả kẻ gây hấn tại ga tàu\">x</a></h3>"
                + "<h3 class=\"title-news\"><a href=\"https://vnexpress.net/a-1.html\" title=\"Người gốc Á đánh trả kẻ gây hấn tại ga tàu\">dup</a></h3>";
        String tt = "<a class=\"box-category-link-title\" data-type=\"0\" href=\"/el-nino-1.htm\" title=\"El Nino đ&amp;#225;nh thức h&amp;#224;ng triệu hạt giống\">";

        List<TrendItem> a = TrendService.parseMostRead(vne, TrendService.NEWS_SITES.get(0));
        List<TrendItem> b = TrendService.parseMostRead(tt, TrendService.NEWS_SITES.get(1));

        assertThat(a).hasSize(1);
        assertThat(a.get(0).getRankNo()).isEqualTo(1);
        assertThat(b.get(0).getUrl()).isEqualTo("https://tuoitre.vn/el-nino-1.htm");
        assertThat(b.get(0).getTitle()).isEqualTo("El Nino đánh thức hàng triệu hạt giống");
    }

    @Test
    void matchesLanesByCategoryKeywordAndProvince() {
        var kinhTe = new TrendService.LaneProfile(7L, "Kinh tế", Set.of(3), List.of("gia xang"));
        var diaPhuong = new TrendService.LaneProfile(8L, "Địa phương", Set.of(20), List.of("da nang", "quang nam"));
        var lanes = List.of(kinhTe, diaPhuong);

        TrendItem gold = TrendItem.builder().title("giá vàng").categories("3").build();
        TrendItem fuel = TrendItem.builder().title("giá xăng dầu hôm nay").categories("11").build();
        TrendItem storm = TrendItem.builder().title("bão số 9").categories("11").related("bão đà nẵng\nmưa lớn").build();
        TrendItem football = TrendItem.builder().title("arsenal").categories("17").build();
        TrendItem hagl = TrendItem.builder().title("cahn đấu với hoàng anh gia lai").categories("17").build();
        var diaPhuongGiaLai = new TrendService.LaneProfile(8L, "Địa phương", Set.of(20), List.of("gia lai"));
        assertThat(TrendService.matchLanes(hagl, List.of(diaPhuongGiaLai))).isEmpty();

        assertThat(TrendService.matchLanes(gold, lanes)).containsExactly(7L);
        assertThat(TrendService.matchLanes(fuel, lanes)).containsExactly(7L);
        assertThat(TrendService.matchLanes(storm, lanes)).containsExactly(8L);
        assertThat(TrendService.matchLanes(football, lanes)).isEmpty();
    }

    @Test
    void guessesGoogleCategoriesFromLaneNames() {
        assertThat(TrendService.guessCategories("Tin tức giải trí")).containsExactly(4);
        assertThat(TrendService.guessCategories("Y tế sức khoẻ")).containsExactly(7);
        assertThat(TrendService.guessCategories("Kinh tế")).containsExactly(3);
        assertThat(TrendService.guessCategories("Địa phương")).containsExactly(20);
        assertThat(TrendService.guessCategories("Công nghệ & AI")).contains(18);
        assertThat(TrendService.guessCategories("Thú cưng")).containsExactly(13);
        assertThat(TrendService.normalize("Đà Nẵng – Quảng Nam")).isEqualTo("da nang quang nam");
    }

    @Test
    void decodesHexEntitiesInNewsTitles() {
        org.assertj.core.api.Assertions.assertThat(TrendService.unescape("Th&#x1B0;&#x1EE3;ng vi&#x1EC7;n &quot;M&#7929;&quot; &amp; H&agrave; N&#x1ED9;i"))
                .startsWith("Thượng viện \"Mỹ\" & H");
        org.assertj.core.api.Assertions.assertThat(TrendService.unescape(null)).isNull();
    }
}
