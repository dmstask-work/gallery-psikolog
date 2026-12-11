"""
Engine sinkronisasi Canva Pro (Canva Connect REST API v1) -> .webp lokal + data/manifest.json.

Fitur utama:
- Refresh OAuth token Canva & langsung simpan rotating refresh_token baru sebelum proses export
  (agar koneksi tidak putus meski ada error di tengah jalan).
- Export desain Canva per halaman (PNG), konversi ke .webp terkompresi via Pillow.
- Menggabungkan foto Psikolog existing (assets/psikolog/ atau image-stok/) + hasil sync Katalog SOP.
- Menerapkan override nama & caption opsional dari data/catalog-config.json agar tidak tertimpa saat sync.
- Mendukung flag --manifest-only untuk membangun ulang data/manifest.json tanpa memanggil Canva API.
"""

import base64
import datetime
import http.client
import io
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

try:
    from PIL import Image
except ImportError:
    Image = None

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENV_PATH = os.path.join(ROOT_DIR, ".env")
DATA_DIR = os.path.join(ROOT_DIR, "data")
CONFIG_PATH = os.path.join(DATA_DIR, "catalog-config.json")
MANIFEST_PATH = os.path.join(DATA_DIR, "manifest.json")

ASSETS_DIR = os.path.join(ROOT_DIR, "assets")
PSIKOLOG_ASSETS_DIR = os.path.join(ASSETS_DIR, "psikolog")
LEGACY_IMAGE_STOK_DIR = os.path.join(ROOT_DIR, "image-stok")
KATALOG_SOP_ASSETS_DIR = os.path.join(ASSETS_DIR, "katalog-sop")

CANVA_API_BASE = "https://api.canva.com/rest/v1"
CANVA_TOKEN_URL = f"{CANVA_API_BASE}/oauth/token"
VALID_EXTENSIONS = (".webp", ".png", ".jpg", ".jpeg", ".gif", ".bmp")
MAX_IMAGE_DIMENSION = 1800
WEBP_QUALITY = 85


def load_env_file(path):
    values = {}
    if not os.path.exists(path):
        return values
    with open(path, "r", encoding="utf-8") as f:
        for raw_line in f:
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            values[key.strip()] = val.strip().strip('"').strip("'")
    return values


def upsert_env_file(path, updates):
    lines = []
    if os.path.exists(path):
        with open(path, "r", encoding="utf-8") as f:
            lines = f.read().splitlines()

    remaining = dict(updates)
    new_lines = []
    for line in lines:
        stripped = line.strip()
        if stripped and not stripped.startswith("#") and "=" in stripped:
            key = stripped.split("=", 1)[0].strip()
            if key in remaining:
                new_lines.append(f"{key}={remaining.pop(key)}")
                continue
        new_lines.append(line)

    for key, val in remaining.items():
        new_lines.append(f"{key}={val}")

    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(new_lines).rstrip() + "\n")


def get_env(key, local_env):
    return (os.environ.get(key) or local_env.get(key) or "").strip()


def resolve_canva_short_url(url):
    """Membaca header Location dari short link https://canva.link/... tanpa terkena blokir Cloudflare."""
    parsed = urllib.parse.urlparse(url)
    host = (parsed.hostname or "").lower()
    if host not in ("canva.link", "www.canva.link"):
        return url
    path = parsed.path or "/"
    if parsed.query:
        path = f"{path}?{parsed.query}"
    try:
        conn = http.client.HTTPSConnection(host, timeout=15)
        conn.request("HEAD", path, headers={"User-Agent": "Mozilla/5.0"})
        resp = conn.getresponse()
        location = resp.getheader("Location")
        conn.close()
        return location or url
    except Exception as err:
        print(f"[WARN] Gagal resolve short link {url}: {err}")
        return url


def extract_canva_design_id(raw_value):
    if not raw_value:
        return ""
    val = str(raw_value).strip()
    if val.startswith(("http://", "https://")) and "canva.link/" in val:
        val = resolve_canva_short_url(val)
    match = re.search(r"/design/([A-Za-z0-9_-]+)", val)
    if match:
        return match.group(1)
    if re.fullmatch(r"[A-Za-z0-9_-]{6,}", val):
        return val
    return ""


