"""Guided Apple Silicon package, signed updater and assistant preview smoke."""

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
    document_types = info.get("CFBundleDocumentTypes", [])
    if document_types != [{"CFBundleTypeName": "SuperPoE Build", "CFBundleTypeExtensions": ["spoe"],
                           "CFBundleTypeRole": "Viewer", "LSHandlerRank": "Alternate"}]:
        raise RuntimeError("The preview must be an alternate .spoe viewer")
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


def confirm_window(instructions):
    print(instructions, flush=True)
    if input("Type yes only after completing and checking these steps: ").strip().lower() != "yes":
        raise RuntimeError("AppKit window observations were not confirmed")


def assistant_preview(root):
    fixture = run_path(str(APP / "smoke-poe-ninja.py"))
    archive = root / "assistant-preview-test.zip"
    subprocess.run([sys.executable, "-B", str(APP / "package-macos.py"), "--assistant-preview-test",
                    "--out", str(archive)], cwd=PACK["REPO"], check=True)
    bundle = extract(archive, root / "installed")
    version = bundle_info(bundle)
    fixture_command = ["node", "--import", "tsx", str(APP / "smoke-fixtures.ts")]
    subprocess.run([*fixture_command, "poe-ninja-update-prepare", str(root)], cwd=PACK["REPO"], check=True, timeout=90)
    diff = json.loads((root / "update-diff.json").read_bytes())
    source = root / "update-base.spoe"
    source_before = source.read_bytes()
    home = root / "home"
    home.mkdir()
    profile = home / "Library/Application Support" / ID / "build-library.v1.json"

    def check_profile(before):
        if profile.read_bytes() != before or source.read_bytes() != source_before:
            raise RuntimeError("The preview changed the build library or the original .spoe")

    code = (root / "update-remote.code").read_text(encoding="utf-8")
    with fixture["serve_fixture"](code) as server, (root / "assistant-preview.log").open("wb") as log:
        executable = bundle / "Contents/MacOS" / EXE
        args = [str(executable), "--poe-ninja-smoke", str(server.server_port)]
        child = subprocess.Popen(args, cwd=root, env=dict(os.environ, HOME=str(home)),
                                 stdin=subprocess.DEVNULL, stdout=log, stderr=log)
        try:
            confirm_window(f"In the preview window, select English. Open {root / 'update-unrelated.spoe'} and Save build. "
                           f"Then open {source}, Save build, and confirm 'poe.ninja source fixture' is active and Saved. "
                           f"Use Export .spoe… to write {root / 'agent-update-before.spoe'}. Leave the app open.\n"
                           "In the native Save dialog, use Cmd+Shift+G to open the evidence directory and enter the exact file name.")
            if child.poll() is not None or server.requests or not (root / "agent-update-before.spoe").is_file():
                raise RuntimeError("Expected a running fixture window and baseline export before any source request")
            profile_before = profile.read_bytes()

            sections = {"build": "Build info", "tree": "Passive tree", "equipment": "Equipment", "skills": "Skills", "other": "Other settings"}
            rows = {key: f"{name}: Added {diff[key]['added']} · Removed {diff[key]['removed']} · Changed {diff[key]['changed']}"
                    for key, name in sections.items()}
            confirm_window("Click PoE2 Assistant → Open build update preview. Check 'Source: poe.ninja', "
                           f"'{diff['total']} changes found', and these five rows:\n" + "\n".join(rows.values()) + "\n"
                           "Confirm Apply selected sections is disabled before selection. Select only Equipment and Skills; "
                           "confirm Apply is now enabled, but do not click it or Save build. Check the build still says Saved. "
                           f"Export to {root / 'agent-update-selected.spoe'} and leave the app open.")
            check_profile(profile_before)
            confirm_window("Click Cancel source update. Confirm the difference rows and Apply button disappear and the build is still Saved. "
                           f"Export to {root / 'agent-update-canceled.spoe'}, then quit the preview with Cmd+Q.")
            if child.wait(timeout=45) != 0:
                raise RuntimeError("The preview exited unsuccessfully; see assistant-preview.log")
            check_profile(profile_before)
        finally:
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()

    subprocess.run([*fixture_command, "agent-build-update-preview-verify", str(root)], cwd=PACK["REPO"], check=True, timeout=90)
    checks = fixture["verify_assistant_preview"](root, profile_before, server.requests, server.credentials)
    evidence = {**checks, "runtime": "Apple Silicon AppKit", "ui": "operator confirmed", "bundleVersion": version,
                "entry": "PoE2 Assistant", "source": "poe.ninja", "changes": diff, "confirmedRows": rows,
                "selectedSections": ["equipment", "skills"], "applied": False,
                "originalFileUnchanged": True, "libraryUnchanged": True}
    path = root / "agent-build-update-preview-verification.json"
    path.write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")
    print(f"PASS AppKit assistant preview: one saved character request, full PoB XML and build library bytes unchanged. Evidence: {path}")


