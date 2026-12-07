"""Exercise the native NeverSink picker against isolated Windows loopback sources."""

from collections import Counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
import tempfile
from threading import Lock, Thread
from time import sleep
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent
REPO = "NeverSinkDev/NeverSink-Filter-for-PoE2"
PREFIX = "NeverSink's filter 2 - "
TIERS = ("0-SOFT", "1-REGULAR", "2-SEMI-STRICT", "3-STRICT", "4-VERY-STRICT", "5-UBER-STRICT", "6-UBER-PLUS-STRICT")
CONTENTS = f"/api.github.com/repos/{REPO}/contents?ref=main"
RELEASE = f"/api.github.com/repos/{REPO}/releases/latest"
FLAT = f"/data.jsdelivr.com/v1/package/gh/{REPO}@main/flat"
PROXIES = ("/gh-proxy.com/https:/", "/github.boki.moe/https:/")
CATALOG_ROUTES = {route for direct in (CONTENTS, RELEASE, FLAT) for route in (direct, *(p + direct for p in PROXIES))}
BODY = b'\xef\xbb\xbf# NeverSink v0.10.3 - verified loopback\r\nShow\r\n    BaseType == "Gold Ring"\r\n    SetFontSize 41\r\n\r\nShow\r\n'
HTML = b"<!doctype html><html><body>Proxy error returned as HTTP 200</body></html>"


def download_routes(tier):
    filename = quote(f"{PREFIX}{tier}.filter", safe="")
    raw = f"/raw.githubusercontent.com/{REPO}/main/{filename}"
    cdn = f"/cdn.jsdelivr.net/gh/{REPO}@main/{filename}"
    return raw, cdn, *(proxy + raw for proxy in PROXIES)


INVALID = dict(zip(download_routes(TIERS[1]), (
    HTML,
    b"# An upstream notice with no filter blocks\r\n",
    b'Show\nImport "unsafe-dependency.filter"\n',
    b"# A filter containing an invalid UTF-8 byte\nShow\n\xff\n",
)))
RAW, CDN, *MIRROR = download_routes(TIERS[2])
CATALOG_STAGES = ("offline", "cdn", "github", "stale")


class NeverSinkServer(ThreadingHTTPServer):
    request_queue_size = 32


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        stage = (self.server.root / "neversink-stage.txt").read_text(encoding="ascii")
        status, body, kind = self.response(stage)
        with self.server.lock:
            self.server.requests[stage, self.path, status] += 1
            total = sum(count for (name, _, _), count in self.server.requests.items() if name == stage)
            if total == (len(CATALOG_ROUTES) if stage in CATALOG_STAGES else 4):
                (self.server.root / f"neversink-{stage}.ready").touch()
        if self.path == CDN and status == 200:
            sleep(0.18)  # The faster HTML response must lose to the verified filter.
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Set-Cookie", "neversink_fixture=not-for-reuse; Path=/")
        self.end_headers()
        self.wfile.write(body)

    def response(self, stage):
        if any(self.headers.get(name) for name in ("Cookie", "Authorization")):
            return 400, b"unexpected credentials", "text/plain"
        if stage in CATALOG_STAGES and self.path in CATALOG_ROUTES:
            if stage == "cdn" and self.path == FLAT:
                files = [{"name": f"/{PREFIX}{tier}.filter"} for tier in reversed(TIERS)]
                files.append({"name": "/styles/nested.filter"})
                return 200, json.dumps({"files": files}).encode(), "application/json"
            if stage == "github" and self.path == RELEASE:
                return 200, b'{"tag_name":"fixture-v1"}', "application/json"
            if stage == "github" and self.path == CONTENTS:
                files = [{"type": "file", "name": f"{PREFIX}{tier}.filter", "path": f"{PREFIX}{tier}.filter"}
                         for tier in reversed(TIERS)]
                files.extend([
                    {"type": "file", "name": f"{PREFIX}9-EXTRA.filter", "path": f"{PREFIX}9-EXTRA.filter"},
                    {"type": "file", "name": "nested.filter", "path": "styles/nested.filter"},
                    {"type": "file", "name": "README.md", "path": "README.md"},
                ])
                return 200, json.dumps(files).encode(), "application/json"
            return 503, b"catalog unavailable", "text/plain"
        if stage == "invalid" and self.path in INVALID:
            return 200, INVALID[self.path], "text/plain"
        if stage in ("valid", "repeat") and self.path in (RAW, CDN, *MIRROR):
            if self.path == CDN:
                return 200, BODY, "text/plain; charset=utf-8"
            if self.path == RAW:
                return 200, HTML, "text/html"
            return 503, b"mirror unavailable", "text/plain"
        return 400, b"unexpected route or stage", "text/plain"


def main():
    root = Path(tempfile.mkdtemp(prefix="superpoe-nsh-neversink-"))
    (root / "neversink-fixture.filter").write_bytes(BODY)
    with NeverSinkServer(("127.0.0.1", 0), Fixture) as server:
        server.root = root
        server.lock = Lock()
        server.requests = Counter()
        listener = Thread(target=server.serve_forever, daemon=True)
        listener.start()
        try:
            subprocess.run([
                "powershell.exe", "-NoProfile", "-Sta", "-ExecutionPolicy", "Bypass", "-File", str(ROOT / "smoke.ps1"),
                "-NeverSinkTestPort", str(server.server_port), "-NeverSinkTestData", str(root),
            ], check=True, timeout=120)
        finally:
            server.shutdown()
            listener.join()
            evidence = [{"stage": stage, "path": path, "status": status, "count": count}
                        for (stage, path, status), count in sorted(server.requests.items())]
            (root / "neversink-requests.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
            print(f"NeverSink evidence: {root}", flush=True)

        expected = Counter()
        for stage in CATALOG_STAGES:
            for route in CATALOG_ROUTES:
                success = (stage == "github" and route in (CONTENTS, RELEASE)) or (stage == "cdn" and route == FLAT)
                expected[stage, route, 200 if success else 503] = 1
        for route in INVALID:
            expected["invalid", route, 200] = 1
        for stage in ("valid", "repeat"):
            expected[stage, RAW, 200] = expected[stage, CDN, 200] = 1
            for route in MIRROR:
                expected[stage, route, 503] = 1
        if server.requests != expected:
            raise RuntimeError(f"Unexpected NeverSink requests: extra {server.requests - expected}, missing {expected - server.requests}")
        print("PASS NeverSink loopback: seven tiers, fresh/stale/built-in catalogs, four invalid bodies rejected, encoded filename, verified CDN fallback and identical redownload.")


if __name__ == "__main__":
    main()
