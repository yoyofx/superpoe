"""Exercise the signed updater with two real Windows preview executables and isolated APPDATA."""

from argparse import ArgumentParser
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
from runpy import run_path
import subprocess
import tempfile
from threading import Thread
from time import time_ns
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


def signing_key(key):
    return subprocess.check_output(["node", "-e", """
        const { generateKeyPairSync } = require('node:crypto');
        const { writeFileSync } = require('node:fs');
        const { publicKey, privateKey } = generateKeyPairSync('ed25519');
        writeFileSync(process.argv[1], privateKey.export({ format: 'pem', type: 'pkcs8' }), { flag: 'wx' });
        process.stdout.write(publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64'));
    """, str(key)], text=True)


def check_channels(root, data, app):
    release_key = root / "release-private.pem"
    dev_key = root / "dev-private.pem"
    releases = root / "release"
    developments = root / "dev"
    wrong_signer = root / "wrong-signer"
    for folder in (releases, developments, wrong_signer):
        folder.mkdir()
    phase = None
    requests = []

    class ChannelFeed(BaseHTTPRequestHandler):
        def do_GET(self):
            channel = self.server.channel
            file = self.path.removeprefix(f"/{channel}/")
            has_credentials = bool(self.headers.get("Cookie") or self.headers.get("Authorization"))
            wrong = (phase == "channel-cold" and channel == "dev" and file == "latest.json.sig"
                     and not any(r["wrongSigner"] for r in requests))
            requests.append(dict(phase=phase, channel=channel, path=self.path, credentials=has_credentials,
                                 wrongSigner=wrong, timeMs=time_ns() // 1_000_000))
            if file not in {"latest.json", "latest.json.sig"} or has_credentials:
                self.send_error(404)
                return
            feed = wrong_signer if wrong else (releases if channel == "release" else developments)
            body = (feed / file).read_bytes()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), ChannelFeed) as release_server, \
            ThreadingHTTPServer(("127.0.0.1", 0), ChannelFeed) as dev_server:
        release_server.channel = "release"
        dev_server.channel = "dev"
        release_public, dev_public = signing_key(release_key), signing_key(dev_key)
        assert release_public != dev_public, "Both channels must use independent fixture signers"
        env = dict(os.environ, CARGO_TARGET_DIR=str(APP / "target"),
                   SUPERPOE_NSH_UPDATE_URL=f"http://127.0.0.1:{release_server.server_port}/release/latest.json",
                   SUPERPOE_NSH_UPDATE_PUBLIC_KEY=release_public,
                   SUPERPOE_NSH_UPDATE_DEV_URL=f"http://127.0.0.1:{dev_server.server_port}/dev/latest.json",
                   SUPERPOE_NSH_UPDATE_DEV_PUBLIC_KEY=dev_public)
        try:
            with ZipFile(build(root, env, "0.1.0")) as archive:
                archive.extractall(app)
            candidate = root / "preview-update-fixture.zip"
            PACKAGE["create_zip"](candidate, for_update=True, executable=app / EXE)
            for folder, version, key in ((releases, "0.1.1", release_key), (developments, "0.1.2-dev.1", dev_key),
                                         (wrong_signer, "0.1.2-dev.1", release_key)):
                subprocess.run(["node", str(APP / "sign-windows-update.mjs"), version, str(candidate), str(key), str(folder)], check=True)
        finally:
            release_key.unlink(missing_ok=True)
            dev_key.unlink(missing_ok=True)
        assert (wrong_signer / "latest.json").read_bytes() == (developments / "latest.json").read_bytes()
        assert (wrong_signer / "latest.json.sig").read_bytes() != (developments / "latest.json.sig").read_bytes()

        servers = (release_server, dev_server)
        workers = [Thread(target=server.serve_forever, daemon=True) for server in servers]
        for worker in workers:
            worker.start()
        try:
            before_app = hashes(app)
            channel_file = "SuperPoE2 NSH Preview/preview-update-channel.v1.json"
            for phase in ("channel-seed", "channel-cold"):
                subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(APP / "smoke.ps1"),
                                "-Packaged", "-Exe", str(app / EXE), "-UpdateTest", phase, "-UpdateTestData", str(root)],
                               check=True, timeout=130)
                after = hashes(data)
                if phase == "channel-seed":
                    before_profile = after
                    assert channel_file in before_profile
                else:
                    assert before_profile.pop(channel_file) != after.pop(channel_file), "Changing the selected channel did not persist"
                    assert before_profile == after, "Channel changes rewrote other profile files"
            assert hashes(app) == before_app, "Selecting or checking a channel changed the installed preview"
        finally:
            for server in servers:
                server.shutdown()
            for worker in workers:
                worker.join()
            (root / "channel-requests.json").write_text(json.dumps(requests, indent=2), encoding="utf-8")

        checks = [("channel-seed", "release", False), ("channel-seed", "dev", False),
                  ("channel-cold", "dev", True), ("channel-cold", "dev", False), ("channel-cold", "release", False)]
        expected = [(step, channel, f"/{channel}/{file}", False, wrong and file.endswith(".sig"))
                    for step, channel, wrong in checks for file in ("latest.json", "latest.json.sig")]
        assert [(r["phase"], r["channel"], r["path"], r["credentials"], r["wrongSigner"]) for r in requests] == expected, requests
        seed = json.loads((root / "channel-seed.json").read_text(encoding="utf-8-sig"))
        cold = json.loads((root / "channel-cold.json").read_text(encoding="utf-8-sig"))
        delay = requests[4]["timeMs"] - cold["openedAtMs"]
        assert 59_500 <= delay <= 80_000, delay
        assert requests[5]["timeMs"] <= cold["wrongSignerRejectedAtMs"] <= requests[6]["timeMs"], cold
        (root / "update-channels-verification.json").write_text(json.dumps({
            "runtime": "Windows native UI", "independentEd25519Keys": True,
            "releasePort": release_server.server_port, "developmentPort": dev_server.server_port,
            "seed": seed, "cold": cold, "automaticDevelopmentDelayMs": delay, "requests": requests,
            "installedFilesUnchanged": True, "otherProfileFilesUnchanged": True, "downloadedArchives": 0,
        }, indent=2), encoding="utf-8")
        print(f"PASS independent release and development signatures; restored Development checked at {delay} ms, without contacting Release")


