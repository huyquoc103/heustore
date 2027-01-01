/* =========================================================
 * SHOE CATALOG – app.js (JavaScript thuần, không cần build)
 * Cấu hình shop nằm trong config.js
 * ========================================================= */
(function () {
  "use strict";

  const CFG = window.SHOP_CONFIG || {};
  const PAGE_SIZE = CFG.PAGE_SIZE || 24;
  const CACHE_KEY = "shoe_catalog_cache_v6";
  const IMAGE_DIR = String(CFG.IMAGE_DIR || "images").replace(/\/+$/, "");
  const IMAGE_MANIFEST = String(CFG.IMAGE_MANIFEST || `${IMAGE_DIR}/manifest.json`);
  const IMAGE_SUFFIXES = Array.isArray(CFG.IMAGE_SUFFIXES) && CFG.IMAGE_SUFFIXES.length
    ? CFG.IMAGE_SUFFIXES
    : ["a", "b", "c", "d", "e"];
  const IMAGE_EXT = String(CFG.IMAGE_EXT || ".jpg");

  // ---------- Trạng thái ----------
  const state = {
    all: [],
    filtered: [],
    shown: 0,
    category: "",
    size: "",
    price: "",
    sort: "price-asc",
    query: "",
    inStockOnly: false,
    featuredOnly: false,
    saleOnly: false,
    current: null,       // sản phẩm đang xem
    selectedSize: "",
    gallery: [],         // danh sách đường dẫn ảnh sạch (không gắn ?v=) để tải file đúng tên
    galleryIdx: 0,       // chỉ số ảnh đang xem trong gallery
    galleryToken: 0,     // chống ghi đè khi đổi modal nhanh
    galleryCache: new Map(), // nhớ kết quả dò ảnh theo mã trong phiên
    manifestMap: new Map(),  // khóa mã chuẩn hóa -> mảng ảnh từ images/manifest.json
    manifestLoaded: false,
    manifestVer: "",     // dấu vân tay phiên bản manifest để tránh cache ảnh cũ khi render
    orderProduct: null,  // sản phẩm trong popup đặt hàng (null = nhắn tin chung)
    lastOrderText: "",
    sending: false
  };

  // ---------- Tiện ích ----------
  const $ = (s) => document.querySelector(s);
  const norm = (s) => String(s ?? "").normalize("NFC").trim();
  const fold = (s) =>
    norm(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const isPlaceholder = (v) => !v || /^\[.*\]$/.test(String(v).trim());
  const formatPrice = (n) => (n > 0 ? n.toLocaleString("vi-VN") + "₫" : "Liên hệ");
  const zaloLink = () => "https://zalo.me/" + String(CFG.ZALO_PHONE || "").replace(/\D/g, "");
  const productLink = (code) => location.origin + location.pathname + "#" + encodeURIComponent(code);

  // Loại API: "script" (Apps Script /exec) | "sheet" (link Google Sheets) | ""
  const SHEET_ID = (String(CFG.API_URL || "").match(/docs\.google\.com\/spreadsheets\/d\/([\w-]+)/) || [])[1];
  const API_KIND = isPlaceholder(CFG.API_URL) ? "" : SHEET_ID ? "sheet" : "script";

  function toast(msg, ms = 3000) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove("show"), ms);
  }

  function debounce(fn, ms) {
    let t;
    return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  }

  // Chuyển link Google Drive thành link ảnh hiển thị được, chuẩn hoá đường dẫn tương đối
  function fixImageUrl(url) {
    url = norm(url).replace(/\\/g, "/");
    if (!url) return "";
    const m = url.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=)([\w-]+)/);
    if (m) return "https://drive.google.com/thumbnail?id=" + m[1] + "&sz=w800";
    return url;
  }

  function isExternalImageUrl(url) {
    return /^https?:\/\//i.test(url);
  }

  // Khóa so khớp mã không phân biệt hoa/thường & bỏ số 0 dư:
  // "G01" == "g01" == "G1" == "G001" -> "G1"
  // "G11" == "g11" == "G011" -> "G11" (không bao giờ nhầm G1 với G10!)
  function canonicalCodeKey(code) {
    const cleaned = norm(code).replace(/[\s_-]+/g, "").toUpperCase();
    const m = cleaned.match(/^([A-Z]+)(\d+)$/);
    if (!m) return cleaned;
    return m[1] + String(parseInt(m[2], 10));
  }

  // Tên mã chuẩn tối thiểu 2 chữ số để tạo đường dẫn file dự phòng: "g1" -> "G01", "g011" -> "G11", "G100" -> "G100"
  function standardFileCode(code) {
    const cleaned = norm(code).replace(/[\s_-]+/g, "").toUpperCase();
    const m = cleaned.match(/^([A-Z]+)(\d+)$/);
    if (!m) return cleaned;
    const num = parseInt(m[2], 10);
    return m[1] + (num < 100 ? String(num).padStart(2, "0") : String(num));
  }

  // Thêm tham số ?v=<hash> khi hiển thị ảnh cục bộ để tránh cache cũ, nhưng giữ nguyên link gốc sạch khi tải file
  function renderImgUrl(url) {
    if (!url || /^data:/i.test(url) || isExternalImageUrl(url) || !state.manifestVer) return url;
    return url + (url.includes("?") ? "&" : "?") + "v=" + state.manifestVer;
  }

  function hashText(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  async function loadImageManifest() {
    try {
      const sep = IMAGE_MANIFEST.includes("?") ? "&" : "?";
      const res = await fetch(`${IMAGE_MANIFEST}${sep}v=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const text = await res.text();
      const data = JSON.parse(text);
      if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Manifest không hợp lệ");

      const map = new Map();
      Object.keys(data).forEach((rawCode) => {
        const arr = Array.isArray(data[rawCode])
          ? data[rawCode].map((u) => norm(u).replace(/\\/g, "/")).filter(Boolean)
          : [];
        if (!arr.length) return;
        const key = canonicalCodeKey(rawCode);
        if (!map.has(key)) map.set(key, arr);
        else {
          const merged = map.get(key).slice();
          arr.forEach((u) => { if (!merged.includes(u)) merged.push(u); });
          map.set(key, merged);
        }
      });
      state.manifestMap = map;
      state.manifestVer = hashText(text);
      state.manifestLoaded = true;
    } catch (err) {
      console.warn("[Catalog] Không tải được manifest.json, dùng chế độ tự dò ảnh dự phòng:", err);
      state.manifestMap = new Map();
      state.manifestLoaded = false;
    }
  }

  function getManifestImages(code) {
    return state.manifestMap.get(canonicalCodeKey(code)) || [];
  }

  function buildLocalCandidates(code) {
    const safe = encodeURIComponent(standardFileCode(code));
    return IMAGE_SUFFIXES.map((s) => `${IMAGE_DIR}/${safe}${s}${IMAGE_EXT}`);
  }

  function buildLegacyFallback(code) {
    return `${IMAGE_DIR}/${encodeURIComponent(standardFileCode(code))}${IMAGE_EXT}`;
  }

  function probeImage(url) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(true);
      img.onerror = () => resolve(false);
      img.src = renderImgUrl(url);
    });
  }

  async function resolveGalleryImages(p) {
    if (p.externalImages.length) return p.externalImages.slice();
    if (p.manifestImages.length) return p.manifestImages.slice();
    if (state.galleryCache.has(p.codeKey)) return state.galleryCache.get(p.codeKey);

    const results = await Promise.all(
      p.localCandidates.map((url) => probeImage(url).then((ok) => (ok ? url : null)))
    );
    let found = results.filter(Boolean);
    if (!found.length && p.coverFallback && (await probeImage(p.coverFallback))) {
      found = [p.coverFallback];
    }
    state.galleryCache.set(p.codeKey, found);
    return found;
  }

  function fileNameFromUrl(url, fallback) {
    try {
      const clean = String(url).split(/[?#]/)[0];
      const base = decodeURIComponent(clean.slice(clean.lastIndexOf("/") + 1));
      if (base && /\.(?:jpe?g|png|webp|gif|avif)$/i.test(base)) return base;
    } catch {}
    return fallback;
  }

  // Ảnh dự phòng (SVG) khi sản phẩm chưa có file ảnh hoặc tải lỗi
  function placeholderImg(code) {
    const label = esc(code || "");
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='400' height='400' viewBox='0 0 400 400'>` +
      `<rect width='400' height='400' fill='#f5efe9'/>` +
      `<rect x='24' y='24' width='352' height='352' rx='18' fill='none' stroke='#dfd3c7' stroke-width='2' stroke-dasharray='8 6'/>` +
      `<g fill='none' stroke='#b29c8a' stroke-width='4' stroke-linecap='round' stroke-linejoin='round' transform='translate(148 118)'>` +
      `<rect x='0' y='8' width='104' height='78' rx='12'/>` +
      `<circle cx='34' cy='34' r='9'/>` +
      `<path d='M8 74l26-24 22 18 18-16 22 22'/>` +
      `</g>` +
      `<text x='200' y='246' font-family='Lexend, sans-serif' font-size='22' font-weight='600' fill='#7c6a5e' text-anchor='middle'>Chưa có ảnh</text>` +
      (label ? `<text x='200' y='278' font-family='Lexend, sans-serif' font-size='16' fill='#a18f82' text-anchor='middle'>${label}</text>` : "") +
      `</svg>`;
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg).replace(/'/g, "%27");
  }

  // ---------- Chuẩn hoá dữ liệu ----------
  // Lấy giá trị theo tên cột (bỏ qua hoa/thường, dấu, khoảng trắng thừa)
  const keyFold = (k) => fold(k).replace(/\s+/g, "");
  function pick(raw, names) {
    const keys = Object.keys(raw);
    for (const n of names) {
      const k = keys.find((key) => keyFold(key) === keyFold(n));
      if (k !== undefined && norm(raw[k]) !== "") return raw[k];
    }
    return "";
  }

  function parseNumber(v) {
    if (typeof v === "number") return isNaN(v) ? 0 : Math.round(v);
    const noCents = String(v ?? "").trim().replace(/[.,]\d{1,2}(?!\d)/, "");
    const digits = noCents.replace(/[^\d-]/g, "");
    const n = parseInt(digits, 10);
    return isNaN(n) ? 0 : n;
  }

  // Đọc cột "Nổi bật" (hỗ trợ cả boolean Checkbox lẫn text: true, x, có, co, ghim, yes, 1)
  function parseFeaturedFlag(v) {
    if (v === true || v === 1) return true;
    if (v === false || v === 0 || v === null || v === undefined) return false;
    const s = fold(v);
    return /^(true|x|co|ghim|yes|1)$/.test(s);
  }

  // Đọc cột "Sale" (hỗ trợ boolean Checkbox, số 1 / 0.2, text: true, x, có, co, sale, yes, 1, "-20%", "20%")
  function parseSaleColumn(v) {
    if (v === true || v === 1) return { flag: true, customPct: "" };
    if (v === false || v === 0 || v === null || v === undefined) return { flag: false, customPct: "" };
    if (typeof v === "number") {
      if (isNaN(v) || v === 0) return { flag: false, customPct: "" };
      // Ô định dạng % trên Google Sheets (VD: 20% -> 0.2, -20% -> -0.2)
      if (Math.abs(v) > 0 && Math.abs(v) < 1) {
        const pct = Math.round(Math.abs(v) * 100);
        return { flag: pct >= 1, customPct: pct >= 1 ? `-${pct}%` : "" };
      }
      if (Math.abs(v) > 1 && Math.abs(v) < 100) {
        return { flag: true, customPct: `-${Math.round(Math.abs(v))}%` };
      }
      return { flag: v > 0, customPct: "" };
    }
    const rawStr = norm(v);
    const s = fold(rawStr);
    if (!s || /^(false|0|khong|no|-)$/.test(s)) return { flag: false, customPct: "" };
    const pm = rawStr.match(/-?\s*(\d{1,2}(?:[.,]\d+)?)\s*%/);
    if (pm) {
      const pct = Math.round(parseFloat(pm[1].replace(",", ".")));
      return { flag: true, customPct: pct >= 1 ? `-${pct}%` : "" };
    }
    if (/^(true|x|co|sale|yes|1)$/.test(s)) return { flag: true, customPct: "" };
    return { flag: false, customPct: "" };
  }

  function priceHTML(p) {
    if (p.hasOrigPrice) {
      return `<span class="price-sale">${formatPrice(p.price)}</span><s class="price-orig">${formatPrice(p.origPrice)}</s>`;
    }
    if (p.isSale && p.price > 0) {
      return `<span class="price-sale">${formatPrice(p.price)}</span>`;
    }
    return formatPrice(p.price);
  }

  function normalizeItem(raw) {
    // Cột size: S36 ... S44 (giá trị = số lượng tồn)
    const sizes = [];
    Object.keys(raw).forEach((key) => {
      const k = norm(key);
      if (/^S\d+$/.test(k)) {
        const stock = parseNumber(raw[key]);
        sizes.push({ size: k.slice(1), stock, available: stock > 0 });
      }
    });
    sizes.sort((a, b) => a.size - b.size);

    // Chỉ dùng cột "Link ảnh" nếu là link https:// / http:// từ bên ngoài; bỏ qua đường dẫn cục bộ cũ
    const externalImages = String(pick(raw, ["Link ảnh"]) || "")
      .split(/[\n,;|]+/)
      .map(fixImageUrl)
      .filter(isExternalImageUrl);

    const code = norm(pick(raw, ["Mã"]));
    const codeKey = canonicalCodeKey(code);
    const manifestImages = externalImages.length ? [] : getManifestImages(code);
    const localCandidates = buildLocalCandidates(code);
    const coverFallback = buildLegacyFallback(code);
    // Nếu mã đã có trong manifest.json: dùng thẳng ảnh đầu tiên (không cần dò mù);
    // Nếu chưa có trong manifest.json: giữ fallback dò <Mã>a.jpg -> <Mã>.jpg -> "Chưa có ảnh"
    const coverUrl = externalImages[0] || manifestImages[0] || localCandidates[0] || coverFallback;
    const useLegacyFallback = !externalImages.length && !manifestImages.length;

    const price = Math.max(0, parseNumber(pick(raw, ["Giá (VNĐ)"])));
    const origPrice = Math.max(0, parseNumber(pick(raw, ["Giá gốc"])));
    const featured = parseFeaturedFlag(pick(raw, ["Nổi bật"]));
    const saleCol = parseSaleColumn(pick(raw, ["Sale"]));

    // Quy tắc Sale:
    // A: Có Giá gốc > 0 và Giá gốc > Giá (VNĐ) -> tính % giảm (chỉ hiện % nếu >= 1%)
    // B: Không có Giá gốc hợp lệ nhưng cột Sale được đánh dấu -> vẫn là sản phẩm Sale
    const hasOrigPrice = origPrice > 0 && price > 0 && origPrice > price;
    const discountPct = hasOrigPrice ? Math.round(((origPrice - price) / origPrice) * 100) : 0;
    const isSale = hasOrigPrice || saleCol.flag;
    const salePctText = discountPct >= 1 ? `-${discountPct}%` : (saleCol.customPct || "");

    const sizeTotal = sizes.reduce((t, s) => t + Math.max(0, s.stock), 0);
    const totalRaw = pick(raw, ["Tổng tồn"]);
    const total = totalRaw === "" ? sizeTotal : parseNumber(totalRaw);

    const statusText = norm(pick(raw, ["Trạng thái"]));
    const st = fold(statusText);
    const hidden = /^(an|hide|hidden|ngung ban|ngung kinh doanh)$/.test(st);
    const soldOutByStatus = /het hang|tam het|sold ?out/.test(st);

    return {
      code,
      codeKey,
      name: norm(pick(raw, ["Tên mẫu giày"])) || "Mẫu giày " + code,
      category: norm(pick(raw, ["Hãng / Loại"])) || "Khác",
      price,
      origPrice,
      hasOrigPrice,
      featured,
      isSale,
      discountPct,
      salePctText,
      externalImages,
      manifestImages,
      localCandidates,
      coverUrl,
      coverFallback: useLegacyFallback ? coverFallback : "",
      sizes,
      total,
      statusText,
      hidden,
      inStock: !soldOutByStatus && (sizes.length ? sizes.some((s) => s.available) : total > 0)
    };
  }

  // CSV parser (dùng khi API_URL là link Google Sheets)
  function parseCSV(text) {
    const rows = [];
    let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') q = false;
        else cell += c;
      } else if (c === '"') q = true;
      else if (c === ",") { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(cell); rows.push(row); row = []; cell = "";
      } else cell += c;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    const [head = [], ...body] = rows.filter((r) => r.some((x) => x.trim() !== ""));
    return body.map((r) => Object.fromEntries(head.map((h, i) => [norm(h), r[i] ?? ""])));
  }

  // ---------- Tải dữ liệu ----------
  async function fetchSheetCSV(sheetUrl) {
    const id = (String(sheetUrl).match(/spreadsheets\/d\/([\w-]+)/) || [])[1];
    if (!id) throw new Error("Link Google Sheets không hợp lệ");
    const gid = (String(sheetUrl).match(/[#&?]gid=(\d+)/) || [])[1];
    const tab = CFG.PRODUCT_TAB ? "&sheet=" + encodeURIComponent(CFG.PRODUCT_TAB) : gid ? "&gid=" + gid : "";
    const res = await fetch(`https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:csv${tab}&_=${Date.now()}`);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const text = await res.text();
    if (/^\s*</.test(text)) throw new Error("Sheet chưa được chia sẻ công khai");
    return parseCSV(text);
  }

  async function fetchItems() {
    if (API_KIND === "sheet") return fetchSheetCSV(CFG.API_URL);
    try {
      // GET tới Apps Script (.../exec) -> { ok: true, items: [...] }
      const res = await fetch(CFG.API_URL, { method: "GET", redirect: "follow" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const json = await res.json();
      if (!json || json.ok === false || !Array.isArray(json.items)) throw new Error("Dữ liệu không hợp lệ");
      return json.items;
    } catch (err) {
      if (!CFG.FALLBACK_SHEET_URL) throw err;
      console.warn("[Catalog] API_URL lỗi, dùng Google Sheets dự phòng:", err);
      return fetchSheetCSV(CFG.FALLBACK_SHEET_URL);
    }
  }

  async function loadProducts() {
    showSkeleton();
    $("#errorState").classList.add("hidden");

    // Luôn đọc images/manifest.json mới nhất trước (cache: "no-store")
    await loadImageManifest();

    if (!API_KIND) {
      if (CFG.USE_DEMO_WHEN_NO_API !== false) {
        toast("Đang hiển thị dữ liệu mẫu – hãy điền API_URL trong config.js", 5000);
        return setData(demoData());
      }
      return showError();
    }

    const cached = readCache();
    if (cached) setData(cached.items);
    if (cached && cached.fresh) return;

    try {
      const items = await fetchItems();
      writeCache(items);
      setData(items);
    } catch (err) {
      console.error("[Catalog] Lỗi tải dữ liệu:", err);
      if (!cached) showError();
      else toast("Không cập nhật được dữ liệu mới, đang dùng bản lưu tạm.");
    }
  }

  function readCache() {
    try {
      const c = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
      if (!c || c.url !== CFG.API_URL || !Array.isArray(c.items)) return null;
      const fresh = (CFG.CACHE_MINUTES || 0) > 0 && Date.now() - c.time < CFG.CACHE_MINUTES * 60000;
      return { items: c.items, fresh };
    } catch { return null; }
  }
  function writeCache(items) {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ url: CFG.API_URL, time: Date.now(), items })); } catch {}
  }

  function setData(rawItems) {
    state.all = rawItems.map(normalizeItem).filter((p) => p.code && !p.hidden);
    buildFilters();
    applyFilters();
    openFromHash();
  }

  // ---------- Bộ lọc ----------
  function buildFilters() {
    const counts = new Map();
    state.all.forEach((p) => counts.set(p.category, (counts.get(p.category) || 0) + 1));
    const cats = [...counts.keys()].sort((a, b) => {
      const diff = counts.get(b) - counts.get(a);
      return diff !== 0 ? diff : a.localeCompare(b, "vi", { numeric: true });
    });
    const chips = $("#categoryChips");
    chips.innerHTML = [`<button class="chip" data-cat="">Tất cả (${state.all.length})</button>`]
      .concat(cats.map((c) => `<button class="chip" data-cat="${esc(c)}">${esc(c)} (${counts.get(c)})</button>`))
      .join("");
    if (state.category && !cats.includes(state.category)) state.category = "";
    chips.querySelectorAll(".chip").forEach((b) => b.classList.toggle("active", b.dataset.cat === state.category));

    const sizes = [...new Set(state.all.flatMap((p) => p.sizes.map((s) => s.size)))].sort((a, b) => a - b);
    $("#sizeFilter").innerHTML = `<option value="">Tất cả size</option>` +
      sizes.map((s) => `<option value="${esc(s)}">Size ${esc(s)}</option>`).join("");
    $("#sizeFilter").value = sizes.includes(state.size) ? state.size : "";
  }

  function applyFilters() {
    const q = fold(state.query);
    const [min, max] = state.price ? state.price.split("-").map(Number) : [0, Infinity];

    let list = state.all.filter((p) => {
      if (state.category && p.category !== state.category) return false;
      if (q && !fold(p.name + " " + p.code + " " + p.category).includes(q)) return false;
      if (state.price && (p.price < min || p.price >= max)) return false;
      if (state.size && !p.sizes.some((s) => s.size === state.size && s.available)) return false;
      if (state.inStockOnly && !p.inStock) return false;
      if (state.featuredOnly && !p.featured) return false;
      if (state.saleOnly && !p.isSale) return false;
      return true;
    });

    const sorters = {
      "price-asc": (a, b) => a.price - b.price,
      "price-desc": (a, b) => b.price - a.price,
      "name-asc": (a, b) => a.name.localeCompare(b.name, "vi")
    };
    const baseSort = sorters[state.sort] || sorters["price-asc"];
    // Luôn ưu tiên sản phẩm Nổi bật lên đầu, bên trong mỗi nhóm sắp xếp theo tuỳ chọn hiện tại
    list = list.slice().sort((a, b) => {
      if (a.featured !== b.featured) return a.featured ? -1 : 1;
      return baseSort(a, b);
    });

    state.filtered = list;
    state.shown = 0;
    $("#productGrid").innerHTML = "";
    renderMore();
  }

  // ---------- Render ----------
  function cardHTML(p) {
    const img = p.coverUrl ? renderImgUrl(p.coverUrl) : placeholderImg(p.code);
    const fbAttr = p.coverFallback ? ` data-fb="${esc(renderImgUrl(p.coverFallback))}"` : "";
    const sizes = p.sizes.map((s) => `<span class="${s.available ? "ok" : ""}">${esc(s.size)}</span>`).join("");
    const saleBadge = p.isSale
      ? (p.salePctText
          ? `<span class="card-badge-sale has-pct"><span class="sale-word">SALE </span>${esc(p.salePctText)}</span>`
          : `<span class="card-badge-sale">SALE</span>`)
      : "";
    const featuredBadge = p.featured
      ? `<span class="card-badge-featured">★ Nổi bật</span>`
      : "";
    return `
      <article class="card${p.featured ? " is-featured" : ""}" data-code="${esc(p.code)}" tabindex="0">
        <div class="card-img${p.isSale ? " has-sale" : ""}">
          <img src="${esc(img)}"${fbAttr} data-code="${esc(p.code)}" alt="${esc(p.name)}" loading="lazy" decoding="async" onerror="window.__imgFallback(this)">
          <span class="tag">${esc(p.category)}</span>
          ${saleBadge}
          ${featuredBadge}
          ${p.inStock ? "" : `<div class="soldout">HẾT HÀNG</div>`}
        </div>
        <div class="card-body">
          <span class="card-code">${esc(p.code)}</span>
          <h3 class="card-title">${esc(p.name)}</h3>
          <div class="card-sizes">${sizes}</div>
          <div class="card-price">${priceHTML(p)}</div>
        </div>
      </article>`;
  }

  // Fallback ảnh bìa trên lưới: <Mã>a.jpg -> <Mã>.jpg -> "Chưa có ảnh"
  window.__imgFallback = function (el) {
    const fb = el.dataset.fb;
    if (fb) {
      delete el.dataset.fb;
      el.src = fb;
      return;
    }
    el.onerror = null;
    el.src = placeholderImg(el.dataset.code || "");
  };

  function renderMore() {
    const next = state.filtered.slice(state.shown, state.shown + PAGE_SIZE);
    $("#productGrid").insertAdjacentHTML("beforeend", next.map(cardHTML).join(""));
    state.shown += next.length;

    const total = state.filtered.length;
    $("#resultInfo").textContent = total ? `Hiển thị ${state.shown}/${total} sản phẩm` : "";
    $("#emptyState").classList.toggle("hidden", total > 0 || state.all.length === 0);
    $("#loadMoreBtn").classList.toggle("hidden", state.shown >= total);
    $("#loadMoreBtn").textContent = `Xem thêm (${total - state.shown})`;
  }

  function showSkeleton() {
    $("#productGrid").innerHTML = Array.from({ length: 8 }, () => `
      <div class="card skeleton"><div class="card-img"></div>
      <div class="card-body"><div class="sk-line" style="width:40%"></div><div class="sk-line"></div><div class="sk-line" style="width:60%"></div></div></div>`).join("");
  }
  function showError() {
    $("#productGrid").innerHTML = "";
    $("#resultInfo").textContent = "";
    $("#errorState").classList.remove("hidden");
  }

  // ---------- Gallery & Tải ảnh ----------
  function setGalleryIndex(idx) {
    const imgs = state.gallery;
    const p = state.current;
    const main = $("#mImage");
    if (!p) return;

    if (!imgs.length) {
      state.galleryIdx = 0;
      main.onerror = null;
      main.src = placeholderImg(p.code);
      main.alt = p.name;
      $("#mPrev").classList.add("hidden");
      $("#mNext").classList.add("hidden");
      $("#mCounter").classList.add("hidden");
      $("#mThumbs").innerHTML = "";
      $("#mDlBox").classList.add("hidden");
      return;
    }

    const n = imgs.length;
    state.galleryIdx = ((idx % n) + n) % n;
    main.onerror = () => { main.onerror = null; main.src = placeholderImg(p.code); };
    main.src = renderImgUrl(imgs[state.galleryIdx]);
    main.alt = `${p.name} – ảnh ${state.galleryIdx + 1}/${n}`;

    const multi = n > 1;
    $("#mPrev").classList.toggle("hidden", !multi);
    $("#mNext").classList.toggle("hidden", !multi);
    const counter = $("#mCounter");
    counter.textContent = `${state.galleryIdx + 1}/${n}`;
    counter.classList.toggle("hidden", n < 1);

    $("#mThumbs").querySelectorAll("img").forEach((el, i) => {
      const active = i === state.galleryIdx;
      el.classList.toggle("active", active);
      if (active) el.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
    });
    $("#mDlBox").classList.remove("hidden");
    $("#dlAllBtn").classList.toggle("hidden", !multi);
  }

  function renderGalleryThumbs(imgs, p) {
    const wrap = $("#mThumbs");
    if (imgs.length <= 1) {
      wrap.innerHTML = "";
      return;
    }
    wrap.innerHTML = imgs
      .map((u, i) => `<img src="${esc(renderImgUrl(u))}" data-idx="${i}" class="${i === 0 ? "active" : ""}" alt="${esc(p.name)} ${i + 1}" loading="lazy">`)
      .join("");
  }

  function triggerDownload(blobOrUrl, filename) {
    const a = document.createElement("a");
    let objUrl = "";
    if (blobOrUrl instanceof Blob) {
      objUrl = URL.createObjectURL(blobOrUrl);
      a.href = objUrl;
    } else {
      a.href = blobOrUrl;
    }
    a.download = filename;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (objUrl) setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
  }

  async function downloadSingleImage(url, fallbackName) {
    const name = fileNameFromUrl(url, fallbackName);
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error("HTTP " + res.status);
      triggerDownload(await res.blob(), name);
      return true;
    } catch {
      triggerDownload(url, name);
      return false;
    }
  }

  async function downloadCurrentImage() {
    const p = state.current;
    const url = state.gallery[state.galleryIdx];
    if (!p || !url) return;
    const name = fileNameFromUrl(url, `${p.code}${IMAGE_SUFFIXES[state.galleryIdx] || ""}${IMAGE_EXT}`);
    await downloadSingleImage(url, name);
    toast(`⬇️ Đang tải ${name}`);
  }

  async function downloadSeparateImages() {
    const p = state.current;
    const imgs = state.gallery.slice();
    if (!p || !imgs.length) return;
    toast(`Đang tải rời ${imgs.length} ảnh của ${p.code}...`, 3500);
    for (let i = 0; i < imgs.length; i++) {
      const fallback = `${p.code}${IMAGE_SUFFIXES[i] || i + 1}${IMAGE_EXT}`;
      await downloadSingleImage(imgs[i], fallback);
      if (i < imgs.length - 1) await new Promise((r) => setTimeout(r, 380));
    }
  }

  // ---------- Modal chi tiết ----------
  function findProductByCode(code) {
    const raw = norm(code);
    if (!raw) return null;
    const key = canonicalCodeKey(raw);
    return state.all.find((x) => x.code === raw || x.codeKey === key) || null;
  }

  function openModal(code, pushHash = true) {
    const p = findProductByCode(code);
    if (!p) return;
    state.current = p;
    state.selectedSize = "";
    const token = ++state.galleryToken;

    // Nếu đã có link ngoài hoặc có trong manifest.json / cache phiên: hiển thị chính xác ngay lập tức, KHÔNG dò 5 ảnh gây 404!
    const known = p.externalImages.length
      ? p.externalImages
      : p.manifestImages.length
        ? p.manifestImages
        : state.galleryCache.get(p.codeKey);

    state.gallery = known ? known.slice() : (p.coverUrl ? [p.coverUrl] : []);
    state.galleryIdx = 0;
    renderGalleryThumbs(state.gallery, p);
    setGalleryIndex(0);
    if (!known) $("#mDlBox").classList.add("hidden");

    $("#mCategory").textContent = p.category;
    $("#mFeaturedBadge").classList.toggle("hidden", !p.featured);
    const mSale = $("#mSaleBadge");
    if (p.isSale) {
      mSale.textContent = p.salePctText ? `SALE ${p.salePctText}` : "SALE";
      mSale.classList.remove("hidden");
    } else {
      mSale.classList.add("hidden");
    }
    $("#mTitle").textContent = p.name;
    $("#mCode").textContent = p.code;
    $("#mPrice").innerHTML = priceHTML(p);
    const stockEl = $("#mStock");
    stockEl.textContent = p.inStock
      ? `● ${p.statusText || "Còn hàng"}${p.total > 0 ? ` · Tổng tồn: ${p.total} đôi` : ""}`
      : `● ${p.statusText && /het/.test(fold(p.statusText)) ? p.statusText : "Hết hàng"}`;
    stockEl.classList.toggle("out", !p.inStock);
    $("#mDesc").textContent = "";
    $("#qtyInput").value = 1;

    $("#mSizes").innerHTML = p.sizes.length
      ? p.sizes.map((s) => `<button type="button" class="size-btn" data-size="${esc(s.size)}" ${s.available ? "" : "disabled"}
          title="${s.available ? "Còn " + s.stock + " đôi" : "Hết hàng"}">${esc(s.size)}</button>`).join("")
      : `<span class="hint">Vui lòng liên hệ để hỏi size.</span>`;
    $("#mSizeHint").textContent = p.inStock ? "" : "Mẫu này tạm hết hàng – bạn vẫn có thể nhắn shop để đặt trước.";

    $("#modal").classList.remove("hidden");
    document.body.style.overflow = "hidden";
    if (pushHash) history.replaceState(null, "", "#" + encodeURIComponent(p.code));

    // Chỉ tự dò <Mã>a.jpg .. <Mã>e.jpg khi mã này CHƯA có trong manifest.json
    if (!known) {
      resolveGalleryImages(p).then((imgs) => {
        if (state.galleryToken !== token || state.current !== p) return;
        state.gallery = imgs;
        renderGalleryThumbs(imgs, p);
        setGalleryIndex(0);
      });
    }
  }

  function closeModal() {
    $("#modal").classList.add("hidden");
    state.current = null;
    if ($("#orderModal").classList.contains("hidden")) document.body.style.overflow = "";
    history.replaceState(null, "", location.pathname + location.search);
  }

  function openFromHash() {
    const code = decodeURIComponent(location.hash.slice(1));
    if (code && findProductByCode(code)) openModal(code, false);
  }

  // ---------- Nội dung đơn ----------
  function buildOrderText(o) {
    const lines = [`Chào ${CFG.SHOP_NAME}, mình muốn ${o.maGiay ? "đặt hàng" : "hỏi thông tin"}:`];
    if (o.maGiay) {
      lines.push(`• Mẫu: ${o.tenGiay}`, `• Mã: ${o.maGiay}`, `• Size: ${o.size || "(cần tư vấn)"}`);
      if (o.soLuong) lines.push(`• Số lượng: ${o.soLuong}`);
      if (o.gia) lines.push(`• Giá: ${o.gia}`);
      lines.push(`• Link: ${productLink(o.maGiay)}`);
    }
    if (o.tenKhach) lines.push(`• Tên: ${o.tenKhach}`);
    if (o.sdtZalo) lines.push(`• SĐT/Zalo: ${o.sdtZalo}`);
    if (o.email) lines.push(`• Email: ${o.email}`);
    if (o.tinNhan) lines.push(`• Ghi chú: ${o.tinNhan}`);
    return lines.join("\n");
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch {
      const ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      let ok = false; try { ok = document.execCommand("copy"); } catch {}
      ta.remove(); return ok;
    }
  }

  function needSize(p) {
    return p && p.sizes.some((s) => s.available) && !state.selectedSize;
  }

  // Chốt nhanh Zalo từ modal chi tiết
  async function zaloQuick() {
    const p = state.current;
    if (!p) return;
    if (needSize(p)) return askSize();
    const ok = await copyText(buildOrderText({
      maGiay: p.code, tenGiay: p.name, size: state.selectedSize,
      soLuong: $("#qtyInput").value, gia: formatPrice(p.price)
    }));
    toast(ok ? "✅ Đã sao chép nội dung đơn – hãy dán vào khung chat Zalo!" : "Mở Zalo... hãy gửi mã sản phẩm cho shop nhé!", 4500);
    setTimeout(() => window.open(zaloLink(), "_blank", "noopener"), 600);
  }

  function askSize() {
    toast("Vui lòng chọn size trước 👟");
    $("#mSizes").scrollIntoView({ behavior: "smooth", block: "center" });
  }

  // ---------- Popup Đặt hàng / Nhắn tin ----------
  function openOrder(product) {
    if (product && needSize(product)) return askSize();
    state.orderProduct = product || null;

    $("#orderForm").classList.remove("hidden");
    $("#orderSuccess").classList.add("hidden");
    $("#oError").classList.add("hidden");
    $("#fWebsite").value = "";
    document.querySelectorAll("#orderForm .invalid").forEach((el) => el.classList.remove("invalid"));

    const box = $("#oProduct");
    if (product) {
      $("#oTitle").textContent = "Đặt hàng";
      box.classList.remove("hidden");
      const oImg = $("#oImg");
      const firstGallery = state.current === product && state.gallery.length
        ? state.gallery[0]
        : (product.manifestImages[0] || "");
      oImg.dataset.fb = firstGallery ? "" : (product.coverFallback ? renderImgUrl(product.coverFallback) : "");
      oImg.dataset.code = product.code;
      oImg.onerror = function () { window.__imgFallback(this); };
      oImg.src = firstGallery
        ? renderImgUrl(firstGallery)
        : (product.coverUrl ? renderImgUrl(product.coverUrl) : placeholderImg(product.code));
      $("#oName").textContent = product.name;
      $("#oCode").textContent = product.code;
      $("#oPrice").innerHTML = priceHTML(product);
      const avail = product.sizes.filter((s) => s.available);
      $("#oSize").innerHTML = `<option value="">Cần tư vấn</option>` +
        avail.map((s) => `<option value="${esc(s.size)}">${esc(s.size)}</option>`).join("");
      $("#oSize").value = state.selectedSize || "";
      const qty = parseInt($("#qtyInput").value, 10) || 1;
      if (qty > 1 && !$("#fMsg").value) $("#fMsg").value = `Số lượng: ${qty} đôi`;
    } else {
      $("#oTitle").textContent = "Nhắn tin cho shop";
      box.classList.add("hidden");
    }

    $("#orderModal").classList.remove("hidden");
    document.body.style.overflow = "hidden";
    setTimeout(() => $("#fName").focus(), 50);
  }

  function closeOrder() {
    $("#orderModal").classList.add("hidden");
    if ($("#modal").classList.contains("hidden")) document.body.style.overflow = "";
  }

  function showFormError(msg, el) {
    const e = $("#oError");
    e.textContent = msg;
    e.classList.remove("hidden");
    if (el) { el.classList.add("invalid"); el.focus(); }
  }

  async function submitOrder(ev) {
    ev.preventDefault();
    if (state.sending) return;
    document.querySelectorAll("#orderForm .invalid").forEach((el) => el.classList.remove("invalid"));
    $("#oError").classList.add("hidden");

    const p = state.orderProduct;
    const data = {
      maGiay: p ? p.code : "",
      tenGiay: p ? p.name : "",
      size: p ? $("#oSize").value : "",
      tenKhach: norm($("#fName").value),
      sdtZalo: norm($("#fPhone").value).replace(/[^\d+]/g, ""),
      email: "",
      tinNhan: norm($("#fMsg").value),
      website: $("#fWebsite").value // honeypot
    };

    // Kiểm tra dữ liệu
    if (data.tenKhach.length < 2) return showFormError("Vui lòng nhập tên của bạn.", $("#fName"));
    if (!data.sdtZalo) return showFormError("Vui lòng nhập SĐT/Zalo để shop liên hệ lại.", $("#fPhone"));
    if (!/^\+?\d{9,12}$/.test(data.sdtZalo)) return showFormError("Số điện thoại chưa đúng.", $("#fPhone"));

    const summary = buildOrderText({ ...data, gia: p ? formatPrice(p.price) : "" });
    state.lastOrderText = summary;

    // Bot điền ô ẩn -> giả vờ thành công, không gửi
    if (data.website) return showOrderSuccess(summary);

    if (API_KIND !== "script") {
      return showFormError(
        API_KIND === "sheet"
          ? "Form chưa kết nối Google Apps Script nên chưa gửi được. Bạn vui lòng bấm \"Nhắn Zalo chốt nhanh\" bên ngoài nhé!"
          : "Shop chưa cấu hình API_URL. Vui lòng nhắn Zalo cho shop."
      );
    }

    const btn = $("#oSubmit");
    state.sending = true;
    btn.disabled = true;
    btn.textContent = "Đang gửi...";
    try {
      const res = await fetch(CFG.API_URL, {
        method: "POST",
        redirect: "follow",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(data)
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      let json = null;
      try { json = await res.json(); } catch {}
      if (json && json.ok === false) throw new Error(json.error || json.message || "Máy chủ từ chối");
      showOrderSuccess(summary);
      $("#fMsg").value = "";
    } catch (err) {
      console.error("[Order] Lỗi gửi:", err);
      showFormError("Gửi không thành công (" + err.message + "). Bạn thử lại hoặc nhắn Zalo cho shop nhé.");
    } finally {
      state.sending = false;
      btn.disabled = false;
      btn.textContent = "Gửi đơn / tin nhắn";
    }
  }

  function showOrderSuccess(summary) {
    $("#orderForm").classList.add("hidden");
    $("#orderSuccess").classList.remove("hidden");
    $("#oSummary").textContent = summary;
  }

  // ---------- Thông tin shop ----------
  function applyShopInfo() {
    const name = isPlaceholder(CFG.SHOP_NAME) ? "Shop Giày" : CFG.SHOP_NAME;
    CFG.SHOP_NAME = name;
    document.title = name + " – Catalog giày";
    $("#shopName").textContent = name;
    $("#footerName").textContent = name;
    $("#copyName").textContent = name;
    const slogan = isPlaceholder(CFG.SLOGAN) ? "" : CFG.SLOGAN;
    $("#shopSlogan").textContent = slogan;
    $("#footerSlogan").textContent = slogan;
    $("#year").textContent = new Date().getFullYear();
    ["#footerZalo", "#floatZalo", "#successZaloBtn"].forEach((s) => {
      const el = $(s);
      if (el) el.href = zaloLink();
    });
    $("#footerZalo").textContent = "💬 Zalo: " + (CFG.ZALO_PHONE || "");
    const messengerUrl = isPlaceholder(CFG.MESSENGER_URL) ? "" : norm(CFG.MESSENGER_URL);
    if (messengerUrl) {
      ["#headerMessenger", "#floatMessenger", "#successMessengerBtn", "#footerMessenger"].forEach((s) => {
        const el = $(s);
        if (el) el.href = messengerUrl;
      });
      $("#footerMessenger").textContent = "📘 Facebook / Messenger";
    } else {
      ["#headerMessenger", "#floatMessenger", "#successMessengerBtn", "#footerMessenger"].forEach((s) => {
        const el = $(s);
        if (el) el.classList.add("hidden");
      });
    }
    if (isPlaceholder(CFG.EMAIL)) $("#footerEmail").classList.add("hidden");
    else {
      $("#footerEmail").href = "mailto:" + CFG.EMAIL;
      $("#footerEmail").textContent = "✉️ " + CFG.EMAIL;
    }
  }

  // ---------- Sự kiện ----------
  function bindEvents() {
    $("#searchInput").addEventListener("input", debounce((e) => { state.query = e.target.value; applyFilters(); }, 250));
    $("#categoryChips").addEventListener("click", (e) => {
      const b = e.target.closest(".chip");
      if (!b) return;
      state.category = b.dataset.cat;
      document.querySelectorAll(".chip").forEach((c) => c.classList.toggle("active", c === b));
      applyFilters();
    });
    $("#sizeFilter").addEventListener("change", (e) => { state.size = e.target.value; applyFilters(); });
    $("#priceFilter").addEventListener("change", (e) => { state.price = e.target.value; applyFilters(); });
    $("#sortSelect").addEventListener("change", (e) => { state.sort = e.target.value; applyFilters(); });
    $("#inStockOnly").addEventListener("change", (e) => { state.inStockOnly = e.target.checked; applyFilters(); });
    $("#featuredOnly").addEventListener("change", (e) => { state.featuredOnly = e.target.checked; applyFilters(); });
    $("#saleOnly").addEventListener("change", (e) => { state.saleOnly = e.target.checked; applyFilters(); });
    $("#loadMoreBtn").addEventListener("click", renderMore);
    $("#retryBtn").addEventListener("click", () => { localStorage.removeItem(CACHE_KEY); loadProducts(); });
    $("#resetFilters").addEventListener("click", () => {
      Object.assign(state, {
        category: "", size: "", price: "", sort: "price-asc", query: "",
        inStockOnly: false, featuredOnly: false, saleOnly: false
      });
      $("#searchInput").value = ""; $("#sizeFilter").value = ""; $("#priceFilter").value = "";
      $("#sortSelect").value = "price-asc";
      $("#inStockOnly").checked = false; $("#featuredOnly").checked = false; $("#saleOnly").checked = false;
      document.querySelectorAll(".chip").forEach((c) => c.classList.toggle("active", c.dataset.cat === ""));
      applyFilters();
    });

    const grid = $("#productGrid");
    grid.addEventListener("click", (e) => {
      const c = e.target.closest(".card[data-code]");
      if (c) openModal(c.dataset.code);
    });
    grid.addEventListener("keydown", (e) => {
      const c = e.target.closest(".card[data-code]");
      if (c && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openModal(c.dataset.code); }
    });

    // Modal chi tiết
    $("#modal").addEventListener("click", (e) => { if (e.target.hasAttribute("data-close")) closeModal(); });
    $("#mSizes").addEventListener("click", (e) => {
      const b = e.target.closest(".size-btn");
      if (!b || b.disabled) return;
      state.selectedSize = b.dataset.size;
      document.querySelectorAll(".size-btn").forEach((x) => x.classList.toggle("active", x === b));
      const s = state.current.sizes.find((x) => x.size === b.dataset.size);
      $("#mSizeHint").textContent = s ? `Size ${s.size}: còn ${s.stock} đôi` : "";
    });
    $("#mThumbs").addEventListener("click", (e) => {
      const img = e.target.closest("img[data-idx]");
      if (!img) return;
      setGalleryIndex(parseInt(img.dataset.idx, 10) || 0);
    });
    $("#mPrev").addEventListener("click", () => setGalleryIndex(state.galleryIdx - 1));
    $("#mNext").addEventListener("click", () => setGalleryIndex(state.galleryIdx + 1));
    $("#dlAllBtn").addEventListener("click", downloadSeparateImages);
    $("#dlOneBtn").addEventListener("click", downloadCurrentImage);

    // Vuốt chuyển ảnh trên điện thoại
    let swipeX = null, swipeY = null;
    const stage = $("#mStage");
    stage.addEventListener("touchstart", (e) => {
      if (e.touches.length !== 1) return;
      swipeX = e.touches[0].clientX;
      swipeY = e.touches[0].clientY;
    }, { passive: true });
    stage.addEventListener("touchend", (e) => {
      if (swipeX === null || state.gallery.length <= 1) return;
      const dx = e.changedTouches[0].clientX - swipeX;
      const dy = e.changedTouches[0].clientY - swipeY;
      swipeX = swipeY = null;
      if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy)) {
        setGalleryIndex(state.galleryIdx + (dx < 0 ? 1 : -1));
      }
    }, { passive: true });
    $("#qtyMinus").addEventListener("click", () => { const i = $("#qtyInput"); i.value = Math.max(1, (+i.value || 1) - 1); });
    $("#qtyPlus").addEventListener("click", () => { const i = $("#qtyInput"); i.value = (+i.value || 0) + 1; });
    $("#orderBtn").addEventListener("click", () => openOrder(state.current));
    $("#zaloQuickBtn").addEventListener("click", zaloQuick);

    // Popup đặt hàng
    $("#headerContact").addEventListener("click", () => openOrder(null));
    $("#orderModal").addEventListener("click", (e) => { if (e.target.hasAttribute("data-close-order")) closeOrder(); });
    $("#orderForm").addEventListener("submit", submitOrder);
    $("#copyOrderBtn").addEventListener("click", async () => {
      toast((await copyText(state.lastOrderText)) ? "✅ Đã sao chép nội dung đơn" : "Không sao chép được, bạn hãy bôi đen để copy.");
    });
    $("#successZaloBtn").addEventListener("click", () => { copyText(state.lastOrderText); });
    $("#successMessengerBtn").addEventListener("click", () => { copyText(state.lastOrderText); });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (!$("#orderModal").classList.contains("hidden")) closeOrder();
        else if (state.current) closeModal();
      } else if (state.current && $("#orderModal").classList.contains("hidden") && state.gallery.length > 1) {
        if (e.key === "ArrowLeft") setGalleryIndex(state.galleryIdx - 1);
        else if (e.key === "ArrowRight") setGalleryIndex(state.galleryIdx + 1);
      }
    });
    window.addEventListener("hashchange", openFromHash);
  }

  // ---------- Dữ liệu mẫu (khi chưa có API) ----------
  function demoData() {
    const cats = ["Sneaker", "Công sở", "Thể thao", "Sandal", "Boot"];
    const names = ["Air Street", "Classic Oxford", "Runner Pro", "Summer Breeze", "Urban Boot", "Cloud Walk", "Derby Lux", "Speed X", "Canvas Low", "Chelsea"];
    const colors = ["Đen", "Trắng", "Nâu", "Xám", "Kem", "Xanh navy"];
    return Array.from({ length: 100 }, (_, i) => {
      const price = 350000 + ((i * 137) % 30) * 70000;
      const isSaleDemo = i % 4 === 0;
      const item = {
        "Mã": "G" + String(i + 1).padStart(3, "0"),
        "Tên mẫu giày": `${names[i % names.length]} ${colors[i % colors.length]}`,
        "Hãng / Loại": cats[i % cats.length],
        "Giá (VNĐ)": price,
        "Giá gốc": isSaleDemo ? price + 150000 : "",
        "Nổi bật": i < 4 ? "x" : "",
        "Sale": i % 7 === 0 ? "x" : ""
      };
      let t = 0;
      for (let s = 36; s <= 44; s++) { item["S" + s] = (i * s) % 4; t += item["S" + s]; }
      item["Tổng tồn"] = t;
      item["Trạng thái"] = t ? "Đang bán" : "Hết hàng";
      item["Link ảnh"] = "";
      return item;
    });
  }

  // ---------- Khởi động ----------
  document.addEventListener("DOMContentLoaded", () => {
    applyShopInfo();
    bindEvents();
    loadProducts();
  });
})();
