"""Build a self-contained Windows x64 NSH preview ZIP from the workspace."""

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import subprocess
import tempfile
import tomllib
from zipfile import ZIP_DEFLATED, ZipFile


APP = Path(__file__).resolve().parent
REPO = APP.parent.parent
TARGET = APP / "target"
EXE = "superpoe-nsh-preview.exe"
TREE = "native/nsh-preview/target/tree"
STORY_LIBRARY = "src/data/storyGuide/library.json"


def read_json(path):
    return json.loads(path.read_bytes())


def checked_bytes(path, digest, size=None, *, normalize_eol=False):
    data = path.read_bytes()
    if normalize_eol and hashlib.sha256(data).hexdigest() != digest:
        data = data.replace(b"\r\n", b"\n")
    if (size is not None and len(data) != size) or hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"Resource does not match its manifest: {path.relative_to(REPO)}")
    return data


def lua_bundle_members(root, lock):
    folder = REPO / root
    manifest = read_json(folder / "manifest.json")
    if root == "public/pob-lua" and manifest["pob"]["commit"] != lock["pob"]["commit"]:
        raise ValueError("PoB bundle does not match pob-runtime.lock.json")
    if manifest["fileCount"] != len(manifest["files"]):
        raise ValueError(f"Inconsistent resource manifest: {root}")
    for entry in manifest["files"]:
        name = PurePosixPath(entry["path"])
        if name.is_absolute() or ".." in name.parts or any(":" in part or "\\" in part for part in name.parts):
            raise ValueError(f"Invalid resource path: {entry['path']}")
        data = checked_bytes(folder / name, entry["hash"], entry["size"], normalize_eol=True)
        yield f"{root}/{name}", data
    yield f"{root}/manifest.json", (folder / "manifest.json").read_bytes()


def tree_members():
    if not (REPO / TREE / "index.html").is_file():
        raise ValueError("Built tree resources are missing")
    for file in sorted((REPO / TREE).rglob("*")):
        if file.is_file():
            yield file.relative_to(REPO).as_posix(), file


def create_zip(path, *, for_update=False, executable=TARGET / "release" / EXE):
    lock = read_json(REPO / "pob-runtime.lock.json")
    prefix = "superpoe-nsh-preview/" if for_update else ""
    with ZipFile(path, "w", compression=ZIP_DEFLATED, compresslevel=6) as archive:
        archive.write(executable, prefix + EXE)
        archive.writestr(prefix + "nsh-preview-package.txt", "com.yoyofx.superpoe.nshpreview\n")
        archive.write(REPO / "pob-runtime.lock.json", prefix + "resources/pob-runtime.lock.json")
        archive.write(REPO / "native/pob-lua-runner.lua", prefix + "resources/native/pob-lua-runner.lua")
        archive.write(REPO / "src/data/storyGuide/map-radar/LICENSE.txt", prefix + "resources/src/data/storyGuide/map-radar/LICENSE.txt")
        archive.write(REPO / STORY_LIBRARY, f"{prefix}resources/{STORY_LIBRARY}")
        for name in ("native/bin/win32-x64/luajit.exe", "native/bin/win32-x64/lua51.dll"):
            binary = next(entry for entry in lock["luajit"]["binaries"] if entry["path"] == name)
            data = checked_bytes(REPO / name, binary["sha256"], binary["size"])
            archive.writestr(f"{prefix}resources/{name}", data)
        for root in ("public/pob-lua", "public/superpoe-lua"):
            for name, data in lua_bundle_members(root, lock):
                archive.writestr(f"{prefix}resources/{name}", data)
        for name, file in tree_members():
            archive.write(file, f"{prefix}resources/{name}")


def main():
    if os.name != "nt":
        raise SystemExit("Build the Windows preview ZIP on Windows.")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true", help="Use Cargo's offline cache")
    parser.add_argument("--out", type=Path, help="Output ZIP path (must not already exist)")
    parser.add_argument("--for-update", action="store_true", help="Create a rooted ZIP for the signed update feed")
    args = parser.parse_args()
    update_configs = (
        ("SUPERPOE_NSH_UPDATE_URL", "SUPERPOE_NSH_UPDATE_PUBLIC_KEY"),
        ("SUPERPOE_NSH_UPDATE_DEV_URL", "SUPERPOE_NSH_UPDATE_DEV_PUBLIC_KEY"),
    )
    if args.for_update and not any(all(os.environ.get(name) for name in pair) for pair in update_configs):
        parser.error("Set the NSH release or development update URL and public key before building an update ZIP.")
    version = tomllib.loads((APP / "Cargo.toml").read_text(encoding="utf-8"))["package"]["version"]
    suffix = "-update" if args.for_update else ""
    output = (args.out or TARGET / f"superpoe-nsh-preview-{version}-windows-x64{suffix}.zip").resolve()
    if output.exists():
        parser.error(f"Output already exists: {output}")
    env = dict(os.environ, CARGO_TARGET_DIR=str(TARGET))
    command = ["cargo", "+stable-x86_64-pc-windows-msvc", "build", "--release", "--locked", "-j", "1",
               "--manifest-path", str(APP / "Cargo.toml")]
    if args.offline:
        command.append("--offline")
    subprocess.run(command, cwd=REPO, env=env, check=True)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="nsh-package-", dir=output.parent) as temporary:
        archive = Path(temporary) / "preview.zip"
        create_zip(archive, for_update=args.for_update)
        archive.rename(output)  # On Windows an existing destination is not replaced.
    print(f"Windows x64 preview ZIP: {output}")


if __name__ == "__main__":
    main()
