# 👟 Shoe Catalog – Web trưng bày giày (HTML/CSS/JS thuần)

Không cần build, đẩy thẳng lên GitHub Pages là chạy.

## Cấu trúc
```
index.html        – giao diện
style.css         – giao diện responsive
config.js         – ⚙️ THÔNG TIN SHOP (chỉ cần sửa file này)
app.js            – logic: tải API, manifest ảnh, lọc, tìm kiếm, gallery, chốt đơn
images/           – thư mục chứa ảnh sản phẩm + images/manifest.json
sync_images.py    – script tự động chuẩn hóa tên, nén JPEG <=1200px & xuất manifest.json
cap-nhat-anh.bat  – bấm đúp trên Windows để chạy sync_images.py
```

## 1. Cấu hình
Mở `config.js`, thay các giá trị `[...]`: tên shop, slogan, số Zalo, email, `API_URL`.
Khi chưa điền `API_URL`, web tự hiển thị 100 sản phẩm mẫu để bạn xem thử.

## 2. Dữ liệu Google Sheet
Hàng tiêu đề: `Mã | Tên mẫu giày | Hãng / Loại | Giá (VNĐ) | S36 … S44 | Tổng tồn | Trạng thái | Link ảnh`

- **S36…S44**: số lượng tồn từng size (0 = hết size đó). Web tự nhận mọi cột dạng `/^S\d+$/`.
- **Trạng thái**: `Đang bán` (hiển thị) · `Hết hàng` (hiện nhãn hết hàng) · `Ẩn` / `Ngừng bán` (ẩn khỏi web).
- **Ảnh sản phẩm (`images/`)**: Bỏ ảnh vào thư mục `images/` theo mã giày (ví dụ `G01a`, `G01b`…, `g011a.png`, `G07D.webp`, không cần lo hoa/thường hay số lượng 1–5+ ảnh), sau đó bấm đúp **`cap-nhat-anh.bat`**. Script tự chuẩn hóa về `<MÃ><a..z>.jpg` (`1200px`, ~82% JPEG), lưu bản gốc backup ra ngoài repo, và cập nhật `images/manifest.json` để web nhận tự động (không phát sinh lỗi 404). Cột `Link ảnh` trên Sheet có thể để trống (chỉ dùng nếu muốn trỏ tới link `https://` bên ngoài).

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

