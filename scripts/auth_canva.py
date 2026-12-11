"""
Skrip OAuth 2.0 (PKCE) sekali jalan untuk mengambil CANVA_REFRESH_TOKEN awal.

Cara pakai:
1. Salin .env.example menjadi .env lalu isi CANVA_CLIENT_ID dan CANVA_CLIENT_SECRET
   (atau langsung jalankan skrip ini dan masukkan lewat prompt terminal).
2. Pastikan di Canva Developers Portal (https://www.canva.dev/):
   - Redirect URL mencantumkan: http://127.0.0.1:3000/callback
   - Scopes aktif: design:meta:read dan design:content:read
3. Jalankan: python scripts/auth_canva.py
4. Setujui akses di browser -> Refresh Token akan otomatis tersimpan ke .env
   dan siap disalin ke GitHub Repository Secrets.
"""

import base64
import hashlib
import http.server
import json
import os
import secrets
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request
import webbrowser

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENV_PATH = os.path.join(ROOT_DIR, ".env")

CANVA_AUTHORIZE_URL = "https://www.canva.com/api/oauth/authorize"
CANVA_TOKEN_URL = "https://api.canva.com/rest/v1/oauth/token"
DEFAULT_REDIRECT_URI = "http://127.0.0.1:3000/callback"
SCOPES = "design:meta:read design:content:read"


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


def generate_pkce():
    code_verifier = base64.urlsafe_b64encode(secrets.token_bytes(64)).decode("ascii").rstrip("=")
    digest = hashlib.sha256(code_verifier.encode("ascii")).digest()
    code_challenge = base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")
    return code_verifier, code_challenge


def exchange_code_for_tokens(client_id, client_secret, code, code_verifier, redirect_uri):
    basic_auth = base64.b64encode(f"{client_id}:{client_secret}".encode("utf-8")).decode("ascii")
    payload = urllib.parse.urlencode({
        "grant_type": "authorization_code",
        "code": code,
        "code_verifier": code_verifier,
        "redirect_uri": redirect_uri,
    }).encode("utf-8")

    req = urllib.request.Request(
        CANVA_TOKEN_URL,
        data=payload,
        method="POST",
        headers={
            "Authorization": f"Basic {basic_auth}",
            "Content-Type": "application/x-www-form-urlencoded",
        },
    )

    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        body = err.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {err.code} dari Canva Token API: {body}") from err


