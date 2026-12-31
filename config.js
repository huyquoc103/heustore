/* =========================================================
 * CẤU HÌNH SHOP – chỉ cần sửa file này
 * ========================================================= */
window.SHOP_CONFIG = {
  SHOP_NAME: "HeuStore",
  SLOGAN: "Kho giày đa dạng mẫu giá rẻ",
  ZALO_PHONE: "0383016467",                 // chỉ gồm số
  MESSENGER_URL: "https://www.facebook.com/huyquocstore", // link Facebook / Messenger chốt đơn
  EMAIL: "nguyenquochuy10327@gmail.com",

  // API_URL chấp nhận 2 loại link:
  //  1) Link Web App Google Apps Script (.../exec)  -> ĐỌC sản phẩm + NHẬN ĐƠN (POST)  ✅ khuyên dùng
  //  2) Link Google Sheets (.../edit?usp=sharing)   -> chỉ ĐỌC sản phẩm (sheet phải chia sẻ
  //     "Bất kỳ ai có đường liên kết"). Form đặt hàng sẽ KHÔNG gửi được cho tới khi đổi sang link /exec.
  API_URL: "https://script.google.com/macros/s/AKfycbydpr3bbypa_D8_Gqg0fTDe0c3M8iXKYVDWlVrF5osiaen3LX0d2-my6GeenjSzqk6oYw/exec",

  // Dự phòng: nếu API_URL lỗi, web đọc trực tiếp tab sản phẩm từ Google Sheets (sheet phải chia sẻ công khai)
  FALLBACK_SHEET_URL: "https://docs.google.com/spreadsheets/d/114uSESGCHjIweHa2ch2B7N09fTaG0iR6G6Sv-LiBrZk/edit?usp=sharing",
  PRODUCT_TAB: "San_Pham",

  // ---- Quy tắc ảnh cục bộ theo mã giày ----
  // Đặt ảnh vào images/ rồi bấm đúp cap-nhat-anh.bat để chuẩn hóa tên + xuất images/manifest.json
  IMAGE_DIR: "images",
  IMAGE_MANIFEST: "images/manifest.json",
  IMAGE_SUFFIXES: ["a", "b", "c", "d", "e"],
  IMAGE_EXT: ".jpg",

  // ---- Tuỳ chọn nâng cao ----
  PAGE_SIZE: 24,             // số sản phẩm hiển thị mỗi lần "Xem thêm"
  CACHE_MINUTES: 5,          // cache dữ liệu trên trình duyệt (0 = tắt)
  USE_DEMO_WHEN_NO_API: true // chưa điền API_URL thì hiển thị dữ liệu mẫu
};
