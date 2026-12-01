"""Guided Apple Silicon package smoke; --local-update also exercises a signed loopback feed."""

import argparse
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path, PurePosixPath
import plistlib
import re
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


def local_update(root):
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
            body = b"invalid-signature" if self.path == "/latest.json.sig" and self.server.bad_signature else (feed / self.path[1:]).read_bytes()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    options = parser.add_mutually_exclusive_group(required=True)
    options.add_argument("--zip", type=Path, help="Verify an existing Apple Silicon bundle ZIP")
    options.add_argument("--local-update", action="store_true", help="Build and test two versions against a signed loopback feed")
    parser.add_argument("--verify-only", action="store_true", help="Verify the existing package and run its sidecar without opening windows")
    args = parser.parse_args()
    if args.verify_only and not args.zip:
        parser.error("--verify-only requires --zip")
    PACK["require_macos"]()
    root = Path(tempfile.mkdtemp(prefix="superpoe-nsh-macos-"))
    print(f"macOS smoke evidence: {root}", flush=True)
    if args.local_update:
        local_update(root)
    else:
        package_smoke(args.zip.resolve(), root, verify_only=args.verify_only)


if __name__ == "__main__":
    main()
