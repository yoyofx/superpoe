"""Exercise the signed updater with two real Windows preview executables and isolated APPDATA."""

import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
from runpy import run_path
import subprocess
import tempfile
from threading import Thread
from zipfile import ZipFile


APP = Path(__file__).resolve().parent
PACKAGE = run_path(str(APP / "package-windows.py"))
EXE = PACKAGE["EXE"]


def hashes(root):
    result = {}
    for path in root.rglob("*"):
        if path.is_file():
            with path.open("rb") as file:
                result[path.relative_to(root).as_posix()] = hashlib.file_digest(file, "sha256").hexdigest()
    return result


def build(root, env, version):
    subprocess.run(["cargo", "+stable-x86_64-pc-windows-msvc", "build", "--offline", "--locked", "-j", "1",
                    "--manifest-path", str(APP / "Cargo.toml")], cwd=APP, check=True,
                   env=dict(env, SUPERPOE_NSH_UPDATE_TEST_VERSION=version))
    archive = root / f"preview-{version}.zip"
    PACKAGE["create_zip"](archive, for_update=version == "0.1.1",
                          executable=APP / "target" / "debug" / EXE)
    return archive


def main():
    root = Path(tempfile.mkdtemp(prefix="superpoe-nsh-update-"))
    print(f"Windows update evidence: {root}", flush=True)
    data = root / "appdata"
    data.mkdir()
    app = root / "standalone-preview"
    archive_name = "preview-0.1.1.zip"
    key = root / "fixture-private.pem"
    public = subprocess.check_output(["node", "-e", """
        const { generateKeyPairSync } = require('node:crypto');
        const { writeFileSync } = require('node:fs');
        const { publicKey, privateKey } = generateKeyPairSync('ed25519');
        writeFileSync(process.argv[1], privateKey.export({ format: 'pem', type: 'pkcs8' }), { flag: 'wx' });
        process.stdout.write(publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64'));
    """, str(key)], text=True)
    requests = []
    phase = None

    class Feed(BaseHTTPRequestHandler):
        def do_GET(self):
            requests.append((phase, self.path, bool(self.headers.get("Cookie") or self.headers.get("Authorization"))))
            filename = self.path.removeprefix("/windows-preview/")
            if filename not in {"latest.json", "latest.json.sig", archive_name}:
                self.send_error(404)
                return
            content = (root / filename).read_bytes()
            if phase == "bad-signature" and filename == "latest.json.sig":
                content = b"invalid-signature"
            if phase == "bad-download" and filename == archive_name:
                content = bytes([content[0] ^ 1]) + content[1:]
            self.send_response(200)
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)

        def log_message(self, *_):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Feed) as server:
        env = dict(os.environ, CARGO_INCREMENTAL="0", CARGO_TARGET_DIR=str(APP / "target"),
                   SUPERPOE_NSH_UPDATE_URL=f"http://127.0.0.1:{server.server_port}/windows-preview/latest.json",
                   SUPERPOE_NSH_UPDATE_PUBLIC_KEY=public)
        with ZipFile(build(root, env, "0.1.0")) as archive:
            archive.extractall(app)
        new_archive = build(root, env, "0.1.1")
        subprocess.run(["node", str(APP / "sign-windows-update.mjs"), "0.1.1", str(new_archive), str(key), str(root)], check=True)
        key.unlink()

        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            previous = hashes(app)
            profile_hashes = None
            for phase in ("seed", "bad-signature", "bad-download", "locked", "install", "cold"):
                subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(APP / "smoke.ps1"),
                                "-Packaged", "-Exe", str(app / EXE), "-UpdateTest", phase, "-UpdateTestData", str(root)],
                               check=True, timeout=110)
                if phase == "seed":
                    profile_hashes = hashes(data)
                    assert "SuperPoE2 NSH Preview/build-library.v1.json" in profile_hashes
                else:
                    assert hashes(data) == profile_hashes, f"User data changed during {phase}"
                if phase in {"bad-signature", "bad-download", "locked"}:
                    assert hashes(app) == previous, f"The installed preview changed during {phase}"
            with ZipFile(new_archive) as archive:
                expected = {entry.filename.split("/", 1)[1]: hashlib.sha256(archive.read(entry)).hexdigest()
                            for entry in archive.infolist() if not entry.is_dir()}
            assert hashes(app) == expected, "Installed files differ from the signed 0.1.1 package"
            expected_requests = [(step, "/windows-preview/" + file, False)
                                 for step in ("bad-signature", "bad-download", "locked", "install", "cold")
                                 for file in (["latest.json", "latest.json.sig", archive_name]
                                              if step in {"bad-download", "locked", "install"} else ["latest.json", "latest.json.sig"])]
            assert requests == expected_requests, requests
            (root / "verification.json").write_text(json.dumps({"from": "0.1.0", "to": "0.1.1", "userData": profile_hashes,
                                                                 "installedFiles": len(expected), "requests": requests}, indent=2), encoding="utf-8")
            print("PASS bad signature, corrupted download, and locked executable left every installed file unchanged")
            print(f"PASS signed update installed all {len(expected)} files; settings and business files are byte-identical")
        finally:
            server.shutdown()
            worker.join()


if __name__ == "__main__":
    main()
