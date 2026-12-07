"""Run Windows native character import or assistant update preview against loopback."""

from argparse import ArgumentParser
from contextlib import contextmanager
from hashlib import sha256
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
SOURCE = f"https://poe.ninja/poe2/profile/fixture-0001/fixture-league/character/{CHARACTER}"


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


@contextmanager
def serve_fixture(code):
    with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
        server.code = code
        server.requests = []
        server.credentials = False
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            yield server
        finally:
            server.shutdown()
            worker.join()


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--assistant-preview", action="store_true", help="check the current saved character without applying updates")
    assistant_preview = parser.parse_args().assistant_preview
    root = Path(tempfile.mkdtemp(prefix="superpoe-nsh-poe-ninja-"))
    print(f"poe.ninja smoke evidence: {root}", flush=True)
    prepare = "poe-ninja-update-prepare" if assistant_preview else "prepare"
    subprocess.run(["node", "--import", "tsx", str(APP / "smoke-fixtures.ts"), prepare, str(root)], cwd=REPO,
                   check=True, timeout=90)
    code = (root / ("update-remote.code" if assistant_preview else "fixture.code")).read_text(encoding="utf-8")
    with serve_fixture(code) as server:
        args = ["powershell.exe", "-NoProfile", "-Sta", "-ExecutionPolicy", "Bypass", "-File", str(APP / "smoke.ps1"),
                "-PoeNinjaTestPort", str(server.server_port), "-PoeNinjaTestData", str(root)]
        if assistant_preview:
            args.append("-AgentBuildUpdatePreviewTest")
        subprocess.run(args, cwd=REPO, check=True, timeout=130)
    assert not server.credentials
    profile_bytes = (root / "SuperPoE2 NSH Preview/build-library.v1.json").read_bytes()
    profile = json.loads(profile_bytes)
    if assistant_preview:
        window = json.loads((root / "agent-update-window.json").read_text(encoding="utf-8-sig"))
        evidence = {**window, **verify_assistant_preview(root, profile_bytes, server.requests, server.credentials)}
        (root / "agent-build-update-preview-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
        print("PASS assistant preview requested only the current stored poe.ninja character model; no credentials sent.")
        return
    assert server.requests == [API + name + "/model/0" for name in (CHARACTER, "missing", "broken", "redirect")], server.requests
    build, = profile["builds"]
    assert build["metadata"]["source"] == "poe-ninja"
    assert build["metadata"]["sourceUrl"] == SOURCE
    print("PASS fixed API requests: Unicode segment preserved, no redirects or credentials; saved source URL stripped mirror, query and fragment.")


def verify_assistant_preview(root, profile_bytes, requests, credentials):
    if credentials or requests != [API + CHARACTER + "/model/0"]:
        raise RuntimeError(f"Expected one credential-free request for the saved character, got: {requests}")
    builds = {build["id"]: build["metadata"] for build in json.loads(profile_bytes)["builds"]}
    if (set(builds) != {"update-base", "update-unrelated"} or builds["update-base"]["sourceUrl"] != SOURCE
            or builds["update-unrelated"]["sourceUrl"] != SOURCE.rsplit("/", 1)[0] + "/other-character"):
        raise RuntimeError("The isolated profile does not contain both expected saved character sources")
    xml = json.loads((root / "agent-update-xml.json").read_bytes())
    if xml["sourceUrl"] != SOURCE:
        raise RuntimeError("The exported active build did not retain the expected character source")
    return {**xml, "requests": requests, "sentCredentials": False,
            "librarySha256": sha256(profile_bytes).hexdigest(),
            "originalFileSha256": sha256((root / "update-base.spoe").read_bytes()).hexdigest()}


if __name__ == "__main__":
    main()
