"""Guided Apple Silicon package smoke; --local-update also exercises a signed loopback feed."""

import argparse
import base64
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path, PurePosixPath
import plistlib
import re
import shutil
from runpy import run_path
import stat
import subprocess
import sys
import tempfile
from threading import Thread
from zipfile import ZipFile

APP = Path(__file__).resolve().parent
PACK = run_path(str(APP / "package-macos.py"))
NAME, EXE, ID = (PACK[key] for key in ("BUNDLE_NAME", "EXECUTABLE", "BUNDLE_ID"))
BUILD_NAME = "Apple Silicon smoke build"


def digest(path):
    with path.open("rb") as content:
        return hashlib.file_digest(content, "sha256").hexdigest()


def bundle_info(bundle):
    contents = bundle / "Contents"
    info = plistlib.loads((contents / "Info.plist").read_bytes())
    if info["CFBundleIdentifier"] != ID or info["CFBundleExecutable"] != EXE or info["LSMinimumSystemVersion"] != "14.0":
        raise RuntimeError("The package identity or deployment target is wrong")
    PACK["native_arm64"](contents / "MacOS" / EXE)
    lua = contents / "Resources" / PACK["LUAJIT"]
    PACK["native_arm64"](lua)
    lock = json.loads((contents / "Resources/pob-runtime.lock.json").read_bytes())
    match = next(entry for entry in lock["luajit"]["binaries"] if entry["path"] == PACK["LUAJIT"])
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
    versions = json.loads((PACK["REPO"] / "public/data/tree-versions.json").read_bytes())
    for version in versions:
        data = tree / "data" / f"tree-web-{version}.json"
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


def launch(bundle, root, action, instructions):
    print(instructions, flush=True)
    env = dict(os.environ, HOME=str(root / "home"))
    with (root / f"{action}.log").open("wb") as log:
        subprocess.run([str(bundle / "Contents/MacOS" / EXE)], cwd=root, env=env,
                       stdin=subprocess.DEVNULL, stdout=log, stderr=log, check=True)
    input("After closing the preview, press Enter to confirm the listed UI observations: ")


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


def package_smoke(archive, root, server=None, *, verify_only=False):
    bundle = extract(archive, root / "installed")
    version = bundle_info(bundle)
    resources = bundle / "Contents/Resources"
    profile = root / "home/Library/Application Support" / ID / "build-library.v1.json"
    (root / "home").mkdir()
    subprocess.run(["node", "--import", "tsx", str(APP / "smoke-fixtures.ts"), "prepare", str(root), str(resources)],
                   cwd=PACK["REPO"], check=True)
    expected = json.loads((root / "stats.json").read_bytes())["Main skill DPS"]
    print(f"PASS signed arm64 bundle and locked protocol-1 sidecar; fixture Main skill DPS {expected}", flush=True)
    if verify_only and server:
        verify_update_headless(bundle, root, profile, version, expected, server)
        return
    if verify_only:
        subprocess.run([str(bundle / "Contents/MacOS" / EXE), "--verify-market-profiles"],
                       check=True, timeout=30)
        return
    launch(bundle, root, "seed", f"Select English, open {root / 'fixture.spoe'}, compare Main skill DPS to {expected:.2f}, "
           f"name the build '{BUILD_NAME}', save, then close. The Official marketplace tab should be visible.")
    profile_hash = verify_profile(profile)
    executable = bundle / "Contents/MacOS" / EXE
    exe_hash = digest(executable)
    if server:
        server.bad_signature = True
        launch(bundle, root, "bad-signature", "In App settings, check preview updates. Verify the bad signature is rejected, then close.")
        if bundle_info(bundle) != version or digest(executable) != exe_hash or verify_profile(profile) != profile_hash:
            raise RuntimeError("A rejected update changed the installed app or user data")
        if "/latest.json.sig" not in server.requests or "/candidate.zip" in server.requests:
            raise RuntimeError("The bad-signature run did not check the signed manifest or requested its archive")
        server.bad_signature = False
        launch(bundle, root, "update", "In App settings, check preview updates, select Install update and close, and wait for the preview to exit.")
        if ("/candidate.zip" not in server.requests or bundle_info(bundle) != "0.1.1"
                or digest(executable) != server.candidate_hash or digest(executable) == exe_hash
                or verify_profile(profile) != profile_hash):
            raise RuntimeError("The signed update did not install 0.1.1 or the user data changed")
        print("PASS loopback: bad signature preserved 0.1.0; valid signature installed 0.1.1", flush=True)
    launch(bundle, root, "cold", f"Check the version in App settings, then reopen '{BUILD_NAME}' and verify it still calculates. Close without edits.")
    if verify_profile(profile) != profile_hash or (server and server.secret_headers):
        raise RuntimeError("Cold startup changed saved data or the feed received credential headers")
    record = {"initialVersion": version, "coldVersion": bundle_info(bundle), "profileSha256": profile_hash,
              "mainSkillDps": expected, "ui": "operator confirmed", "loopbackRequests": server.requests if server else []}
    (root / "verification.json").write_text(json.dumps(record, indent=2), encoding="utf-8")
    print("PASS cold startup: settings and saved build verified; profile SHA-256 unchanged", flush=True)


def local_update(root, *, verify_only=False):
    feed = root / "feed"
    feed.mkdir()
    key = root / "fixture-private.pem"
    public = subprocess.check_output(["node", "-e", """
        const { generateKeyPairSync } = require('node:crypto');
        const { writeFileSync } = require('node:fs');
        const { publicKey, privateKey } = generateKeyPairSync('ed25519');
        writeFileSync(process.argv[1], privateKey.export({ format: 'pem', type: 'pkcs8' }), { flag: 'wx', mode: 0o600 });
        process.stdout.write(publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64'));
    """, str(key)], text=True)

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
        initial, candidate = root / "initial.zip", feed / "candidate.zip"
        try:
            for version, path in (("0.1.0", initial), ("0.1.1", candidate)):
                subprocess.run([sys.executable, "-B", str(APP / "package-macos.py"), "--local-update-test", version,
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
            package_smoke(initial, root, server, verify_only=verify_only)
        finally:
            server.shutdown()
            thread.join()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    options = parser.add_mutually_exclusive_group(required=True)
    options.add_argument("--zip", type=Path, help="Verify an existing Apple Silicon bundle ZIP")
    options.add_argument("--local-update", action="store_true", help="Build and test two versions against a signed loopback feed")
    parser.add_argument("--verify-only", action="store_true", help="Verify the package or test a loopback update without opening windows")
    parser.add_argument("--evidence", type=Path, help="Write a JSON evidence file for the headless loopback update")
    args = parser.parse_args()
    if args.evidence and not (args.local_update and args.verify_only):
        parser.error("--evidence requires --local-update --verify-only")
    PACK["require_macos"]()
    root = Path(tempfile.mkdtemp(prefix="superpoe-nsh-macos-"))
    print(f"macOS smoke evidence: {root}", flush=True)
    if args.local_update:
        local_update(root, verify_only=args.verify_only)
        if args.evidence:
            shutil.copyfile(root / "verification.json", args.evidence)
    else:
        package_smoke(args.zip.resolve(), root, verify_only=args.verify_only)


if __name__ == "__main__":
    main()
