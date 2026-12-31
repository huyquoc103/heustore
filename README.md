# 👟 Shoe Catalog – Web trưng bày giày (HTML/CSS/JS thuần)

Không cần build, đẩy thẳng lên GitHub Pages là chạy.

## Cấu trúc
```
index.html   – giao diện
style.css    – giao diện responsive
config.js    – ⚙️ THÔNG TIN SHOP (chỉ cần sửa file này)
app.js       – logic: tải API, lọc, tìm kiếm, modal, chốt đơn Zalo
```

## 1. Cấu hình
Mở `config.js`, thay các giá trị `[...]`: tên shop, slogan, số Zalo, email, `API_URL`.
Khi chưa điền `API_URL`, web tự hiển thị 100 sản phẩm mẫu để bạn xem thử.

## 2. Dữ liệu Google Sheet
Hàng tiêu đề: `Mã | Tên mẫu giày | Hãng / Loại | Giá (VNĐ) | S36 … S44 | Tổng tồn | Trạng thái | Link ảnh`

- **S36…S44**: số lượng tồn từng size (0 = hết size đó). Web tự nhận mọi cột dạng `/^S\d+$/`.
- **Trạng thái**: `Đang bán` (hiển thị) · `Hết hàng` (hiện nhãn hết hàng) · `Ẩn` / `Ngừng bán` (ẩn khỏi web).
- **Link ảnh**: 1 hoặc nhiều link (cách nhau bằng dấu phẩy/xuống dòng), hỗ trợ link Google Drive.

### API_URL
- **Link Google Sheets** (đang dùng): web chỉ ĐỌC được sản phẩm (sheet phải chia sẻ "Bất kỳ ai có đường liên kết"). Form đặt hàng chưa gửi được.
- **Link Apps Script `.../exec`** (khuyên dùng): đọc sản phẩm + nhận đơn. Dán file [apps-script/Code.gs](apps-script/Code.gs) vào Apps Script của sheet →
  Deploy → New deployment → Web app → Execute as **Me**, Who has access **Anyone** → copy link `/exec` vào `API_URL`.
  Đơn hàng sẽ được ghi vào sheet `DonHang` (tự tạo).

## 3. Đặt hàng
- **Popup "Đặt hàng / Nhắn tin"**: gửi POST `text/plain` JSON `{ maGiay, tenGiay, size, tenKhach, sdtZalo, email, tinNhan, website }` về Apps Script. Ô ẩn `website` để chống spam.
- Gửi xong: nút **Sao chép nội dung đơn** và **Nhắn Zalo chốt nhanh** (mở `zalo.me/<số>`).
- **Nhắn Zalo chốt nhanh** trong trang chi tiết: tự sao chép nội dung đơn rồi mở Zalo.

## 4. Đưa lên GitHub Pages
1. Tạo repo mới, upload 4 file trên.
2. Settings → Pages → Source: `Deploy from a branch`, chọn `main` / `root` → Save.
3. Sau ~1 phút web có tại `https://<user>.github.io/<repo>/`.

## Tính năng
- Tìm kiếm theo tên/mã (không dấu cũng được), lọc theo loại, size còn hàng, khoảng giá, sắp xếp.
- Hiển thị 24 sản phẩm/lần + nút "Xem thêm"; ảnh lazy-load; skeleton khi tải.
- Cache dữ liệu 10 phút trên trình duyệt (chỉnh `CACHE_MINUTES`).
- Link chia sẻ từng sản phẩm: `.../#G001` mở thẳng chi tiết.
- Nút Zalo nổi, responsive cho điện thoại.

