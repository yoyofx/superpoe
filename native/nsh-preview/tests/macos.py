"""Headless package and update checks for Apple Silicon CI."""

import argparse
import base64
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path, PurePosixPath
import platform
import plistlib
import re
import shutil
import stat
import subprocess
import struct
import tempfile
from threading import Thread
from zipfile import ZipFile

APP = Path(__file__).resolve().parents[1]
REPO = APP.parent.parent
BUILD_NAME = "Apple Silicon smoke build"
NAME, EXE, ID = "SuperPoE2 NSH Preview.app", "superpoe-nsh-preview", "com.yoyofx.superpoe.nshpreview"
LUAJIT = "native/bin/darwin-arm64/luajit"
PACK = ["cargo", "+stable", "run", "--release", "--locked", "--manifest-path", str(APP / "pack/Cargo.toml"), "--", "macos"]


def native_arm64(path):
    with path.open("rb") as executable:
        magic, cpu, _, kind = struct.unpack("<IIII", executable.read(16))
    if (magic, cpu, kind) != (0xFEEDFACF, 0x0100000C, 2):
        raise ValueError(f"Expected an arm64 Mach-O executable: {path}")


def digest(path):
    with path.open("rb") as content:
        return hashlib.file_digest(content, "sha256").hexdigest()


def bundle_info(bundle):
    contents = bundle / "Contents"
    info = plistlib.loads((contents / "Info.plist").read_bytes())
    if info["CFBundleIdentifier"] != ID or info["CFBundleExecutable"] != EXE or info["LSMinimumSystemVersion"] != "14.0":
        raise RuntimeError("The package identity or deployment target is wrong")
    document_types = info.get("CFBundleDocumentTypes", [])
    if document_types != [{"CFBundleTypeName": "SuperPoE Build", "CFBundleTypeExtensions": ["spoe"],
                           "CFBundleTypeRole": "Viewer", "LSHandlerRank": "Alternate"}]:
        raise RuntimeError("The preview must be an alternate .spoe viewer")
    native_arm64(contents / "MacOS" / EXE)
    lua = contents / "Resources" / LUAJIT
    native_arm64(lua)
    lock = json.loads((contents / "Resources/pob-runtime.lock.json").read_bytes())
    match = next(entry for entry in lock["luajit"]["binaries"] if entry["path"] == LUAJIT)
    if digest(lua) != match["sha256"] or not os.access(lua, os.X_OK):
        raise RuntimeError("The packaged LuaJIT is not the locked executable")
    subprocess.run(["/usr/bin/codesign", "--verify", "--deep", "--strict", str(bundle)], check=True)
    tree = contents / "Resources/native/nsh-preview/target/tree"
    page = (tree / "index.html").read_text(encoding="utf-8")
    scripts = re.findall(r'<script\b[^>]*\bsrc="(/assets/[^"/]+\.js)"', page)
    if "connect-src 'self'" not in page or len(scripts) != 1:
        raise RuntimeError("The packaged tree page lacks its local-only policy or entry script")
    entry = (tree / scripts[0].lstrip("/")).read_text(encoding="utf-8")
    if "superpoeTree" not in entry or "superpoe-tree-snapshot" not in entry:
        raise RuntimeError("The packaged canvas is missing its WKWebView transport")
    versions = json.loads((REPO / "public/data/tree-versions.json").read_bytes())
    for version in versions:
        data = tree / "data" / f"tree-web-{version}.json.gz"
        if not data.is_file() or not any((tree / "assets/dds" / version).rglob("*.webp")):
            raise RuntimeError(f"The packaged tree is missing data or artwork for {version}")
    print(f"PASS packaged WKWebView canvas, local policy, tree data and artwork: {', '.join(versions)}", flush=True)
    return info["CFBundleShortVersionString"]


