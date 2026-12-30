# PhuSocial - tiện ích Chrome lấy bài đa nền tảng

Tick chọn, cào, tìm và tải bài trên **Facebook, Threads, TikTok, Douyin, Reddit, X, Instagram, YouTube**; gửi bài vào Hộp bài / hàng đợi PhuSocial; tự đồng bộ cookie Facebook và Threads.

Bản hiện tại: **2.3.0**.

---

## Cài đặt

1. Mở `chrome://extensions/`.
2. Bật **Chế độ dành cho nhà phát triển** (góc phải trên).
3. Bấm **Tải tiện ích đã giải nén**, chọn thư mục:
   ```
   /Users/huynhthanhphu/Documents/TOOLZUTTER/auto-post-saas/extension
   ```
4. Ghim biểu tượng chữ **P** lên thanh công cụ.

**Cập nhật mã nguồn:** sau mỗi lần sửa, vào `chrome://extensions/`, bấm nút mũi tên tròn trên thẻ PhuSocial (số phiên bản phải đổi), rồi tải lại các tab đang mở. Nếu không bấm, popup có thể hiện giao diện mới nhưng trang vẫn chạy bản cũ.

---

## Trên trang (Facebook, Threads, TikTok…)

- **Ô tick** cạnh mỗi bài (Facebook: mép trái khung bài; lưới video TikTok/YouTube/IG: góc trái trên). Shift+click chọn cả dải.
- **Nút tải** (mũi tên xuống, dưới ô tick): copy đủ nội dung bài (Facebook tự bấm "Xem thêm") và tải toàn bộ ảnh + video vào `Downloads/PhuSocial/<ngày>/<người đăng> - <mã bài>/` (`anh-01.jpg`, `video-1.mp4`, `noi-dung.txt`).
- **Nhãn** cạnh bài: "Đã lấy dd/mm" (bài đã gửi Hộp bài / hàng đợi / copy, nhận cả theo nội dung nên Facebook cũng hiện ngay), "+850/giờ" (tương tác mỗi giờ; TikTok/Douyin/YouTube tính lượt xem mỗi giờ; màu cam = đang lên).
- **Thanh công cụ** góc phải dưới: Chọn hết bài đã tải, Bỏ chọn, Copy link, Tải CSV, Gửi vào Hộp bài, Tải ảnh/video + copy nội dung. "Ẩn" để tắt; nút "Chọn bài" để bật lại.
- **Phím tắt** (khi đang bật ô tick): `X` tick bài ở giữa màn hình, `Shift+C` copy link đã chọn.
- Facebook giấu link bài tới khi rê chuột vào mốc giờ, nên lúc tick extension giả lập rê chuột (ô nhấp nháy = đang lấy link, viền đỏ = không lấy được, thường là bài quảng cáo). Bài chia sẻ lại / reel lồng trong bài được tính là 1 bài, lấy link bài chính.

## Popup (bấm biểu tượng P)

- **Lấy bài**
  - "Ô tick trên trang" bật/tắt ô tick. "Tick là bấm Thích luôn" (mặc định tắt): tick từng bài bằng tay thì bấm Thích bài đó (Facebook, Threads, X); không áp dụng cho Chọn hết, Shift+click, cào tự động; mỗi bài chỉ bấm 1 lần.
  - "Cào tự động": số bài cần lấy (mặc định 20, tối đa 300; bài bị lọc không tính, tự dừng khi trang hết bài), like tối thiểu, bình luận tối thiểu; "Bộ lọc thêm": bỏ bài đã lấy, chỉ bài có ảnh/video, đăng trong X giờ, tương tác/giờ tối thiểu, bỏ bài có chữ cấm. Đóng popup trang vẫn cào tiếp.
  - "Bài đã chọn": sắp xếp theo thứ tự chọn / đang lên / nhiều like / mới đăng; mỗi bài có "Viết lại bằng AI" (Viết lại, Rút gọn, Hook, Hashtag) rồi copy hoặc đưa vào hàng đợi.
  - Cuối popup: chọn **tuyến Hộp bài**, Copy link, Tải CSV, Gửi vào Hộp bài, Gửi vào hàng đợi đăng (tuỳ chọn Đăng ngay), Copy kèm nội dung.
