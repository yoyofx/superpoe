"""Run the Windows native character import against an isolated loopback API."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
import tempfile
from threading import Thread

APP = Path(__file__).resolve().parent
REPO = APP.parent.parent
API = "/poe2/api/profile/characters/fixture-0001/fixture-league/"
CHARACTER = "%E7%8C%8E%E4%BA%BA"


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        self.server.requests.append(self.path)
        if self.headers.get("Cookie") or self.headers.get("Authorization"):
            self.server.credentials = True
        if self.path == API + "redirect/model/0":
            self.send_response(302)
            self.send_header("Location", API + "unexpected/model/0")
            self.end_headers()
            return
        if self.path == API + CHARACTER + "/model/0":
            model = {"name": "Fixture Ninja build", "pathOfBuildingExport": self.server.code}
        elif self.path == API + "missing/model/0":
            model = {"name": "Must not replace active build"}
        elif self.path == API + "broken/model/0":
            model = {"name": "Must not replace active build", "pathOfBuildingExport": "eNrt_test-code"}
        else:
            self.send_error(404)
            return
        body = json.dumps({"type": "found", "charModel": model}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Set-Cookie", "poe_ninja_fixture=do-not-send; Path=/")
        self.end_headers()
        self.wfile.write(body)


def main():
    root = Path(tempfile.mkdtemp(prefix="superpoe-nsh-poe-ninja-"))
    print(f"poe.ninja smoke evidence: {root}", flush=True)
    subprocess.run(["node", "--import", "tsx", str(APP / "smoke-fixtures.ts"), "prepare", str(root)], cwd=REPO,
                   check=True, timeout=90)
    with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
        server.code = (root / "fixture.code").read_text(encoding="utf-8")
        server.requests = []
        server.credentials = False
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(APP / "smoke.ps1"),
                            "-PoeNinjaTestPort", str(server.server_port), "-PoeNinjaTestData", str(root)],
                           cwd=REPO, check=True, timeout=130)
        finally:
            server.shutdown()
            worker.join()
    assert server.requests == [API + name + "/model/0" for name in (CHARACTER, "missing", "broken", "redirect")], server.requests
    assert not server.credentials
    profile = json.loads((root / "SuperPoE2 NSH Preview/build-library.v1.json").read_bytes())
    build, = profile["builds"]
    assert build["metadata"]["source"] == "poe-ninja"
    assert build["metadata"]["sourceUrl"] == f"https://poe.ninja/poe2/profile/fixture-0001/fixture-league/character/{CHARACTER}"
    print("PASS fixed API requests: Unicode segment preserved, no redirects or credentials; saved source URL stripped mirror, query and fragment.")


if __name__ == "__main__":
    main()
