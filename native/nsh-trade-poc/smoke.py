"""Run after cargo build: python smoke.py [path-to-poc.exe]. Uses only loopback."""

import ctypes
from ctypes import wintypes
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from queue import Empty, Queue
import shutil
import subprocess
import sys
import tempfile
from threading import Thread
import time
from urllib.parse import parse_qs, urlsplit
import uuid

TITLE = "SuperPoE2 · NSH 交易会话 PoC"
NAME = "superpoe_nsh_smoke"
REALMS = ("cn", "global")


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def handle(self):
        try:
            super().handle()
        except ConnectionError:
            pass  # A closing popup can cancel favicon or other incidental requests.

    def do_GET(self):
        parts = urlsplit(self.path)
        page, _, realm = parts.path.lstrip("/").partition("/")
        if page == "blocked":
            self.server.observed.put(("blocked", realm, False))
        if realm not in REALMS or page not in {"start", "popup", "seen"}:
            self.send_error(404)
            return

        cookie = SimpleCookie(self.headers.get("Cookie", "")).get(NAME)
        cookie = cookie.value if cookie else None
        expected = None if self.server.phase == "clear" and realm == "cn" else realm
        self.send_response(200)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "text/html; charset=utf-8")
        if page == "start" and self.server.phase == "seed":
            self.send_header("Set-Cookie", f"{NAME}={realm}; Max-Age=3600; HttpOnly; Secure; Path=/")
        self.end_headers()

        if page == "start":
            self.server.observed.put(("start", realm, cookie == (None if self.server.phase == "seed" else expected)))
            seed = f"localStorage.setItem({json.dumps(NAME)}, {json.dumps(realm)});" if self.server.phase == "seed" else ""
            blocked = f"http://127.0.0.1:{self.server.server_port}/blocked/{realm}"
            body = f"""<!doctype html><title>Smoke {realm}</title><h1>Smoke {realm}</h1>
                <script>{seed}
                window.open({json.dumps(blocked)}, '_blank');
                window.open('/popup/{realm}', '_blank');
                </script>"""
        elif page == "popup":
            self.server.observed.put(("popup", realm, cookie == expected))
            body = f"""<!doctype html><title>Smoke popup {realm}</title><script>
                const data = new URLSearchParams({{
                    opener: String(window.opener !== null),
                    storage: localStorage.getItem({json.dumps(NAME)}) ?? '',
                    httponly: String(!document.cookie.includes({json.dumps(NAME + '=')})),
                }});
                fetch('/seen/{realm}?' + data).finally(() => window.close());
                </script>"""
        else:
            check = parse_qs(parts.query, keep_blank_values=True)
            self.server.observed.put(("seen", realm, check == {
                "opener": ["true"], "storage": [expected or ""], "httponly": ["true"],
            }))
            body = ""
        self.wfile.write(body.encode())


def close_host(proc):
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    enum_callback = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    user32.EnumWindows.argtypes = (enum_callback, wintypes.LPARAM)
    user32.GetWindowThreadProcessId.argtypes = (wintypes.HWND, ctypes.POINTER(wintypes.DWORD))
    user32.GetWindowTextW.argtypes = (wintypes.HWND, wintypes.LPWSTR, ctypes.c_int)
    user32.IsWindowVisible.argtypes = (wintypes.HWND,)
    user32.PostMessageW.argtypes = (wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)
    closed = False

    @enum_callback
    def visit(hwnd, _):
        nonlocal closed
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value == proc.pid and user32.IsWindowVisible(hwnd):
            text = ctypes.create_unicode_buffer(120)
            user32.GetWindowTextW(hwnd, text, len(text))
            if text.value == TITLE:
                closed = bool(user32.PostMessageW(hwnd, 0x0010, 0, 0))  # WM_CLOSE
                return False
        return True

    user32.EnumWindows(visit, 0)
    if not closed or proc.wait(timeout=15) != 0:
        raise RuntimeError("NSH host did not close cleanly")


def run_phase(exe, server, run_id, phase, log):
    args = [str(exe), "--smoke", str(server.server_port), run_id]
    if phase == "clear":
        args.append("--clear-cn")
    server.phase = phase
    server.observed = Queue()
    with log.open("wb") as output:
        proc = subprocess.Popen(args, stdout=output, stderr=subprocess.STDOUT)
        try:
            remaining = {(page, realm) for page in ("start", "popup", "seen") for realm in REALMS}
            deadline = time.monotonic() + 30
            while remaining:
                if proc.poll() is not None:
                    raise RuntimeError(f"{phase}: app exited ({proc.returncode})")
                try:
                    page, realm, passed = server.observed.get(timeout=0.25)
                except Empty:
                    if time.monotonic() >= deadline:
                        raise RuntimeError(f"{phase}: missing {sorted(remaining)}") from None
                    continue
                if not passed:
                    raise RuntimeError(f"{phase}: unexpected browser state at {page}/{realm}")
                remaining.discard((page, realm))
            close_host(proc)
            while not server.observed.empty():
                page, realm, passed = server.observed.get_nowait()
                if not passed:
                    raise RuntimeError(f"{phase}: unexpected browser state at {page}/{realm}")
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()


def main():
    exe = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).parent / "target/debug/superpoe-nsh-trade-poc.exe").resolve(strict=True)
    run_id = uuid.uuid4().hex
    with tempfile.TemporaryDirectory() as temp, ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
        http = Thread(target=server.serve_forever, daemon=True)
        http.start()
        log = Path(temp, "host.log")
        try:
            for phase, result in (
                ("seed", "same-origin HttpOnly cookies and localStorage isolated; same-profile popup kept opener; unlisted popup blocked"),
                ("restart", "both profiles survived clean exit and restart"),
                ("clear", "clearing CN removed its cookie and storage; global unchanged"),
            ):
                run_phase(exe, server, run_id, phase, log)
                print(f"PASS {phase}: {result}", flush=True)
        except RuntimeError:
            print(log.read_text(encoding="utf-8", errors="replace"), file=sys.stderr)
            raise
        finally:
            server.shutdown()
            shutil.rmtree(Path(tempfile.gettempdir(), f"superpoe-nsh-trade-smoke-{run_id}"), ignore_errors=True)


if __name__ == "__main__":
    main()
