/**
 * Danh mục nguồn tin 34 tỉnh, thành (sau sáp nhập 01/07/2025). Mọi link đã kiểm tra chạy ngày 12/12/2026:
 * - RSS: feed của báo / báo-đài tỉnh, có bài trong ngày.
 * - SITE: báo không có RSS → lấy bài mới qua Bing News "site:tên-miền" (tạo nguồn loại NEWS_SEARCH).
 * - FANPAGE: fanpage chính thống của báo/đài tỉnh (link lấy từ chân trang báo), đọc qua RSSHub — không cần nick.
 * Mỗi tỉnh luôn kèm "tin theo tên tỉnh" (Bing News, mọi báo). Tỉnh cũ đã sáp nhập nằm trong `merged`
 * để có thể thêm từ khoá tên cũ (người đọc vẫn quen gọi "Quảng Nam", "Bình Dương"…).
 * Kèm fanpage Cổng TTĐT / Công an tỉnh đã đọc thử qua RSSHub (tên trang khớp, có bài mới). Báo tỉnh cũ đã đóng/gộp
 * hết (12/2026) → tỉnh cũ lấy tin qua từ khoá tên tỉnh cũ; riêng Bạc Liêu còn fanpage báo.
 * Thiếu fanpage báo (RSSHub không đọc được, 12/12): Cao Bằng, Quảng Trị, Khánh Hòa, Lai Châu, Thái Nguyên, Vĩnh Long, Điện Biên.
 * Điện Biên chưa có nguồn báo đọc được (baodienbienphu.vn không RSS, Bing chưa lập chỉ mục).
 */
export type ProvinceRegion = 'BAC' | 'TRUNG' | 'TAY_NGUYEN' | 'NAM';

export interface ProvinceSource {
  kind: 'RSS' | 'SITE' | 'FANPAGE';
  /** Tên hiển thị của nguồn (báo / fanpage). */
  name: string;
  /** RSS: link feed · SITE: tên miền báo · FANPAGE: tên trang (facebook.com/<tên>). */
  ref: string;
}

export interface Province {
  name: string;
  /** Từ khoá tìm tin (mặc định = name). */
  keyword?: string;
  /** Tên gọi phổ biến khác mà báo chí vẫn dùng (VD: Sài Gòn, TP HCM). */
  aliases?: string[];
  region: ProvinceRegion;
  merged: string[];
  sources: ProvinceSource[];
  /** Nguồn riêng của tỉnh cũ (báo/đài tỉnh cũ còn hoạt động), theo tên tỉnh cũ. */
  oldSources?: Record<string, ProvinceSource[]>;
}

export const PROVINCE_REGIONS: { value: ProvinceRegion; label: string }[] = [
  { value: 'BAC', label: 'Miền Bắc' },
  { value: 'TRUNG', label: 'Miền Trung' },
  { value: 'TAY_NGUYEN', label: 'Tây Nguyên' },
  { value: 'NAM', label: 'Miền Nam' },
];

const rss = (name: string, ref: string): ProvinceSource => ({ kind: 'RSS', name, ref });
const site = (name: string, ref: string): ProvinceSource => ({ kind: 'SITE', name, ref });
const fb = (name: string, ref: string): ProvinceSource => ({ kind: 'FANPAGE', name, ref });

