#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
sync_images.py – Tự động chuẩn hóa tên, chuyển định dạng JPEG thật, nén ảnh
và xuất images/manifest.json cho dự án HeuStore (shoe-catalog).

Quy tắc chuẩn:
  - Tên chuẩn: <CHỮ IN HOA><SỐ >= 2 chữ số><hậu tố chữ thường>.jpg
    Ví dụ: g011a.png -> G11a.jpg | G05A.JPG -> G05a.jpg | G1a.webp -> G01a.jpg | G100b.heic -> G100b.jpg
  - Không bao giờ tự ghi đè nếu trùng với một file khác đã tồn tại (in cảnh báo).
  - Resize cạnh dài tối đa 1200px, JPEG quality 82%, nền trắng nếu ảnh gốc có nền trong suốt.
  - Bản sao lưu ảnh gốc (khi có chỉnh sửa/chuyển đổi) lưu ở thư mục NGOÀI shoe-catalog.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import sys
from pathlib import Path

# Đảm bảo in tiếng Việt UTF-8 trên Windows console
if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

try:
    from PIL import Image, ImageOps
except ImportError:
    print("[LỖI] Thiếu thư viện Pillow. Hãy chạy: python -m pip install Pillow pillow-heif")
    sys.exit(1)

try:
    import pillow_heif  # type: ignore
    pillow_heif.register_heif_opener()
    HEIF_SUPPORTED = True
except ImportError:
    HEIF_SUPPORTED = False

PROJECT_DIR = Path(__file__).resolve().parent
IMAGES_DIR = PROJECT_DIR / "images"
MANIFEST_PATH = IMAGES_DIR / "manifest.json"
BACKUP_DIR = PROJECT_DIR.parent / "shoe-catalog-images-backup"

IMAGE_EXTS = {
    ".jpg", ".jpeg", ".png", ".webp", ".jfif",
    ".heic", ".heif", ".bmp", ".gif", ".tif", ".tiff", ".avif",
}
IGNORED_FILES = {"manifest.json", ".gitkeep", ".ds_store", "thumbs.db", "desktop.ini"}
CAMERA_PREFIXES = {"IMG", "DSC", "DSCN", "PXL", "PHOTO", "IMAGE", "PIC", "SCREENSHOT"}

MAX_DIM = 1200
JPEG_QUALITY = 82
SKIP_RECOMPRESS_MAX_BYTES = 340 * 1024  # Ảnh JPEG <= 1200px và <= 340KB sẽ giữ nguyên không nén lại


def parse_shoe_filename(stem: str) -> tuple[str, str, str] | None:
    """
    Tách tên file (không gồm phần mở rộng) thành (code, suffix, target_filename).
    Ví dụ:
      'g011a'   -> ('G11', 'a', 'G11a.jpg')
      'G011 b'  -> ('G11', 'b', 'G11b.jpg')
      'G1a'     -> ('G01', 'a', 'G01a.jpg')
      'G100c'   -> ('G100', 'c', 'G100c.jpg')
      'G01'     -> ('G01', '', 'G01.jpg')
    Trả về None nếu không khớp quy tắc mã giày.
    """
    cleaned = re.sub(r"[\s_\-]+", "", stem.strip())
    m = re.fullmatch(r"([A-Za-z]{1,3})(\d{1,4})([A-Za-z]?)", cleaned)
    if not m:
        return None
    prefix_raw, digits_raw, suffix_raw = m.group(1), m.group(2), m.group(3)
    prefix = prefix_raw.upper()
    if prefix in CAMERA_PREFIXES:
        return None
    num = int(digits_raw)
    digits = f"{num:02d}" if num < 100 else str(num)
    suffix = suffix_raw.lower()
    code = f"{prefix}{digits}"
    target_name = f"{code}{suffix}.jpg"
    return code, suffix, target_name


def same_disk_file(a: Path, b: Path) -> bool:
    if not a.exists() or not b.exists():
        return False
    try:
        return os.path.samefile(a, b)
    except OSError:
        return a.resolve() == b.resolve()


def backup_original(src: Path) -> None:
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    dest = BACKUP_DIR / src.name
    if not dest.exists():
        shutil.copy2(src, dest)


def case_safe_rename(src: Path, dest: Path) -> None:
    """Đổi tên file an toàn kể cả khi chỉ khác hoa/thường trên Windows (VD: G05A.JPG -> G05a.jpg)."""
    if src.name == dest.name and src.parent == dest.parent:
        return
    if same_disk_file(src, dest):
        tmp = src.with_name(f".__tmp__{os.getpid()}_{dest.name}")
        src.rename(tmp)
        tmp.rename(dest)
    else:
        src.rename(dest)