def main():
    print("=" * 64)
    print("  Canva Connect OAuth 2.0 (PKCE) — Setup Refresh Token Awal")
    print("=" * 64)

    env_values = load_env_file(ENV_PATH)

    client_id = (os.environ.get("CANVA_CLIENT_ID") or env_values.get("CANVA_CLIENT_ID") or "").strip()
    client_secret = (os.environ.get("CANVA_CLIENT_SECRET") or env_values.get("CANVA_CLIENT_SECRET") or "").strip()
    redirect_uri = (
        os.environ.get("CANVA_REDIRECT_URI")
        or env_values.get("CANVA_REDIRECT_URI")
        or DEFAULT_REDIRECT_URI
    ).strip()

    if not client_id or client_id.startswith("isi_"):
        client_id = input("Masukkan CANVA_CLIENT_ID: ").strip()
    if not client_secret or client_secret.startswith("isi_"):
        client_secret = input("Masukkan CANVA_CLIENT_SECRET: ").strip()

    if not client_id or not client_secret:
        print("\n[ERROR] CANVA_CLIENT_ID dan CANVA_CLIENT_SECRET wajib diisi.")
        sys.exit(1)

    parsed_redirect = urllib.parse.urlparse(redirect_uri)
    host = parsed_redirect.hostname or "127.0.0.1"
    port = parsed_redirect.port or 3000
    callback_path = parsed_redirect.path or "/callback"

    code_verifier, code_challenge = generate_pkce()
    state = secrets.token_urlsafe(32)

    auth_params = urllib.parse.urlencode({
        "response_type": "code",
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "scope": SCOPES,
        "state": state,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
    })
    authorize_url = f"{CANVA_AUTHORIZE_URL}?{auth_params}"

    use_manual = "--manual" in sys.argv
    if not use_manual:
        print("\nPilih mode otorisasi:")
        print("  1. Browser di laptop ini (otomatis)")
        print("  2. Browser di laptop/HP lain (copy-paste URL callback)")
        choice = input("Pilih [1/2] (default 1): ").strip()
        if choice == "2":
            use_manual = True

    result = {"code": None, "error": None}

    if use_manual:
        print("\n" + "-" * 64)
        print("MODE LINTAS LAPTOP / MANUAL:")
        print("1. Kirim & buka URL ini di laptop yang login Canva Pro:\n")
        print(authorize_url)
        print("\n2. Klik 'Allow / Izinkan' di Canva.")
        print("3. Browser akan mengarah ke http://127.0.0.1:3000/callback?code=...&state=...")
        print("   (Wajar jika muncul 'This site can't be reached' — abaikan saja!)")
        print("4. Salin SELURUH URL dari address bar browser tersebut, lalu tempel di bawah ini.")
        print("-" * 64)

        pasted_url = input("\nTempel URL callback di sini: ").strip()
        parsed_cb = urllib.parse.urlparse(pasted_url)
        qs = urllib.parse.parse_qs(parsed_cb.query)
        returned_state = (qs.get("state") or [""])[0]
        if returned_state != state:
            print("\n[ERROR] State OAuth tidak cocok. Pastikan Anda menyalin URL dari sesi ini.")
            sys.exit(1)
        if "error" in qs:
            err_desc = (qs.get("error_description") or qs.get("error") or ["Dibatalkan"])[0]
            print(f"\n[ERROR] Otorisasi ditolak: {err_desc}")
            sys.exit(1)
        code = (qs.get("code") or [""])[0]
        if not code:
            print("\n[ERROR] Parameter 'code' tidak ditemukan di URL yang ditempel.")
            sys.exit(1)
        result["code"] = code
    else:
        done_event = threading.Event()

        class CallbackHandler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                parsed = urllib.parse.urlparse(self.path)
                if parsed.path != callback_path:
                    self.send_response(404)
                    self.end_headers()
                    return

                qs = urllib.parse.parse_qs(parsed.query)
                returned_state = (qs.get("state") or [""])[0]
                if returned_state != state:
                    result["error"] = "State OAuth tidak cocok (kemungkinan sesi kadaluarsa)."
                    self._send_html(400, "Otorisasi Gagal", result["error"])
                    done_event.set()
                    return

                if "error" in qs:
                    err_desc = (qs.get("error_description") or qs.get("error") or ["Dibatalkan"])[0]
                    result["error"] = err_desc
                    self._send_html(400, "Otorisasi Ditolak", err_desc)
                    done_event.set()
                    return

                code = (qs.get("code") or [""])[0]
                if not code:
                    result["error"] = "Parameter 'code' tidak ditemukan pada callback."
                    self._send_html(400, "Otorisasi Gagal", result["error"])
                    done_event.set()
                    return

                result["code"] = code
                self._send_html(
                    200,
                    "Berhasil Terhubung ke Canva!",
                    "Kode otorisasi berhasil diterima. Silakan tutup tab ini dan kembali ke terminal.",
                )
                done_event.set()

            def _send_html(self, status, title, message):
                body = f"""<!DOCTYPE html>
<html lang="id"><head><meta charset="utf-8"><title>{title}</title>
<style>body{{font-family:system-ui,sans-serif;max-width:520px;margin:64px auto;padding:24px;line-height:1.6}}
h1{{margin:0 0 12px}}</style></head>
<body><h1>{title}</h1><p>{message}</p></body></html>""".encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Connection", "close")
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, format, *args):
                pass

        class ReusableThreadingHTTPServer(http.server.ThreadingHTTPServer):
            allow_reuse_address = True
            daemon_threads = True

        try:
            server = ReusableThreadingHTTPServer((host, port), CallbackHandler)
        except OSError as err:
            print(f"\n[ERROR] Gagal membuka {host}:{port} ({err}).")
            print("Pastikan tidak ada aplikasi lain (seperti serve.py) yang sedang memakai port tersebut.")
            sys.exit(1)

        server_thread = threading.Thread(target=server.serve_forever, daemon=True)
        server_thread.start()

        print(f"\n1. Server callback lokal aktif di: {redirect_uri}")
        print("2. Membuka halaman otorisasi Canva di browser...")
        print("   (Catatan Windows: jangan biarkan teks ter-blok/select di terminal agar skrip tidak ter-pause.)")
        print(f"\nJika browser tidak terbuka otomatis, buka URL ini secara manual:\n{authorize_url}\n")

        try:
            webbrowser.open(authorize_url)
        except Exception:
            pass

        print("Menunggu persetujuan Anda di halaman Canva...")
        try:
            while not done_event.wait(timeout=0.5):
                pass
        except KeyboardInterrupt:
            server.shutdown()
            server.server_close()
            print("\nDibatalkan oleh pengguna.")
            sys.exit(1)

        server.shutdown()
        server.server_close()

    if result["error"]:
        print(f"\n[ERROR] Otorisasi Canva gagal: {result['error']}")
        sys.exit(1)

    print("Kode otorisasi diterima. Menukar dengan Access & Refresh Token...")
    token_data = exchange_code_for_tokens(
        client_id=client_id,
        client_secret=client_secret,
        code=result["code"],
        code_verifier=code_verifier,
        redirect_uri=redirect_uri,
    )

    refresh_token = token_data.get("refresh_token")
    if not refresh_token:
        print("\n[ERROR] Canva tidak mengembalikan refresh_token.")
        print("Respons:", json.dumps(token_data, indent=2))
        sys.exit(1)

    upsert_env_file(ENV_PATH, {
        "CANVA_CLIENT_ID": client_id,
        "CANVA_CLIENT_SECRET": client_secret,
        "CANVA_REDIRECT_URI": redirect_uri,
        "CANVA_REFRESH_TOKEN": refresh_token,
    })

    print("\n" + "=" * 64)
    print("  [SUKSES] Koneksi Canva Pro Berhasil!")
    print("=" * 64)
    print(f"Token telah disimpan secara lokal di: {ENV_PATH}")
    print("\nLangkah selanjutnya — masukkan 4 Secrets ini ke GitHub Repo:")
    print("  GitHub Repo -> Settings -> Secrets and variables -> Actions -> New repository secret")
    print("  1. CANVA_CLIENT_ID      = (Client ID Canva Anda)")
    print("  2. CANVA_CLIENT_SECRET  = (Client Secret Canva Anda)")
    print("  3. CANVA_REFRESH_TOKEN  = (salin dari file .env lokal)")
    print("  4. GH_PAT_SYNC          = (Fine-grained PAT GitHub Anda)")
    print("=" * 64)


if __name__ == "__main__":
    main()