def slugify(text):
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", str(text or "").strip().lower()).strip("-")
    return slug or "item"


def sort_key_psychologist(filename):
    base = os.path.splitext(filename)[0]
    has_part = bool(re.search(r"\s*\(\d+\)$", base))
    clean_base = re.sub(r"\s*\(\d+\)$", "", base).lower()
    part_num = int(re.search(r"\((\d+)\)$", base).group(1)) if has_part else 1
    return (clean_base, part_num)


def http_json(url, method="GET", headers=None, json_body=None, form_body=None, timeout=60):
    req_headers = dict(headers or {})
    data = None
    if json_body is not None:
        data = json.dumps(json_body).encode("utf-8")
        req_headers.setdefault("Content-Type", "application/json")
    elif form_body is not None:
        data = urllib.parse.urlencode(form_body).encode("utf-8")
        req_headers.setdefault("Content-Type", "application/x-www-form-urlencoded")

    req = urllib.request.Request(url, data=data, method=method, headers=req_headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as err:
        body = err.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {err.code} {method} {url}: {body}") from err


def refresh_canva_access_token(client_id, client_secret, refresh_token):
    basic_auth = base64.b64encode(f"{client_id}:{client_secret}".encode("utf-8")).decode("ascii")
    token_data = http_json(
        CANVA_TOKEN_URL,
        method="POST",
        headers={"Authorization": f"Basic {basic_auth}"},
        form_body={
            "grant_type": "refresh_token",
            "refresh_token": refresh_token,
        },
        timeout=30,
    )
    access_token = token_data.get("access_token")
    new_refresh_token = token_data.get("refresh_token")
    if not access_token:
        raise RuntimeError(f"Canva tidak mengembalikan access_token: {token_data}")
    return access_token, new_refresh_token


def persist_rotated_refresh_token(new_refresh_token):
    if not new_refresh_token:
        return

    token_file = os.environ.get("CANVA_NEW_REFRESH_TOKEN_FILE", "").strip()
    if token_file:
        with open(token_file, "w", encoding="utf-8") as f:
            f.write(new_refresh_token)
        print("[OK] Refresh token baru ditulis ke file rotasi CI (siap disimpan ke GitHub Secret).")

    if os.path.exists(ENV_PATH):
        upsert_env_file(ENV_PATH, {"CANVA_REFRESH_TOKEN": new_refresh_token})
        print("[OK] Refresh token baru diperbarui di .env lokal.")


def get_canva_design_meta(access_token, design_id):
    try:
        res = http_json(
            f"{CANVA_API_BASE}/designs/{design_id}",
            method="GET",
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=30,
        )
        return res.get("design") or {}
    except Exception as err:
        print(f"[WARN] Gagal mengambil metadata desain {design_id}: {err}")
        return {}


def export_canva_design_png_urls(access_token, design_id, max_wait_seconds=180):
    start_res = http_json(
        f"{CANVA_API_BASE}/exports",
        method="POST",
        headers={"Authorization": f"Bearer {access_token}"},
        json_body={
            "design_id": design_id,
            "format": {"type": "png"},
        },
        timeout=30,
    )
    job = start_res.get("job") or {}
    job_id = job.get("id")
    if not job_id:
        raise RuntimeError(f"Export job ID tidak ditemukan untuk desain {design_id}: {start_res}")

    deadline = time.time() + max_wait_seconds
    while time.time() < deadline:
        status_res = http_json(
            f"{CANVA_API_BASE}/exports/{job_id}",
            method="GET",
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=30,
        )
        job_info = status_res.get("job") or {}
        status = job_info.get("status")
        if status == "success":
            return job_info.get("urls") or []
        if status == "failed":
            raise RuntimeError(f"Export Canva gagal untuk desain {design_id}: {job_info}")
        time.sleep(2)

    raise TimeoutError(f"Export Canva timeout setelah {max_wait_seconds} detik untuk desain {design_id}.")


def download_and_convert_to_webp(url, dest_path):
    if Image is None:
        raise RuntimeError("Library Pillow belum terpasang. Jalankan: pip install Pillow")

    req = urllib.request.Request(url, headers={"User-Agent": "gallery-psikolog-sync/1.0"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        raw_bytes = resp.read()

    with Image.open(io.BytesIO(raw_bytes)) as img:
        if img.mode not in ("RGB", "RGBA"):
            img = img.convert("RGBA" if "A" in img.getbands() else "RGB")
        if max(img.size) > MAX_IMAGE_DIMENSION:
            img.thumbnail((MAX_IMAGE_DIMENSION, MAX_IMAGE_DIMENSION), Image.Resampling.LANCZOS)
        os.makedirs(os.path.dirname(dest_path), exist_ok=True)
        img.save(dest_path, format="WEBP", quality=WEBP_QUALITY, method=6)


def sync_canva_sources(config, local_env):
    sources = [s for s in config.get("canvaSources", []) if s.get("enabled", True)]
    if not sources:
        print("[INFO] Tidak ada canvaSources aktif di data/catalog-config.json. Lewati pemanggilan Canva API.")
        return {}

    client_id = get_env("CANVA_CLIENT_ID", local_env)
    client_secret = get_env("CANVA_CLIENT_SECRET", local_env)
    refresh_token = get_env("CANVA_REFRESH_TOKEN", local_env)

    if not (client_id and client_secret and refresh_token):
        raise RuntimeError(
            "Kredensial Canva tidak lengkap (CANVA_CLIENT_ID, CANVA_CLIENT_SECRET, CANVA_REFRESH_TOKEN wajib diisi)."
        )

    print("1. Memperbarui Access Token Canva...")
    access_token, new_refresh_token = refresh_canva_access_token(client_id, client_secret, refresh_token)
    persist_rotated_refresh_token(new_refresh_token)

    design_titles = {}
    for src in sources:
        src_id = slugify(src.get("id") or src.get("label") or src.get("canvaDesignId"))
        gallery = src.get("gallery", "katalog-sop")
        design_id = extract_canva_design_id(src.get("canvaDesignId") or src.get("canvaUrl") or "")
        if not design_id:
            print(f"[WARN] Lewati sumber '{src_id}': canvaDesignId tidak valid.")
            continue

        print(f"2. Sync desain '{src.get('label') or src_id}' (design_id={design_id}, gallery={gallery})...")
        meta = get_canva_design_meta(access_token, design_id)
        if meta.get("title"):
            design_titles[src_id] = meta["title"]

        urls = export_canva_design_png_urls(access_token, design_id)
        if not urls:
            print(f"[WARN] Desain {design_id} tidak menghasilkan halaman gambar.")
            continue

        base_target_dir = PSIKOLOG_ASSETS_DIR if gallery == "psikolog" else KATALOG_SOP_ASSETS_DIR
        src_dir = os.path.join(base_target_dir, src_id)
        os.makedirs(src_dir, exist_ok=True)

        written_files = set()
        for idx, page_url in enumerate(urls, 1):
            filename = f"page-{idx:02d}.webp"
            dest_path = os.path.join(src_dir, filename)
            download_and_convert_to_webp(page_url, dest_path)
            written_files.add(filename)
            print(f"   [OK] Halaman {idx}/{len(urls)} -> {os.path.relpath(dest_path, ROOT_DIR)}")

        # Hapus halaman lama yang sudah tidak ada di Canva
        for existing in os.listdir(src_dir):
            if existing.startswith("page-") and existing.endswith(".webp") and existing not in written_files:
                os.remove(os.path.join(src_dir, existing))
                print(f"   [CLEAN] Hapus halaman lama: {existing}")

    return design_titles


def collect_local_psychologists():
    """Membaca foto psikolog dari assets/psikolog/ (atau fallback ke image-stok/ sebelum migrasi Fase 3)."""
    if os.path.isdir(PSIKOLOG_ASSETS_DIR):
        source_dir = PSIKOLOG_ASSETS_DIR
        rel_prefix = "assets/psikolog"
    elif os.path.isdir(LEGACY_IMAGE_STOK_DIR):
        source_dir = LEGACY_IMAGE_STOK_DIR
        rel_prefix = "image-stok"
    else:
        return []

    files = [
        f for f in os.listdir(source_dir)
        if os.path.isfile(os.path.join(source_dir, f)) and f.lower().endswith(VALID_EXTENSIONS)
    ]
    files.sort(key=sort_key_psychologist)

    items = []
    for idx, fname in enumerate(files, 1):
        name = os.path.splitext(fname)[0]
        items.append({
            "id": f"psikolog-{idx}",
            "filename": fname,
            "name": name,
            "image": f"{rel_prefix}/{fname}",
        })
    return items


def collect_canva_gallery_items(config, gallery_name, design_titles):
    categories_map = {c["id"]: c["name"] for c in config.get("categories", []) if "id" in c and "name" in c}
    overrides = config.get("itemOverrides") or {}
    base_dir = PSIKOLOG_ASSETS_DIR if gallery_name == "psikolog" else KATALOG_SOP_ASSETS_DIR
    rel_base = "assets/psikolog" if gallery_name == "psikolog" else "assets/katalog-sop"

    items = []
    for src in config.get("canvaSources", []):
        if not src.get("enabled", True):
            continue
        if src.get("gallery", "katalog-sop") != gallery_name:
            continue

        src_id = slugify(src.get("id") or src.get("label") or src.get("canvaDesignId"))
        src_dir = os.path.join(base_dir, src_id)
        if not os.path.isdir(src_dir):
            continue

        page_files = [
            f for f in os.listdir(src_dir)
            if os.path.isfile(os.path.join(src_dir, f)) and f.lower().endswith(VALID_EXTENSIONS)
        ]
        page_files.sort()

        category_id = src.get("categoryId") or ""
        category_name = categories_map.get(category_id, category_id or "Umum")
        base_label = src.get("label") or design_titles.get(src_id) or src_id

        for page_idx, fname in enumerate(page_files, 1):
            item_id = f"{src_id}-page-{page_idx}"
            ov = overrides.get(item_id) or {}
            default_name = f"{base_label} #{page_idx}" if len(page_files) > 1 else base_label
            items.append({
                "id": item_id,
                "sourceId": src_id,
                "pageNumber": page_idx,
                "categoryId": category_id,
                "categoryName": category_name,
                "filename": fname,
                "name": (ov.get("name") or "").strip() or default_name,
                "caption": (ov.get("caption") or "").strip(),
                "image": f"{rel_base}/{src_id}/{fname}",
            })

    return items


def build_manifest(config, design_titles):
    psychologists = collect_local_psychologists()
    canva_psychologists = collect_canva_gallery_items(config, "psikolog", design_titles)
    psychologists.extend(canva_psychologists)

    katalog_sop = collect_canva_gallery_items(config, "katalog-sop", design_titles)

    now_iso = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    manifest = {
        "version": 1,
        "lastSyncedAt": now_iso,
        "categories": config.get("categories", []),
        "psychologists": psychologists,
        "katalogSop": katalog_sop,
    }

    os.makedirs(DATA_DIR, exist_ok=True)
    with open(MANIFEST_PATH, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
        f.write("\n")

    print(
        f"[OK] data/manifest.json diperbarui "
        f"({len(psychologists)} psikolog, {len(katalog_sop)} katalog SOP)."
    )


def main():
    manifest_only = "--manifest-only" in sys.argv
    local_env = load_env_file(ENV_PATH)

    if not os.path.exists(CONFIG_PATH):
        raise FileNotFoundError(f"File konfigurasi tidak ditemukan: {CONFIG_PATH}")

    with open(CONFIG_PATH, "r", encoding="utf-8") as f:
        config = json.load(f)

    design_titles = {}
    if manifest_only:
        print("[INFO] Mode --manifest-only: melewati sync Canva API.")
    else:
        design_titles = sync_canva_sources(config, local_env)

    build_manifest(config, design_titles)


if __name__ == "__main__":
    main()