def needs_image_processing(src: Path) -> tuple[bool, str]:
    """Kiểm tra file có cần convert sang JPEG / xoay EXIF / resize / nén lại không."""
    with Image.open(src) as im:
        fmt = (im.format or "").upper()
        w, h = im.size
        exif_orient = im.getexif().get(0x0112, 1)
        has_alpha = im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info)

    if fmt != "JPEG":
        return True, f"convert {fmt or src.suffix} -> JPEG"
    if exif_orient and exif_orient != 1:
        return True, f"xoay EXIF ({exif_orient})"
    if has_alpha:
        return True, "xử lý kênh trong suốt"
    if max(w, h) > MAX_DIM:
        return True, f"resize {w}x{h} -> max {MAX_DIM}px"
    if src.stat().st_size > SKIP_RECOMPRESS_MAX_BYTES:
        return True, f"nén dung lượng ({src.stat().st_size / 1024:.0f} KB)"
    return False, "đã đạt chuẩn"


def convert_and_compress(src: Path, dest: Path) -> tuple[tuple[int, int], tuple[int, int]]:
    """Chuyển sang RGB JPEG chuẩn, resize <= 1200px, lưu an toàn qua file tạm."""
    with Image.open(src) as raw_im:
        im = ImageOps.exif_transpose(raw_im)
        orig_size = im.size

        # Ghép nền trắng nếu ảnh PNG/WebP có nền trong suốt
        if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
            rgba = im.convert("RGBA")
            bg = Image.new("RGB", rgba.size, (255, 255, 255))
            bg.paste(rgba, mask=rgba.split()[3])
            im = bg
        elif im.mode != "RGB":
            im = im.convert("RGB")

        w, h = im.size
        if max(w, h) > MAX_DIM:
            scale = MAX_DIM / float(max(w, h))
            nw = max(1, int(round(w * scale)))
            nh = max(1, int(round(h * scale)))
            im = im.resize((nw, nh), Image.Resampling.LANCZOS)

        new_size = im.size
        tmp_out = dest.with_name(f".__out__{os.getpid()}_{dest.name}")
        im.save(
            tmp_out,
            format="JPEG",
            quality=JPEG_QUALITY,
            optimize=True,
            progressive=True,
        )

    # Xóa file nguồn nếu khác file đích ( hoặc chỉ khác hoa/thường trên Windows )
    if same_disk_file(src, dest) or src.exists():
        src.unlink()
    tmp_out.rename(dest)
    return orig_size, new_size


def code_sort_key(code: str) -> tuple[str, int, str]:
    m = re.fullmatch(r"([A-Za-z]+)(\d+)", code)
    if not m:
        return (code, 0, code)
    return (m.group(1).upper(), int(m.group(2)), code)