def signing_key(key):
    return subprocess.check_output(["node", "-e", """
        const { generateKeyPairSync } = require('node:crypto');
        const { writeFileSync } = require('node:fs');
        const { publicKey, privateKey } = generateKeyPairSync('ed25519');
        writeFileSync(process.argv[1], privateKey.export({ format: 'pem', type: 'pkcs8' }), { flag: 'wx', mode: 0o600 });
        process.stdout.write(publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64'));
    """, str(key)], text=True)


def local_update(root, *, verify_only=False):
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


def local_update_channels(root, *, verify_only):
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
            subprocess.run([sys.executable, "-B", str(APP / "package-macos.py"), "--local-update-test", "0.1.0",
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
            if verify_only:
                if json.loads(run("status").stdout) != initial or preference.exists() or requests:
                    raise RuntimeError("The default must be release, with no saved selection or network request")
                switched = json.loads(run("select-and-check", "dev").stdout)
                if switched != {"status": {**initial, "channel": "dev"}, "previousOfferCleared": True, "offer": dev_version}:
                    raise RuntimeError(f"The switch to Development did not replace the Release offer: {switched}")
            else:
                launch(bundle, root, "channel-seed", f"Select English, open App settings and confirm Release is selected. "
                       f"Check preview updates and confirm {release_version}. Select Development, check that the previous offer "
                       f"disappeared, check again for {dev_version}, then close without installing or enabling the timer.")
            selected("dev")
            phase = "cold"
            if verify_only:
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
            else:
                launch(bundle, root, "channel-cold", f"Open App settings and confirm Development was restored. "
                       f"Check once and confirm the wrong signature was rejected with no install offer. Check again and confirm "
                       f"{dev_version}; select Release, check that the offer disappeared, then check for {release_version} and close.")
            selected("release")
        finally:
            for server in (release, dev):
                server.shutdown()
            for worker in workers:
                worker.join()
            (root / "channel-requests.json").write_text(json.dumps(requests, indent=2) + "\n", encoding="utf-8")

    cold = [("cold", "dev", True), ("cold", "dev", False)]
    returned = [("return-to-release", "dev", False), ("return-to-release", "release", False)] if verify_only else [("cold", "release", False)]
    checks = [("seed", "release", False), ("seed", "dev", False)] + cold + returned
    expected = [{"phase": step, "channel": channel, "path": path, "credentialHeaders": False,
                 "crossedSignature": crossed and path.endswith(".sig")}
                for step, channel, crossed in checks for path in ("/latest.json", "/latest.json.sig")]
    if requests != expected or tree_digest(bundle) != bundle_hash:
        raise RuntimeError(f"A check used an unexpected feed or touched the installed bundle: {requests}")
    evidence = {"mode": "headless CI" if verify_only else "AppKit (operator confirmed)", "architecture": "arm64",
                "ui": "not exercised" if verify_only else "operator confirmed", "runningVersion": running_version,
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
    options.add_argument("--assistant-preview", action="store_true", help="Verify the AppKit assistant source preview against poe.ninja loopback")
    parser.add_argument("--verify-only", action="store_true", help="Verify the package or test a loopback update without opening windows")
    parser.add_argument("--evidence", type=Path, help="Write a JSON evidence file for the headless loopback update")
    args = parser.parse_args()
    if args.evidence and not ((args.local_update and args.verify_only) or args.update_channels):
        parser.error("--evidence requires --local-update --verify-only or --update-channels")
    if args.update_channels and not args.verify_only and not sys.stdin.isatty():
        parser.error("Interactive --update-channels needs a logged-in AppKit desktop and a terminal")
    if args.assistant_preview and (args.verify_only or not sys.stdin.isatty()):
        parser.error("--assistant-preview requires an interactive terminal and a logged-in AppKit desktop")
    PACK["require_macos"]()
    root = Path(tempfile.mkdtemp(prefix="superpoe-nsh-macos-"))
    print(f"macOS smoke evidence: {root}", flush=True)
    if args.local_update:
        local_update(root, verify_only=args.verify_only)
        if args.evidence:
            shutil.copyfile(root / "verification.json", args.evidence)
    elif args.update_channels:
        local_update_channels(root, verify_only=args.verify_only)
        if args.evidence:
            shutil.copyfile(root / "update-channels-verification.json", args.evidence)
    elif args.assistant_preview:
        assistant_preview(root)
    else:
        package_smoke(args.zip.resolve(), root, verify_only=args.verify_only)


if __name__ == "__main__":
    main()