def main():
    parser = ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--interval", action="store_true", help="verify the saved automatic interval with a local signed feed, without installing")
    mode.add_argument("--channels", action="store_true", help="verify persisted channel selection with two independent signed feeds")
    options = parser.parse_args()
    interval = options.interval
    root = Path(tempfile.mkdtemp(prefix="superpoe-nsh-update-"))
    print(f"Windows update evidence: {root}", flush=True)
    data = root / "appdata"
    data.mkdir()
    app = root / "standalone-preview"
    if options.channels:
        check_channels(root, data, app)
        return
    archive_name = "preview-0.1.1.zip"
    key = root / "fixture-private.pem"
    public = signing_key(key)
    requests = []
    request_times = []
    phase = None

    class Feed(BaseHTTPRequestHandler):
        def do_GET(self):
            requests.append((phase, self.path, bool(self.headers.get("Cookie") or self.headers.get("Authorization"))))
            request_times.append(time_ns() // 1_000_000)
            filename = self.path.removeprefix("/windows-preview/")
            if filename not in {"latest.json", "latest.json.sig", archive_name}:
                self.send_error(404)
                return
            content = (root / filename).read_bytes()
            first_automatic_signature = phase == "interval-cold" and requests.count((phase, self.path, False)) == 1
            if (phase == "bad-signature" or first_automatic_signature) and filename == "latest.json.sig":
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
                   SUPERPOE_NSH_UPDATE_PUBLIC_KEY=public,
                   SUPERPOE_NSH_UPDATE_DEV_URL="", SUPERPOE_NSH_UPDATE_DEV_PUBLIC_KEY="")
        with ZipFile(build(root, env, "0.1.0")) as archive:
            archive.extractall(app)
        if interval:
            # Check-only fixture: sign a correctly packaged asset without building or installing a second executable.
            new_archive = root / archive_name
            PACKAGE["create_zip"](new_archive, for_update=True, executable=APP / "target" / "debug" / EXE)
        else:
            new_archive = build(root, env, "0.1.1")
        subprocess.run(["node", str(APP / "sign-windows-update.mjs"), "0.1.1", str(new_archive), str(key), str(root)], check=True)
        key.unlink()

        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            previous = hashes(app)
            if interval:
                for phase in ("interval-seed", "interval-cold"):
                    subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(APP / "smoke.ps1"),
                                    "-Packaged", "-Exe", str(app / EXE), "-UpdateTest", phase, "-UpdateTestData", str(root)],
                                   check=True, timeout=190)
                    if phase == "interval-seed":
                        before = hashes(data)
                        assert "SuperPoE2 NSH Preview/preview-update-preferences.v1.json" in before
                    else:
                        assert hashes(data) == before, "Cold automatic checks changed user files"
                assert hashes(app) == previous, "Automatic checks changed the installed preview"
                expected = [("interval-cold", "/windows-preview/" + file, False)
                            for file in ("latest.json", "latest.json.sig") * 2]
                assert requests == expected, requests
                seed = json.loads((root / "interval-seed.json").read_text(encoding="utf-8-sig"))
                cold = json.loads((root / "interval-cold.json").read_text(encoding="utf-8-sig"))
                first_delay = request_times[0] - cold["openedAtMs"]
                between_checks = request_times[2] - request_times[0]
                assert 59_500 <= first_delay <= 80_000, first_delay
                assert 59_500 <= between_checks <= 75_000, between_checks
                assert request_times[1] <= cold["invalidSignatureRejectedAtMs"] < request_times[2], cold
                assert request_times[3] <= cold["signedOfferAtMs"], cold
                (root / "update-interval-verification.json").write_text(json.dumps({
                    "runtime": "Windows native UI", "feed": "loopback HTTP with temporary Ed25519 key",
                    "seed": seed, "cold": cold, "firstDelayMs": first_delay, "betweenChecksMs": between_checks,
                    "requests": [dict(path=request[1], timeMs=when) for request, when in zip(requests, request_times)],
                    "profilesUnchangedOnColdCheck": True, "installedFilesUnchanged": True, "downloadedArchives": 0,
                }, indent=2), encoding="utf-8")
                print(f"PASS saved 1-minute interval: first check at {first_delay} ms, next check {between_checks} ms later; signed offer without download")
                return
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