def main() -> int:
    IMAGES_DIR.mkdir(parents=True, exist_ok=True)
    print("=" * 62)
    print("  HEUSTORE – TỰ ĐỘNG CHUẨN HÓA ẢNH & CẬP NHẬT MANIFEST")
    print("=" * 62)
    if not HEIF_SUPPORTED:
        print("  (Lưu ý: chưa cài pillow-heif nên không đọc được ảnh .heic)")

    invalid_files: list[str] = []
    duplicate_warnings: list[str] = []
    conversion_errors: list[str] = []

    # 1. Quét toàn bộ file trong images/
    candidates: dict[str, list[Path]] = {}
    for entry in sorted(IMAGES_DIR.iterdir(), key=lambda p: p.name.lower()):
        if not entry.is_file():
            continue
        low = entry.name.lower()
        if low in IGNORED_FILES or low.startswith("."):
            continue
        if entry.suffix.lower() not in IMAGE_EXTS:
            invalid_files.append(f"{entry.name} (đuôi file không phải ảnh hỗ trợ)")
            continue
        parsed = parse_shoe_filename(entry.stem)
        if not parsed:
            invalid_files.append(f"{entry.name} (tên không khớp quy tắc <Mã><a..z>, VD: G01a.jpg)")
            continue
        _, _, target_name = parsed
        candidates.setdefault(target_name, []).append(entry)

    converted_count = 0
    renamed_only_count = 0
    kept_count = 0

    # 2. Xử lý từng nhóm target_name, bảo vệ chống ghi đè file trùng
    for target_name in sorted(candidates.keys()):
        files = candidates[target_name]
        target_path = IMAGES_DIR / target_name

        # Chọn file ưu tiên nếu có nhiều file cùng quy về 1 tên chuẩn:
        # Ưu tiên file đã mang đúng tên chuẩn (kể cả hoa/thường: exact match trước, rồi same_disk_file)
        primary: Path | None = None
        for f in files:
            if f.name == target_name:
                primary = f
                break
        if primary is None:
            for f in files:
                if f.name.lower() == target_name.lower():
                    primary = f
                    break
        if primary is None:
            # Nếu trên ổ đĩa đã có sẵn target_path (dù không nằm trong nhóm?), không ghi đè
            if target_path.exists():
                for f in files:
                    duplicate_warnings.append(
                        f"Bỏ qua '{f.name}' -> trùng với '{target_name}' đã có sẵn"
                    )
                continue
            primary = files[0]

        for extra in files:
            if extra != primary:
                duplicate_warnings.append(
                    f"Bỏ qua '{extra.name}' -> trùng tên đích '{target_name}' với '{primary.name}'"
                )

        # Kiểm tra lần cuối không bao giờ ghi đè lên 1 file khác trên đĩa
        if target_path.exists() and not same_disk_file(primary, target_path):
            duplicate_warnings.append(
                f"Bỏ qua '{primary.name}' -> file '{target_name}' đã tồn tại"
            )
            continue

        try:
            need_proc, reason = needs_image_processing(primary)
            before_kb = primary.stat().st_size / 1024.0
            old_name = primary.name

            if need_proc:
                backup_original(primary)
                old_wh, new_wh = convert_and_compress(primary, target_path)
                after_kb = target_path.stat().st_size / 1024.0
                converted_count += 1
                print(
                    f"  [NÉN/CHUYỂN] {old_name} -> {target_name} | "
                    f"{old_wh[0]}x{old_wh[1]} -> {new_wh[0]}x{new_wh[1]} | "
                    f"{before_kb:.0f} KB -> {after_kb:.0f} KB ({reason})"
                )
            elif old_name != target_name:
                case_safe_rename(primary, target_path)
                renamed_only_count += 1
                print(f"  [ĐỔI TÊN]    {old_name} -> {target_name} ({before_kb:.0f} KB)")
            else:
                kept_count += 1
        except Exception as exc:
            conversion_errors.append(f"{primary.name}: {exc}")

    # 3. Quét lại images/ để xuất manifest.json chính xác 100% theo thực tế
    manifest_map: dict[str, list[tuple[int, str, str]]] = {}
    total_bytes = 0
    total_valid_images = 0

    for entry in sorted(IMAGES_DIR.iterdir(), key=lambda p: p.name):
        if not entry.is_file():
            continue
        if entry.name.lower() in IGNORED_FILES or entry.name.startswith("."):
            continue
        total_bytes += entry.stat().st_size
        # Chỉ đưa vào manifest các file đã chuẩn hóa đúng <CODE><suffix>.jpg
        m = re.fullmatch(r"([A-Z]{1,3}\d{2,4})([a-z]?)\.jpg", entry.name)
        if not m:
            continue
        code, suffix = m.group(1), m.group(2)
        # Thứ tự ưu tiên: ảnh có hậu tố a, b, c... xếp theo bảng chữ cái; ảnh không hậu tố xếp sau
        order_group = 0 if suffix else 1
        rel_path = f"images/{entry.name}"
        manifest_map.setdefault(code, []).append((order_group, suffix, rel_path))
        total_valid_images += 1

    ordered_manifest: dict[str, list[str]] = {}
    for code in sorted(manifest_map.keys(), key=code_sort_key):
        items = sorted(manifest_map[code], key=lambda t: (t[0], t[1]))
        ordered_manifest[code] = [rel for _, _, rel in items]

    MANIFEST_PATH.write_text(
        json.dumps(ordered_manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    # 4. In báo cáo tổng kết
    print("-" * 62)
    print(f"  Đã nén/chuyển đổi mới : {converted_count} ảnh")
    print(f"  Đã đổi về tên chuẩn   : {renamed_only_count} ảnh")
    print(f"  Đã chuẩn sẵn (giữ)    : {kept_count} ảnh")
    print(f"  Tổng số mã có ảnh     : {len(ordered_manifest)} mã ({total_valid_images} ảnh hợp lệ)")
    if ordered_manifest:
        summary_codes = ", ".join(f"{c}({len(v)})" for c, v in ordered_manifest.items())
        print(f"  Chi tiết từng mã      : {summary_codes}")
    print(f"  Tổng dung lượng images: {total_bytes / (1024 * 1024):.2f} MB ({total_bytes / 1024:.0f} KB)")
    print(f"  Đã xuất manifest      : images/manifest.json")

    if duplicate_warnings:
        print("\n  [!] CẢNH BÁO FILE TRÙNG (chưa ghi đè, hãy kiểm tra lại):")
        for w in duplicate_warnings:
            print(f"      - {w}")

    if invalid_files:
        print("\n  [!] CẢNH BÁO FILE SAI QUY TẮC TÊN (chưa đưa vào web):")
        for inv in invalid_files:
            print(f"      - {inv}")

    if conversion_errors:
        print("\n  [X] LỖI ĐỌC/CHUYỂN ĐỔI ẢNH:")
        for err in conversion_errors:
            print(f"      - {err}")

    if not duplicate_warnings and not invalid_files and not conversion_errors:
        print("  [OK] Không có file lỗi, trùng lặp hay sai quy tắc!")
    print("=" * 62)
    return 1 if conversion_errors else 0


if __name__ == "__main__":
    sys.exit(main())