export const PROVINCES: Province[] = [
  // ── Miền Bắc ──
  { name: 'Hà Nội', region: 'BAC', merged: [], sources: [
    fb('Cổng TTĐT Hà Nội', 'thudo.gov.vn'),
    fb('Công an TP Hà Nội', 'ConganThuDo'),
    rss('Hà Nội Mới', 'https://hanoimoi.vn/rss/trang-chu'),
    rss('An ninh Thủ đô', 'https://anninhthudo.vn/rss/home.rss'),
    fb('Báo Hà Nội Mới', 'baohanoimoi'),
  ] },
  { name: 'Hải Phòng', region: 'BAC', merged: ['Hải Dương'], sources: [
    fb('Công an Hải Phòng', 'CongthongtindientuConganHaiPhong'),
    rss('Báo Hải Phòng', 'https://baohaiphong.vn/rss/trang-chu'),
    fb('Báo Hải Phòng', 'BaoHaiPhongPlusFB'),
  ] },
  { name: 'Quảng Ninh', region: 'BAC', merged: [], sources: [
    rss('Báo Quảng Ninh', 'https://baoquangninh.vn/rss/home.rss'),
    fb('Báo và PTTH Quảng Ninh', 'baovaptthquangninh'),
  ] },
  { name: 'Bắc Ninh', region: 'BAC', merged: ['Bắc Giang'], sources: [
    site('Báo và PT-TH Bắc Ninh', 'baobacninhtv.vn'),
    fb('Báo và PT-TH Bắc Ninh', 'baobacninhtv'),
  ] },
  { name: 'Hưng Yên', region: 'BAC', merged: ['Thái Bình'], sources: [
    fb('Công an Hưng Yên', 'cathungyen'),
    rss('Báo Hưng Yên · Xã hội', 'https://baohungyen.vn/rss/news/xa-hoi.rss'),
    fb('Báo và PT-TH Hưng Yên', 'truyenhinhhungyen'),
  ] },
  { name: 'Ninh Bình', region: 'BAC', merged: ['Hà Nam', 'Nam Định'], sources: [
    fb('Công an Ninh Bình', 'congantinhninhbinh'),
    rss('Báo và PT-TH Ninh Bình', 'https://nbtv.vn/rss/index.rss'),
    fb('Báo và PT-TH Ninh Bình', 'nbtv.vn'),
  ] },
  { name: 'Phú Thọ', region: 'BAC', merged: ['Vĩnh Phúc', 'Hòa Bình'], sources: [
    fb('Công an Phú Thọ', 'CongantinhPhuTho19'),
    rss('Báo Phú Thọ', 'https://baophutho.vn/feed'),
    fb('Báo Phú Thọ', 'baophutho'),
  ] },
  { name: 'Thái Nguyên', region: 'BAC', merged: ['Bắc Kạn'], sources: [
    fb('Cổng TTĐT Thái Nguyên', 'ThaiNguyenPortal'),
    rss('Báo và PT-TH Thái Nguyên', 'https://baothainguyen.vn/rss.xml'),
  ] },
  { name: 'Tuyên Quang', region: 'BAC', merged: ['Hà Giang'], sources: [
    fb('Thông tin Tuyên Quang', 'ThongTinTuyenQuang'),
    fb('Công an Tuyên Quang', 'congantinhtuyenquang'),
    site('Báo Tuyên Quang', 'baotuyenquang.com.vn'),
    fb('Báo Tuyên Quang', 'baotuyenquangonline'),
  ] },
  { name: 'Lào Cai', region: 'BAC', merged: ['Yên Bái'], sources: [
    fb('UBND tỉnh Lào Cai', 'UBNDTLC'),
    fb('An ninh Lào Cai', 'tintucanninhlaocai'),
    rss('Báo Lào Cai', 'https://baolaocai.vn/rss/home.rss'),
    fb('Báo Lào Cai', 'baolaocaidientu'),
  ] },
  { name: 'Lai Châu', region: 'BAC', merged: [], sources: [
    fb('Công an Lai Châu', 'congantinhlaichau'),
    site('Báo Lai Châu', 'baolaichau.vn'),
  ] },
  { name: 'Điện Biên', region: 'BAC', merged: [], sources: [
    fb('An ninh mạng Điện Biên', 'ANMDIENBIEN'),
  ] },
  { name: 'Sơn La', region: 'BAC', merged: [], sources: [
    fb('Công an Sơn La', 'congantinhsonla'),
    rss('Báo Sơn La · Xã hội', 'https://baosonla.vn/rss/xa-hoi.rss'),
    rss('Báo Sơn La · Vấn đề hôm nay', 'https://baosonla.vn/rss/van-de-hom-nay.rss'),
    fb('Báo Sơn La', 'baosonla190192'),
  ] },
  { name: 'Lạng Sơn', region: 'BAC', merged: [], sources: [
    rss('Báo Lạng Sơn · Xã hội', 'https://baolangson.vn/rss/news/xa-hoi.rss'),
    rss('Báo Lạng Sơn · Tiêu điểm', 'https://baolangson.vn/rss/news/tieu-diem.rss'),
    fb('Báo Lạng Sơn', 'tintucthoisulangson'),
  ] },
  { name: 'Cao Bằng', region: 'BAC', merged: [], sources: [
    rss('Báo Cao Bằng · Thời sự', 'https://baocaobang.vn/rss/news/Thoi-su.rss'),
    rss('Báo Cao Bằng · Xã hội', 'https://baocaobang.vn/rss/news/Xa-hoi.rss'),
  ] },

  // ── Miền Trung ──
  { name: 'Thanh Hóa', region: 'TRUNG', merged: [], sources: [
    fb('Công an Thanh Hóa', 'ConganThanhHoaOfficial'),
    rss('Báo Thanh Hóa', 'https://baothanhhoa.vn/feed'),
    fb('Báo Thanh Hóa', 'baothanhhoa.vn'),
  ] },
  { name: 'Nghệ An', region: 'TRUNG', merged: [], sources: [
    fb('Cổng TTĐT Nghệ An', 'congttdtnghean'),
    fb('Công an Nghệ An', 'congannghean.so7truongthi'),
    rss('Báo Nghệ An', 'https://baonghean.vn/rss/trang-chu'),
    fb('Báo Nghệ An', 'baonghean'),
  ] },
  { name: 'Hà Tĩnh', region: 'TRUNG', merged: [], sources: [
    fb('Công an Hà Tĩnh', 'conganhatinh'),
    rss('Báo Hà Tĩnh', 'https://baohatinh.vn/rss/home.rss'),
    fb('Báo Hà Tĩnh', 'baohatinh'),
  ] },
  { name: 'Quảng Trị', region: 'TRUNG', merged: ['Quảng Bình'], sources: [
    fb('Cổng TTĐT Quảng Trị', 'portalquangtri'),
    fb('Công an Quảng Trị', 'congantinhquangtri'),
    site('Báo và PT-TH Quảng Trị', 'baoquangtri.vn'),
  ] },
  { name: 'Huế', aliases: ['Thừa Thiên Huế'], region: 'TRUNG', merged: [], sources: [
    fb('UBND TP Huế', 'ubndtphue'),
    site('Huế Ngày Nay', 'huengaynay.vn'),
    fb('Huế Ngày Nay', 'huengaynayonline'),
  ] },
  { name: 'Đà Nẵng', region: 'TRUNG', merged: ['Quảng Nam'], sources: [
    fb('Cổng TTĐT Đà Nẵng', 'congthongtindientutpdanang'),
    rss('Báo Đà Nẵng', 'https://baodanang.vn/rss/trang-chu'),
    fb('Đà Nẵng Online', 'baodanangonline'),
  ] },
  { name: 'Quảng Ngãi', region: 'TRUNG', merged: ['Kon Tum'], sources: [
    fb('Công an Quảng Ngãi', 'congantinhquangngai'),
    site('Báo Quảng Ngãi', 'baoquangngai.vn'),
    fb('Truyền hình Quảng Ngãi', 'truyenhinhquangngai'),
  ] },
  { name: 'Khánh Hòa', region: 'TRUNG', merged: ['Ninh Thuận'], sources: [
    fb('Cổng TTĐT Khánh Hòa', 'CongThongtindientutinhKhanhHoa'),
    fb('Công an Khánh Hòa', 'congantinhkhanhhoa'),
    site('Báo Khánh Hòa', 'baokhanhhoa.vn'),
  ] },

  // ── Tây Nguyên ──
  { name: 'Gia Lai', region: 'TAY_NGUYEN', merged: ['Bình Định'], sources: [
    rss('Báo Gia Lai', 'https://baogialai.com.vn/rss/home.rss'),
    fb('Báo Gia Lai', 'baogialai.net'),
  ] },
  { name: 'Đắk Lắk', aliases: ['Đắk Lắc'], region: 'TAY_NGUYEN', merged: ['Phú Yên'], sources: [
    site('Báo Đắk Lắk', 'baodaklak.vn'),
    fb('Báo Đắk Lắk', 'baodaklak.vn'),
  ] },
  { name: 'Lâm Đồng', region: 'TAY_NGUYEN', merged: ['Đắk Nông', 'Bình Thuận'], sources: [
    fb('Công an Lâm Đồng', '100070499172269'),
    rss('Báo Lâm Đồng', 'https://baolamdong.vn/rss/trang-chu'),
    fb('Báo Lâm Đồng', 'baolamdongonline'),
  ] },

  // ── Miền Nam ──
  { name: 'TP.HCM', keyword: 'TP.HCM', aliases: ['TP HCM', 'Thành phố Hồ Chí Minh', 'Sài Gòn'], region: 'NAM', merged: ['Bình Dương', 'Bà Rịa - Vũng Tàu'], sources: [
    fb('Thông tin TP.HCM', 'thongtinhochiminhcity'),
    fb('Công an TP.HCM', 'catphochiminhofficial'),
    rss('Sài Gòn Giải Phóng', 'https://www.sggp.org.vn/rss/home.rss'),
    fb('Báo Sài Gòn Giải Phóng', 'saigongiaiphongnews'),
  ] },
  { name: 'Đồng Nai', region: 'NAM', merged: ['Bình Phước'], sources: [
    rss('Báo Đồng Nai · Tin mới', 'https://baodongnai.com.vn/rss/news/tin-moi.rss'),
    fb('Báo Đồng Nai', 'baodongnai'),
  ] },
  { name: 'Tây Ninh', region: 'NAM', merged: ['Long An'], sources: [
    rss('Báo và PT-TH Tây Ninh · Trong tỉnh', 'https://baotayninh.vn/rss/news/trong-tinh.rss'),
    fb('Tây Ninh TV', 'tayninhtv.tn'),
  ] },
  { name: 'Cần Thơ', region: 'NAM', merged: ['Sóc Trăng', 'Hậu Giang'], sources: [
    site('Báo Cần Thơ', 'baocantho.com.vn'),
    fb('Cần Thơ Trẻ', 'thtpct'),
  ] },
  { name: 'Vĩnh Long', region: 'NAM', merged: ['Bến Tre', 'Trà Vinh'], sources: [
    fb('Cổng TTĐT Vĩnh Long', 'cttdtvinhlong'),
    site('Báo Vĩnh Long', 'baovinhlong.com.vn'),
  ] },
  { name: 'Đồng Tháp', region: 'NAM', merged: ['Tiền Giang'], sources: [
    fb('Cổng TTĐT Đồng Tháp', 'cttdongthap'),
    fb('Công an Đồng Tháp', 'congantinhdongthap'),
    site('Báo Đồng Tháp', 'baodongthap.vn'),
    fb('Báo Đồng Tháp', 'baodongthap'),
  ] },
  { name: 'Cà Mau', region: 'NAM', merged: ['Bạc Liêu'], oldSources: { 'Bạc Liêu': [fb('Báo Bạc Liêu', 'baobaclieuonline')] }, sources: [
    fb('Công an Cà Mau', 'camau.congantinh'),
    site('Báo Cà Mau', 'baocamau.vn'),
    fb('Báo và PT-TH Cà Mau', 'camaupress'),
  ] },
  { name: 'An Giang', region: 'NAM', merged: ['Kiên Giang'], sources: [
    fb('Cổng TTĐT An Giang', 'cttangiang'),
    fb('Công an An Giang', 'ConganAG'),
    site('Báo An Giang', 'baoangiang.com.vn'),
    fb('Báo An Giang', 'baoangiangdientu'),
  ] },
];

