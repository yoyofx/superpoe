"""Build a signed-for-local-use Apple Silicon NSH .app and a one-bundle update ZIP."""

import argparse
import base64
import binascii
import json
import os
from pathlib import Path
import platform
import plistlib
import re
from runpy import run_path
import shutil
import struct
import subprocess
import tempfile
import tomllib
from urllib.parse import urlsplit

APP = Path(__file__).resolve().parent
REPO = APP.parent.parent
TARGET = APP / "target"
TRIPLE = "aarch64-apple-darwin"
BUNDLE_ID = "com.yoyofx.superpoe.nshpreview"
BUNDLE_NAME = "SuperPoE2 NSH Preview.app"
EXECUTABLE = "superpoe-nsh-preview"
LUAJIT = "native/bin/darwin-arm64/luajit"
MIN_MACOS = "14.0"
BUILD_DOCUMENT = {"CFBundleTypeName": "SuperPoE Build", "CFBundleTypeExtensions": ["spoe"],
                  "CFBundleTypeRole": "Viewer", "LSHandlerRank": "Alternate"}
RESOURCES = run_path(str(APP / "package-windows.py"))


def native_arm64(path):
    with path.open("rb") as executable:
        header = executable.read(16)
    if len(header) != 16:
        raise ValueError(f"Incomplete Mach-O header: {path}")
    magic, cpu, _, kind = struct.unpack("<IIII", header)
    if (magic, cpu, kind) != (0xFEEDFACF, 0x0100000C, 2):
        raise ValueError(f"Expected an arm64 Mach-O executable: {path}")


def update_config(version, url, public_key, *, local_test=False):
    if url is None and public_key is None:
        return None
    if not url or not public_key:
        raise ValueError("Set both the macOS update URL and Ed25519 public key")
    address = urlsplit(url)
    allowed = (address.scheme == "http" and address.hostname == "127.0.0.1" and address.port) if local_test else address.scheme == "https"
    if (not allowed or not address.hostname or address.username is not None or address.password is not None
            or address.query or address.fragment or not address.path.endswith("/latest.json")):
        raise ValueError("Expected a dedicated HTTPS latest.json URL (loopback HTTP only for local test builds)")
    try:
        key = base64.b64decode(public_key, validate=True)
    except (binascii.Error, ValueError) as error:
        raise ValueError("Invalid macOS Ed25519 public key") from error
    if len(key) != 32:
        raise ValueError("The public key must be 32 bytes in Base64")
    return {"id": BUNDLE_ID, "version": version, "url": url, "publicKey": public_key}


def assemble(bundle, executable, version, updater):
    native_arm64(executable)
    native_arm64(REPO / LUAJIT)
    contents = bundle / "Contents"
    resources = contents / "Resources"
    main = contents / "MacOS" / EXECUTABLE
    main.parent.mkdir(parents=True)
    shutil.copyfile(executable, main)
    main.chmod(0o755)
    plist = {"CFBundleIdentifier": BUNDLE_ID, "CFBundleName": BUNDLE_NAME.removesuffix(".app"),
             "CFBundleExecutable": EXECUTABLE, "CFBundlePackageType": "APPL", "CFBundleVersion": version,
             "CFBundleShortVersionString": version, "LSMinimumSystemVersion": MIN_MACOS,
             "LSArchitecturePriority": ["arm64"], "LSRequiresNativeExecution": True,
             "NSHighResolutionCapable": True, "CFBundleDocumentTypes": [BUILD_DOCUMENT]}
    if any(feed["url"].startswith("http://127.0.0.1:") for feed in updater.values()):
        plist["NSAppTransportSecurity"] = {
            "NSAllowsLocalNetworking": True,
            "NSExceptionDomains": {"127.0.0.1": {"NSExceptionAllowsInsecureHTTPLoads": True}},
        }
    with (contents / "Info.plist").open("wb") as output:
        plistlib.dump(plist, output)

    def resource(name, data):
        destination = resources / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(data)
        return destination

    lock = RESOURCES["read_json"](REPO / "pob-runtime.lock.json")
    entry = next(item for item in lock["luajit"]["binaries"] if item["path"] == LUAJIT)
    lua = resource(LUAJIT, RESOURCES["checked_bytes"](REPO / LUAJIT, entry["sha256"], entry["size"]))
    lua.chmod(0o755)
    for name in ("pob-runtime.lock.json", "native/pob-lua-runner.lua"):
        resource(name, (REPO / name).read_bytes())
    for root in ("public/pob-lua", "public/superpoe-lua"):
        for name, data in RESOURCES["lua_bundle_members"](root, lock):
            resource(name, data)
    for name, file in RESOURCES["tree_members"]():
        resource(name, file.read_bytes())
    story = RESOURCES["STORY_LIBRARY"]
    destination = resources / story
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(REPO / story, destination)
    resource("nsh/app.json", json.dumps({"id": BUNDLE_ID, "version": version}).encode())
    if updater:
        resource("nsh/assets/nsh-updater.json", json.dumps(updater).encode())
    return lua