def extract(archive, directory):
    with ZipFile(archive) as source:
        for entry in source.infolist():
            path = PurePosixPath(entry.filename)
            if (not path.parts or path.parts[0] != NAME or ".." in path.parts or
                    "\\" in entry.filename or stat.S_ISLNK(entry.external_attr >> 16)):
                raise RuntimeError(f"Unexpected archive entry: {entry.filename}")
    directory.mkdir()
    subprocess.run(["/usr/bin/ditto", "-x", "-k", str(archive), str(directory)], check=True)
    return directory / NAME


def verify_profile(profile):
    state = json.loads(profile.read_bytes())
    if (state.get("settings", {}).get("language") != "en" or
            not any(build["metadata"]["name"] == BUILD_NAME for build in state["builds"])):
        raise RuntimeError("The English setting or saved fixture is missing from the isolated profile")
    return digest(profile)


def tree_digest(root):
    files = {path.relative_to(root).as_posix(): digest(path)
             for path in sorted(root.rglob("*")) if path.is_file()}
    return hashlib.sha256(json.dumps(files, sort_keys=True).encode()).hexdigest()


def verify_update_headless(bundle, root, profile, version, expected, server):
    """Run the same locked native updater primitives without driving AppKit UI."""
    build = json.loads((root / "fixture.spoe").read_bytes())["data"]
    build["metadata"]["name"] = BUILD_NAME
    build["fileRevision"] = 1
    settings = {"language": "en", "defaultRealm": "cn", "confirmUnsavedExit": True}
    profile.parent.mkdir(parents=True)
    profile.write_text(json.dumps({"schemaVersion": 1, "builds": [build], "settings": settings}), encoding="utf-8")
    profile_hash = verify_profile(profile)
    user_hash = tree_digest(root / "home")
    initial_hash = tree_digest(bundle)
    env = dict(os.environ, HOME=str(root / "home"))
    executable = bundle / "Contents/MacOS" / EXE

    def run(command, *, check=True):
        return subprocess.run([str(executable), command], cwd=root, env=env, stdin=subprocess.DEVNULL,
                              capture_output=True, text=True, timeout=180, check=check)

    initial_state = {"version": version, "settings": settings, "buildIds": [build["id"]]}
    if json.loads(run("--verify-local-update-profile").stdout) != initial_state:
        raise RuntimeError("The old packaged app could not read the seeded profile")
    server.bad_signature = True
    rejected = run("--verify-local-update", check=False)
    bad_requests = server.requests[:]
    if (rejected.returncode != 1 or "signature does not match" not in rejected.stderr
            or bad_requests != ["/latest.json", "/latest.json.sig"]
            or tree_digest(bundle) != initial_hash or tree_digest(root / "home") != user_hash):
        raise RuntimeError(f"Bad signature did not safely reject the update: {rejected.stderr}")
    print("PASS headless bad signature: no ZIP requested; installed bundle and user data unchanged", flush=True)

    server.bad_signature = False
    server.requests.clear()
    result = json.loads(run("--verify-local-update").stdout)
    good_requests = server.requests[:]
    cold_version = bundle_info(bundle)
    cold_state = json.loads(run("--verify-local-update-profile").stdout)
    candidate = extract(server.candidate, root / "expected-candidate")
    updated_hash = tree_digest(bundle)
    if (good_requests != ["/latest.json", "/latest.json.sig", "/candidate.zip"] or cold_version != "0.1.1"
            or result != {"version": cold_version, "archiveSha256": digest(server.candidate)}
            or cold_state != {**initial_state, "version": cold_version} or updated_hash == initial_hash
            or updated_hash != tree_digest(candidate) or verify_profile(profile) != profile_hash
            or tree_digest(root / "home") != user_hash or server.secret_headers):
        raise RuntimeError("The signed update did not install the exact candidate or altered the saved profile")
    shutil.rmtree(candidate.parent)
    print("PASS headless valid signature: installed exact 0.1.1 bundle, codesign passed, cold profile bytes unchanged", flush=True)
    record = {"mode": "headless CI", "ui": "not exercised", "initialVersion": version, "coldVersion": cold_version,
              "oldBundleDigest": initial_hash, "newBundleDigest": updated_hash, "profileSha256": profile_hash,
              "userDataDigest": user_hash, "mainSkillDps": expected, "badSignatureRequests": bad_requests,
              "validSignatureRequests": good_requests, "archiveSha256": result["archiveSha256"],
              "credentialHeadersSeen": False}
    (root / "verification.json").write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")


