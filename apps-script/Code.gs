/**
 * Google Apps Script cho HeuStore
 * - doGet : trả danh sách sản phẩm  { ok: true, items: [...] }
 * - doPost: nhận đơn hàng / tin nhắn từ web, ghi vào sheet "DonHang"
 *
 * Cách dùng: mở Google Sheet -> Tiện ích mở rộng -> Apps Script -> dán file này
 * -> Triển khai (Deploy) -> Tùy chọn triển khai mới -> Ứng dụng web
 *    Thực thi với tư cách: Tôi | Người có quyền truy cập: Bất kỳ ai
 * -> Copy link .../exec dán vào API_URL trong config.js
 * (Mỗi lần sửa code: Deploy -> Quản lý triển khai -> Chỉnh sửa -> Phiên bản mới)
 */

const PRODUCT_SHEET = "San_Pham";  // tên tab sản phẩm (để trống = tab đầu tiên)
const ORDER_SHEET = "DonHang";     // sheet lưu đơn (tự tạo nếu chưa có)
const NOTIFY_EMAIL = "";           // điền email để nhận thông báo khi có đơn mới (tuỳ chọn)

function doGet() {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sh = PRODUCT_SHEET ? ss.getSheetByName(PRODUCT_SHEET) : ss.getSheets()[0];
    const [head, ...rows] = sh.getDataRange().getDisplayValues();
    const keys = head.map((h) => String(h).trim());
    const items = rows
      .filter((r) => String(r[0]).trim() !== "")
      .map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i]])));
    return json({ ok: true, items });
  } catch (err) {
    return json({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const d = JSON.parse((e && e.postData && e.postData.contents) || "{}");

    // Honeypot: bot điền ô "website" -> bỏ qua nhưng vẫn báo ok
    if (d.website) return json({ ok: true });

    const clip = (v, n) => String(v || "").trim().slice(0, n);
    const row = {
      tenKhach: clip(d.tenKhach, 80),
      sdtZalo: clip(d.sdtZalo, 15),
      email: clip(d.email, 120),
      tinNhan: clip(d.tinNhan, 1000),
      maGiay: clip(d.maGiay, 20),
      tenGiay: clip(d.tenGiay, 150),
      size: clip(d.size, 5)
    };
    if (!row.tenKhach) return json({ ok: false, error: "Thiếu tên khách" });
    if (!row.sdtZalo && !row.email) return json({ ok: false, error: "Thiếu SĐT/Zalo hoặc Email" });

    lock.waitLock(10000);
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sh = ss.getSheetByName(ORDER_SHEET);
    if (!sh) {
      sh = ss.insertSheet(ORDER_SHEET);
      sh.appendRow(["Thời gian", "Mã giày", "Tên giày", "Size", "Tên khách", "SĐT/Zalo", "Email", "Tin nhắn", "Trạng thái xử lý"]);
      sh.setFrozenRows(1);
    }
    // Thêm dấu ' để Sheets không xoá số 0 đầu SĐT
    sh.appendRow([new Date(), row.maGiay, row.tenGiay, row.size, row.tenKhach,
      row.sdtZalo ? "'" + row.sdtZalo : "", row.email, row.tinNhan, "Mới"]);

    if (NOTIFY_EMAIL) {
      MailApp.sendEmail(NOTIFY_EMAIL, `[HeuStore] Đơn mới: ${row.maGiay || "Tin nhắn"} - ${row.tenKhach}`,
        Object.entries(row).map(([k, v]) => `${k}: ${v}`).join("\n"));
    }
    return json({ ok: true });
  } catch (err) {
    return json({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