def require_macos():
    if platform.system() != "Darwin" or platform.machine() != "arm64" or int(platform.mac_ver()[0].split(".")[0]) < 14:
        raise SystemExit("Use native arm64 Python on Apple Silicon with macOS 14 or newer.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--out", type=Path, help="Output ZIP (must not exist)")
    smoke = parser.add_mutually_exclusive_group()
    smoke.add_argument("--local-update-test", metavar="VERSION", help="Build a debug fixture for a signed loopback update feed")
    smoke.add_argument("--assistant-preview-test", action="store_true", help="Build a debug bundle for the assistant source preview fixture")
    args = parser.parse_args()
    require_macos()
    version = args.local_update_test or tomllib.loads((APP / "Cargo.toml").read_text(encoding="utf-8"))["package"]["version"]
    if not re.fullmatch(r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)", version):
        parser.error("Expected a numeric major.minor.patch version")
    try:
        updater = {}
        if not args.assistant_preview_test:
            for channel, prefix in (("release", "SUPERPOE_NSH_MACOS_UPDATE"), ("dev", "SUPERPOE_NSH_MACOS_UPDATE_DEV")):
                feed = update_config(version, os.getenv(f"{prefix}_URL"), os.getenv(f"{prefix}_PUBLIC_KEY"),
                                     local_test=bool(args.local_update_test))
                if feed is not None:
                    updater[channel] = feed
            if args.local_update_test and not updater:
                raise ValueError("Configure at least one local macOS update feed")
    except ValueError as error:
        parser.error(str(error))
    suffix = "-assistant-preview-test" if args.assistant_preview_test else ""
    output = (args.out or TARGET / f"superpoe-nsh-preview-{version}-macos-arm64{suffix}.zip").resolve()
    if output.exists():
        parser.error(f"Output already exists: {output}")
    command = ["cargo", "+stable", "build", "--locked", "--target", TRIPLE, "--no-default-features", "--features", "tree,market",
               "--manifest-path", str(APP / "Cargo.toml")]
    debug = args.local_update_test or args.assistant_preview_test
    if not debug:
        command.append("--release")
    if args.offline:
        command.append("--offline")
    env = dict(os.environ, CARGO_TARGET_DIR=str(TARGET), MACOSX_DEPLOYMENT_TARGET=MIN_MACOS)
    env.pop("SUPERPOE_NSH_MACOS_TEST_VERSION", None)
    if args.local_update_test:
        env["SUPERPOE_NSH_MACOS_TEST_VERSION"] = version
    subprocess.run(command, env=env, cwd=REPO, check=True)
    binary = TARGET / TRIPLE / ("debug" if debug else "release") / EXECUTABLE
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="nsh-macos-", dir=output.parent) as temp:
        bundle = Path(temp) / BUNDLE_NAME
        lua = assemble(bundle, binary, version, updater)
        subprocess.run(["/usr/bin/codesign", "--verify", "--strict", str(lua)], check=True)
        subprocess.run(["/usr/bin/codesign", "--force", "--sign", "-", str(bundle)], check=True)
        subprocess.run(["/usr/bin/codesign", "--verify", "--deep", "--strict", str(bundle)], check=True)
        archive = Path(temp) / "preview.zip"
        subprocess.run(["/usr/bin/ditto", "-c", "-k", "--keepParent", "--norsrc", "--noextattr", "--noacl",
                        str(bundle), str(archive)], check=True)
        os.link(archive, output)  # Publish the complete archive without overwriting an existing file.
    print(f"Apple Silicon preview ZIP: {output}")


if __name__ == "__main__":
    main()
