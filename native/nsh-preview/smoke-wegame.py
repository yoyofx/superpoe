"""Run Windows WeGame import, selective update or assistant preview against PoE2DB on loopback."""

from argparse import ArgumentParser
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
import tempfile
from threading import Thread
from time import sleep

APP = Path(__file__).resolve().parent
REPO = APP.parent.parent
CONVERT = "/api/requestShareCode?share_code="
BUILD = "/cn/qq_build?name="


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        delayed = False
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
            code = self.server.code
            if self.server.update:
                self.server.build_reads += 1
                read = self.server.build_reads
                if read == 2:
                    delayed = True
                    sleep(1.5)  # Let the window leave this preview before its response arrives.
                if read == 4:
                    code = self.server.merged_code
            content = f"<input readonly value='{code}' class=form-control id=pobCode>"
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
        if delayed:
            (self.server.root / "late-response.ok").touch()


def main():
    parser = ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--update", action="store_true", help="verify selective refresh instead of initial import")
    mode.add_argument("--assistant-preview", action="store_true", help="verify the assistant handoff to the read-only preview")
    options = parser.parse_args()
    update = options.update or options.assistant_preview
    root = Path(tempfile.mkdtemp(prefix="superpoe-nsh-wegame-"))
    print(f"WeGame smoke evidence: {root}", flush=True)
    prepare = "wegame-update-prepare" if update else "prepare"
    subprocess.run(["node", "--import", "tsx", str(APP / "smoke-fixtures.ts"), prepare, str(root)], cwd=REPO,
                   check=True, timeout=90)
    with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
        server.root = root
        server.update = update
        server.build_reads = 0
        server.code = (root / ("update-remote.code" if update else "fixture.code")).read_text(encoding="utf-8").strip()
        if update:
            server.merged_code = (root / "update-merged.code").read_text(encoding="utf-8").strip()
        server.requests = []
        server.credentials = False
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            args = ["powershell.exe", "-NoProfile", "-Sta", "-ExecutionPolicy", "Bypass", "-File", str(APP / "smoke.ps1"),
                    "-WeGameTestPort", str(server.server_port), "-WeGameTestData", str(root)]
            if options.assistant_preview:
                args.append("-AgentBuildUpdatePreviewTest")
            elif update:
                args.append("-WeGameUpdateTest")
            subprocess.run(args,
                           cwd=REPO, check=True, timeout=150)
        finally:
            server.shutdown()
            worker.join()
    stored_source = [CONVERT + "A" * 64, BUILD + "fixture+build"]
    expected = stored_source if options.assistant_preview else stored_source * 4 if update else [
        CONVERT + "A" * 64, BUILD + "fixture+build", CONVERT + "B" * 64, CONVERT + "C" * 64, BUILD + "missing"]
    assert server.requests == expected, server.requests
    assert not server.credentials
    if options.assistant_preview:
        window = json.loads((root / "agent-update-window.json").read_text(encoding="utf-8-sig"))
        xml = json.loads((root / "agent-update-xml.json").read_bytes())
        evidence = {**window, **xml, "requests": server.requests, "sentCredentials": False,
                    "originalFileSha256": sha256((root / "update-base.spoe").read_bytes()).hexdigest(),
                    "librarySha256": sha256((root / "SuperPoE2 NSH Preview/build-library.v1.json").read_bytes()).hexdigest()}
        (root / "agent-build-update-preview-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
        print("PASS assistant preview fetched the stored WeGame source once; verified read-only preview evidence.")
        return
    if update:
        print("PASS four checks used the stored WeGame link and fixed PoE2DB paths; no credentials sent.")
        return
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