def package_smoke(archive, root, server=None):
    bundle = extract(archive, root / "installed")
    version = bundle_info(bundle)
    resources = bundle / "Contents/Resources"
    profile = root / "home/Library/Application Support" / ID / "build-library.v1.json"
    (root / "home").mkdir()
    subprocess.run(["node", "--import", "tsx", str(APP / "tests/fixtures.ts"), "prepare", str(root), str(resources)],
                   cwd=REPO, check=True)
    expected = json.loads((root / "stats.json").read_bytes())["Main skill DPS"]
    print(f"PASS signed arm64 bundle and locked protocol-1 sidecar; fixture Main skill DPS {expected}", flush=True)
    if server:
        verify_update_headless(bundle, root, profile, version, expected, server)
    else:
        subprocess.run([str(bundle / "Contents/MacOS" / EXE), "--verify-market-profiles"],
                       check=True, timeout=30)


def signing_key(key):
    return subprocess.check_output(["node", "-e", """
        const { generateKeyPairSync } = require('node:crypto');
        const { writeFileSync } = require('node:fs');
        const { publicKey, privateKey } = generateKeyPairSync('ed25519');
        writeFileSync(process.argv[1], privateKey.export({ format: 'pem', type: 'pkcs8' }), { flag: 'wx', mode: 0o600 });
        process.stdout.write(publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64'));
    """, str(key)], text=True)


def local_update(root):
    feed = root / "feed"
    feed.mkdir()
    key = root / "fixture-private.pem"
    public = signing_key(key)

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            self.server.requests.append(self.path)
            if self.headers.get("Cookie") or self.headers.get("Authorization"):
                self.server.secret_headers = True
            if self.path not in {"/latest.json", "/latest.json.sig", "/candidate.zip"}:
                self.send_error(404)
                return
            file = feed / self.path[1:]
            bad = self.path == "/latest.json.sig" and self.server.bad_signature
            self.send_response(200)
            self.send_header("Content-Length", str(file.stat().st_size))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            if bad:
                signature = bytearray(base64.b64decode(file.read_bytes()))
                signature[0] ^= 1
                self.wfile.write(base64.b64encode(signature) + b"\n")
            else:
                with file.open("rb") as content:
                    shutil.copyfileobj(content, self.wfile)

        def log_message(self, *_):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        server.bad_signature, server.requests, server.secret_headers = False, [], False
        env = dict(os.environ, SUPERPOE_NSH_MACOS_UPDATE_URL=f"http://127.0.0.1:{server.server_port}/latest.json",
                   SUPERPOE_NSH_MACOS_UPDATE_PUBLIC_KEY=public)
        env.pop("SUPERPOE_NSH_MACOS_UPDATE_DEV_URL", None)
        env.pop("SUPERPOE_NSH_MACOS_UPDATE_DEV_PUBLIC_KEY", None)
        initial, candidate = root / "initial.zip", feed / "candidate.zip"
        try:
            for version, path in (("0.1.0", initial), ("0.1.1", candidate)):
                subprocess.run([*PACK, "--local-update-test", version,
                                "--out", str(path)], env=env, check=True)
            subprocess.run(["node", str(APP / "sign-macos-update.mjs"), "0.1.1", str(candidate), str(key), str(feed)], check=True)
        finally:
            key.unlink()
        server.candidate = candidate
        with ZipFile(candidate) as archive:
            with archive.open(f"{NAME}/Contents/MacOS/{EXE}") as binary:
                server.candidate_hash = hashlib.file_digest(binary, "sha256").hexdigest()
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            package_smoke(initial, root, server)
        finally:
            server.shutdown()
            thread.join()