/** Ghi chú nguồn: "Tỉnh: <tỉnh mới>" hoặc "Tỉnh: <tỉnh mới> · cũ: <tỉnh cũ>" (để sau gán cho page tỉnh cũ). */
export function provinceDescription(p: Province, oldName?: string): string {
  return oldName ? `Tỉnh: ${p.name} · cũ: ${oldName}` : `Tỉnh: ${p.name}`;
}

/** Body POST /viral-sources cho 1 nguồn của tỉnh (description ghi tên tỉnh để lọc / nhận ra sau này). */
export function provinceSourceBody(p: Province, s: ProvinceSource, oldName?: string): Record<string, unknown> {
  const description = provinceDescription(p, oldName);
  if (s.kind === 'RSS') return { type: 'RSS', url: s.ref, name: s.name, description };
  if (s.kind === 'SITE') return { type: 'NEWS_SEARCH', keyword: `site:${s.ref}`, name: s.name, description };
  return { type: 'SOCIAL', platform: 'FACEBOOK', url: `https://www.facebook.com/${s.ref}`, name: `FB · ${s.name}`, description };
}

/**
 * Bộ từ khoá địa phương có chủ đích rõ ràng hơn một tên tỉnh đứng riêng.
 * Ba nhánh đủ rộng để không bỏ tin, nhưng tránh kéo quá nhiều bài chỉ vô tình nhắc địa danh.
 */
