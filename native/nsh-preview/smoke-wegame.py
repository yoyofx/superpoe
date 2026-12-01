"""Run Windows WeGame import against the two PoE2DB endpoints on loopback."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
import tempfile
from threading import Thread

APP = Path(__file__).resolve().parent
REPO = APP.parent.parent
CONVERT = "/api/requestShareCode?share_code="
BUILD = "/cn/qq_build?name="


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        self.server.requests.append(self.path)
        if self.headers.get("Cookie") or self.headers.get("Authorization"):
            self.server.credentials = True
        locations = {
            CONVERT + "A" * 64: "qq_build?name=fixture+build&token=discard#not-sent",
            CONVERT + "B" * 64: "https://elsewhere.test/cn/qq_build?name=fixture",
            CONVERT + "C" * 64: "https://poe2db.tw/cn/qq_build?name=missing",
        }
        if self.path in locations:
            content, mime = json.dumps({"code": 200, "location": locations[self.path]}), "application/json"
        elif self.path == BUILD + "fixture+build":
            content = f"<input readonly value='{self.server.code}' class=form-control id=pobCode>"
            mime = "text/html"
        elif self.path == BUILD + "missing":
            content = f'<script type="text/plain"><input id="pobCode" value="{self.server.code}"></script>'
            mime = "text/html"
        else:
            self.send_error(404)
            return
        body = content.encode()
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Set-Cookie", "wegame_fixture=do-not-send; Path=/")
        self.end_headers()
        self.wfile.write(body)


def main():
    root = Path(tempfile.mkdtemp(prefix="superpoe-nsh-wegame-"))
    print(f"WeGame smoke evidence: {root}", flush=True)
    subprocess.run(["node", "--import", "tsx", str(APP / "smoke-fixtures.ts"), "prepare", str(root)], cwd=REPO,
                   check=True, timeout=90)
    with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
        server.code = (root / "fixture.code").read_text(encoding="utf-8").strip()
        server.requests = []
        server.credentials = False
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(APP / "smoke.ps1"),
                            "-WeGameTestPort", str(server.server_port), "-WeGameTestData", str(root)],
                           cwd=REPO, check=True, timeout=150)
        finally:
            server.shutdown()
            worker.join()
    expected = [CONVERT + "A" * 64, BUILD + "fixture+build", CONVERT + "B" * 64, CONVERT + "C" * 64, BUILD + "missing"]
    assert server.requests == expected, server.requests
    assert not server.credentials
    profile = json.loads((root / "SuperPoE2 NSH Preview/build-library.v1.json").read_bytes())
    build, = profile["builds"]
    exported = json.loads((root / "wegame.spoe").read_bytes())
    assert build["metadata"]["sourceUrl"] == exported["data"]["metadata"]["sourceUrl"]
    subprocess.run(["node", "--import", "tsx", str(APP / "smoke-fixtures.ts"), "wegame-verify", str(root)], cwd=REPO,
                   check=True, timeout=30)
    (root / "verification.json").write_text(json.dumps({"fixedRequests": expected, "sentCredentials": False,
        "savedSource": build["metadata"]["sourceUrl"], "realm": build["metadata"]["realm"]}, indent=2), encoding="utf-8")
    print("PASS exact PoE2DB requests, no credentials, foreign build location rejected, and script text not mistaken for a build field.")


if __name__ == "__main__":
    main()