def local_update_channels(root):
    requests = []
    phase = "setup"
    crossed_signature = root / "crossed/latest.json.sig"

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            crossed = (phase == "cold" and self.server.channel == "dev" and self.path == "/latest.json.sig"
                       and not any(request["crossedSignature"] for request in requests))
            request = {"phase": phase, "channel": self.server.channel, "path": self.path,
                       "crossedSignature": crossed,
                       "credentialHeaders": bool(self.headers.get("Cookie") or self.headers.get("Authorization"))}
            requests.append(request)
            if self.path not in ("/latest.json", "/latest.json.sig") or request["credentialHeaders"]:
                self.send_error(404)
                return
            file = crossed_signature if crossed else self.server.feed / self.path[1:]
            content = file.read_bytes()
            self.send_response(200)
            self.send_header("Content-Length", str(len(content)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(content)

        def log_message(self, *_):
            pass

    release_version, dev_version = "0.1.1", "0.1.2-dev.1"
    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as release, ThreadingHTTPServer(("127.0.0.1", 0), Handler) as dev:
        env = dict(os.environ)
        signers = {}
        archive = root / "candidate.zip"
        try:
            for channel, server, prefix in (("release", release, "SUPERPOE_NSH_MACOS_UPDATE"),
                                            ("dev", dev, "SUPERPOE_NSH_MACOS_UPDATE_DEV")):
                server.channel = channel
                server.feed = root / channel
                server.feed.mkdir()
                key = signers[channel] = root / f"{channel}-private.pem"
                env[f"{prefix}_URL"] = f"http://127.0.0.1:{server.server_port}/latest.json"
                env[f"{prefix}_PUBLIC_KEY"] = signing_key(key)
            if env["SUPERPOE_NSH_MACOS_UPDATE_PUBLIC_KEY"] == env["SUPERPOE_NSH_MACOS_UPDATE_DEV_PUBLIC_KEY"]:
                raise RuntimeError("The feeds must use independent signing keys")
            subprocess.run([*PACK, "--local-update-test", "0.1.0",
                            "--out", str(archive)], env=env, check=True)
            crossed_signature.parent.mkdir()
            for version, signer, destination in ((release_version, "release", release.feed), (dev_version, "dev", dev.feed),
                                                  (dev_version, "release", crossed_signature.parent)):
                subprocess.run(["node", str(APP / "sign-macos-update.mjs"), version, str(archive), str(signers[signer]),
                                str(destination)], check=True)
        finally:
            for key in signers.values():
                key.unlink(missing_ok=True)
        if ((dev.feed / "latest.json").read_bytes() != crossed_signature.with_name("latest.json").read_bytes()
                or (dev.feed / "latest.json.sig").read_bytes() == crossed_signature.read_bytes()):
            raise RuntimeError("The crossed-signature fixture must differ only by signer")

        bundle = extract(archive, root / "installed")
        running_version = bundle_info(bundle)
        bundle_hash = tree_digest(bundle)
        home = root / "home"
        home.mkdir()
        preference = home / "Library/Application Support" / ID / "preview-update-channel.v1.json"
        executable = bundle / "Contents/MacOS" / EXE
        initial = {"version": running_version, "enabled": True, "channel": "release", "channels": ["release", "dev"]}

        def run(*args, check=True):
            return subprocess.run([str(executable), "--verify-local-update-channel", *args], env=dict(env, HOME=str(home)), cwd=root,
                                  capture_output=True, text=True, timeout=80, check=check)

        def selected(channel):
            if json.loads(preference.read_bytes()) != {"channel": channel}:
                raise RuntimeError(f"The {channel} channel was not persisted")

        workers = [Thread(target=server.serve_forever, daemon=True) for server in (release, dev)]
        for worker in workers:
            worker.start()
        try:
            phase = "seed"
            if json.loads(run("status").stdout) != initial or preference.exists() or requests:
                raise RuntimeError("The default must be release, with no saved selection or network request")
            switched = json.loads(run("select-and-check", "dev").stdout)
            if switched != {"status": {**initial, "channel": "dev"}, "previousOfferCleared": True, "offer": dev_version}:
                raise RuntimeError(f"The switch to Development did not replace the Release offer: {switched}")
            selected("dev")
            phase = "cold"
            if json.loads(run("status").stdout) != {**initial, "channel": "dev"}:
                raise RuntimeError("Development was not restored on a cold launch")
            rejected = run("check", check=False)
            if rejected.returncode != 1 or "signature does not match" not in rejected.stderr:
                raise RuntimeError(f"The Development feed accepted a Release signature: {rejected.stderr}")
            if json.loads(run("check").stdout) != dev_version:
                raise RuntimeError("The restored Development feed did not offer its version")
            phase = "return-to-release"
            switched = json.loads(run("select-and-check", "release").stdout)
            if switched != {"status": initial, "previousOfferCleared": True, "offer": release_version}:
                raise RuntimeError(f"The switch back to Release did not replace the Development offer: {switched}")
            selected("release")
        finally:
            for server in (release, dev):
                server.shutdown()
            for worker in workers:
                worker.join()
            (root / "channel-requests.json").write_text(json.dumps(requests, indent=2) + "\n", encoding="utf-8")

    cold = [("cold", "dev", True), ("cold", "dev", False)]
    returned = [("return-to-release", "dev", False), ("return-to-release", "release", False)]
    checks = [("seed", "release", False), ("seed", "dev", False)] + cold + returned
    expected = [{"phase": step, "channel": channel, "path": path, "credentialHeaders": False,
                 "crossedSignature": crossed and path.endswith(".sig")}
                for step, channel, crossed in checks for path in ("/latest.json", "/latest.json.sig")]
    if requests != expected or tree_digest(bundle) != bundle_hash:
        raise RuntimeError(f"A check used an unexpected feed or touched the installed bundle: {requests}")
    evidence = {"mode": "headless CI", "architecture": "arm64",
                "ui": "not exercised", "runningVersion": running_version,
                "releaseVersion": release_version, "developmentVersion": dev_version, "independentKeys": True,
                "defaultChannel": "release", "restoredChannel": "dev", "finalChannel": "release",
                "previousOffersCleared": True, "crossedSignatureRejected": True, "requests": requests,
                "archivesRequested": 0, "bundleUnchanged": True, "bundleDigest": bundle_hash}
    (root / "update-channels-verification.json").write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")
    print(f"PASS {evidence['mode']}: default Release, cold Development, crossed signature rejected, selected feeds only", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    options = parser.add_mutually_exclusive_group(required=True)
    options.add_argument("--zip", type=Path, help="Verify an existing Apple Silicon bundle ZIP")
    options.add_argument("--local-update", action="store_true", help="Build and test two versions against a signed loopback feed")
    options.add_argument("--update-channels", action="store_true", help="Exercise persisted Release and Development with independent loopback signers")
    parser.add_argument("--evidence", type=Path, help="Copy the verification JSON to this path")
    args = parser.parse_args()
    if args.evidence and args.zip:
        parser.error("--evidence requires --local-update or --update-channels")
    if platform.system() != "Darwin" or platform.machine() != "arm64" or int(platform.mac_ver()[0].split(".")[0]) < 14:
        raise SystemExit("Use native arm64 Python on Apple Silicon with macOS 14 or newer.")
    root = Path(tempfile.mkdtemp(prefix="superpoe-nsh-macos-"))
    print(f"macOS smoke evidence: {root}", flush=True)
    if args.local_update:
        local_update(root)
        if args.evidence:
            shutil.copyfile(root / "verification.json", args.evidence)
    elif args.update_channels:
        local_update_channels(root)
        if args.evidence:
            shutil.copyfile(root / "update-channels-verification.json", args.evidence)
    else:
        package_smoke(args.zip.resolve(), root)


if __name__ == "__main__":
    main()