export function provinceKeywordQueries(p: Province): { name: string; query: string }[] {
  const place = p.keyword || p.name;
  const aliases = [place, ...(p.aliases || [])];
  const quotedPlaces = aliases.map((x) => `"${x}"`);
  const placeQuery = quotedPlaces.length === 1 ? quotedPlaces[0] : `(${quotedPlaces.join(' OR ')})`;
  return [
    { name: `Tin mới · ${p.name}`, query: `${placeQuery} (tin mới OR hôm nay OR mới nhất)` },
    { name: `Dân sinh · ${p.name}`, query: `${placeQuery} (giao thông OR an ninh OR đời sống OR y tế OR giáo dục)` },
    { name: `Phát triển · ${p.name}`, query: `${placeQuery} (quy hoạch OR dự án OR du lịch OR kinh tế)` },
  ];
}

/** Mọi nguồn cần tạo cho 1 tỉnh: 3 góc tin có chủ đích (+ tỉnh cũ), báo/đài, fanpage. */
export function provinceBodies(p: Province, withMerged: boolean): Record<string, unknown>[] {
  const bodies: Record<string, unknown>[] = [
    ...provinceKeywordQueries(p).map((it) => ({
      type: 'NEWS_SEARCH',
      keyword: it.query,
      name: it.name,
      description: provinceDescription(p),
    })),
    ...p.sources.map((s) => provinceSourceBody(p, s)),
  ];
  if (withMerged) {
    for (const old of p.merged) {
      bodies.push({
        type: 'NEWS_SEARCH',
        keyword: `"${old}" (tin mới OR hôm nay OR mới nhất)`,
        name: `Tin mới · ${old}`,
        description: provinceDescription(p, old),
      });
      for (const s of p.oldSources?.[old] || []) bodies.push(provinceSourceBody(p, s, old));
    }
  }
  return bodies;
}

/** Từ khoá hiển thị ở tuyến và dùng để săn nhanh. */
export function provinceKeywords(p: Province, withMerged: boolean): string[] {
  const place = p.keyword || p.name;
  return [
    `tin mới ${place}`,
    `giao thông an ninh ${place}`,
    `quy hoạch dự án ${place}`,
    ...(withMerged ? p.merged.map((old) => `${old} tin mới hôm nay`) : []),
  ];
}

/** 63 tỉnh cũ (trước 01/07/2025) → tỉnh mới đang chứa nó. Tỉnh không sáp nhập giữ nguyên tên. */
export const OLD_PROVINCES: { name: string; province: string }[] = PROVINCES.flatMap((p) => [
  { name: p.name, province: p.name },
  ...p.merged.map((m) => ({ name: m, province: p.name })),
]);