- **Tìm bài**: gõ từ khoá, chọn nền tảng (Threads, FB bài viết, FB video, TikTok, Douyin, Reddit, X, Instagram, YouTube) hoặc "Tìm cùng lúc trên 6 nền tảng"; trang kết quả mở ra có sẵn ô tick. Lưu 12 lần tìm gần đây.
- **Nguồn**: lưu trang Threads / Page / nhóm / kênh TikTok… hay vào; "Cào tất cả nguồn đang bật" mở cửa sổ riêng cào lần lượt rồi tự đóng; kết quả copy hoặc gửi Hộp bài được.
- **Tài khoản**: đồng bộ cookie Facebook / Threads vào PhuSocial (có tự đồng bộ), "Hiện nút cũ trên bài Facebook" (nút "Đẩy sang Tool / Copy Link" cũ, mặc định ẩn), đổi địa chỉ Backend / Worker.

## Menu chuột phải

Chuột phải vào link bất kỳ (hoặc trang đang xem) → **Gửi link này vào Hộp bài PhuSocial** (theo tuyến đang chọn). Biểu tượng hiện OK / LỖI vài giây.

## Mở bài lần lượt bằng từng Page

Trong PhuSocial: **Tăng tương tác → Tương tác từng Page** → quét, chọn Page, dán link bài, **Tạo checklist** → **Mở Page tiếp theo**: extension chuyển danh tính Page và mở đúng bài; bạn tự bấm cảm xúc rồi chọn **Tôi đã tương tác**.

---

## Dùng với app PhuSocial Pro cài trên máy

1. Trong app: **Kết nối → Thêm khác → Đồng bộ 1-Chạm (Extension)** → tải file zip, giải nén vào một thư mục cố định, rồi "Tải tiện ích đã giải nén".
2. Bấm **Tạo mã ghép nối** trong app, nhập mã vào popup → **Tài khoản** → **App PhuSocial Pro**. Mã sống 5 phút, dùng 1 lần; ghép xong thì mở lại app vẫn dùng được.
3. Mỗi Chrome Profile ghép nối riêng. Ngắt kết nối ở popup hoặc trong app.

Khi đã ghép nối, extension gọi `127.0.0.1:47081` (app) và `127.0.0.1:47001` (tải video) với token riêng, chỉ mở được các API extension cần. Bài đã chọn đi vào **Hộp bài**; "Mở trong PhuSocial" và "Gửi vào hàng đợi đăng" bị ẩn vì chỉ chạy với bản web.

**Cập nhật:** tải zip mới, chép đè đúng thư mục cũ rồi bấm nút tải lại ở `chrome://extensions/`. Đổi thư mục thì phải ghép nối lại.

## Kết nối bản web

- Backend: `http://localhost:8081` (Hộp bài `/api/viral-sources/telegram-import`, tuyến `/api/content-lanes`, hàng đợi `/api/queue/add-from-urls`, AI `/api/threads/ai-rewrite`).
- Worker: `http://localhost:3001` (lấy video gốc `/api/extract-video`, tải `/api/download-video`; hỗ trợ video Facebook, Threads, Instagram, TikTok không logo, Douyin; X / YouTube / Reddit chỉ tải ảnh).
- Đổi địa chỉ trong popup → Tài khoản → Kết nối bản web (nâng cao).

## Giới hạn đã biết

- Facebook không có nhãn "+…/giờ" (không đọc được giờ đăng chính xác); số cảm xúc đôi khi không đọc được, khi đó bài không bị loại vì mức lọc.
- Tải nhiều bài một lần mà lâu thì Chrome có thể không cho copy nội dung; nội dung vẫn có trong `noi-dung.txt` của từng bài.
- Chrome bật "Hỏi vị trí lưu từng tệp" sẽ hiện hộp Save cho từng file và chỉ lưu khi bấm Save (tải trông như rất lâu): tắt bằng nút "Mở cài đặt tải xuống của Chrome" trong popup → Tài khoản.
- Video lấy qua Worker mất khoảng 5–10 giây mỗi bài; ảnh tải trước, không chờ video; tải nhiều bài thì chạy 2 bài cùng lúc.
- Danh sách "Đã lấy" lưu trong Chrome máy này (tối đa 6000 link gần nhất).
