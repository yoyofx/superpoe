"""Build the per-user NSH installer from an already built Windows preview ZIP."""

import argparse
from hashlib import file_digest
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import tempfile
import tomllib
from zipfile import ZipFile


APP = Path(__file__).resolve().parent
EXE = "superpoe-nsh-preview.exe"


def stage(archive, payload, staging=None):
    with ZipFile(archive) as source:
        paths = set()
        names = set()
        for entry in source.infolist():
            if entry.filename == "nsh-preview-package.txt":
                continue  # Only the standalone ZIP opts in to in-place package replacement.
            if entry.is_dir():
                continue
            path = PurePosixPath(entry.filename)
            name = path.as_posix().casefold()
            if (not path.parts or path.is_absolute() or path.as_posix() != entry.filename
                    or any(part.endswith((" ", ".")) or Path(part).is_reserved()
                           or re.search(r'[\x00-\x1f<>:"\\|?*]', part) for part in path.parts)
                    or name in names or (name != EXE and path.parts[0] != "resources")):
                raise ValueError(f"Invalid or duplicate preview ZIP path: {entry.filename}")
            names.add(name)
            paths.add(path)
            destination = payload.joinpath(*path.parts)
            destination.parent.mkdir(parents=True, exist_ok=True)
            with source.open(entry) as content, destination.open("xb") as output:
                shutil.copyfileobj(content, output)
    required = {
        EXE,
        "resources/native/bin/win32-x64/luajit.exe",
        "resources/native/bin/win32-x64/lua51.dll",
        "resources/native/nsh-preview/target/tree/index.html",
        "resources/public/pob-lua/manifest.json",
        "resources/public/superpoe-lua/manifest.json",
    }
    if not required.issubset(names):
        raise ValueError(f"Missing required preview resources: {sorted(required - names)}")

    if staging is None:
        return paths
    paths.add(PurePosixPath("install-files.txt"))
    write_inventory(payload / "install-files.txt", paths)
    directories = {parent for path in paths for parent in path.parents if parent.parts}
    # Escape literal dollar signs so archive file names cannot reference NSIS variables.
    def installed_path(path):
        return '"$INSTDIR\\' + str(Path(*path.parts)).replace("$", "$$") + '"'

    files = ["Delete " + installed_path(path) for path in sorted(paths) if path.as_posix() != EXE]
    dirs = ["RMDir " + installed_path(path) for path in sorted(directories, key=lambda p: (-len(p.parts), p))]
    checks = ["!insertmacro RequireOrdinaryDirectory " + installed_path(path) for path in sorted(directories)]
    (staging / "check-dirs.nsh").write_text("\n".join(checks) + "\n", encoding="utf-8-sig")
    (staging / "files.nsh").write_text("\n".join(files) + "\n", encoding="utf-8-sig")
    (staging / "directories.nsh").write_text("\n".join(dirs) + "\n", encoding="utf-8-sig")


def write_inventory(output, paths):
    output.write_text("\n".join(str(Path(*path.parts)) for path in sorted(paths)) + "\n", encoding="utf-8-sig")


def main():
    if os.name != "nt":
        raise SystemExit("Build the preview installer on Windows.")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--zip", type=Path, required=True, help="Existing Windows x64 preview ZIP")
    parser.add_argument("--makensis", default=shutil.which("makensis"), help="Path to NSIS makensis.exe")
    parser.add_argument("--legacy-zip", type=Path, help="Original 0.1.0 ZIP for upgrading the pre-inventory installer")
    parser.add_argument("--version", help="Payload version (defaults to Cargo.toml)")
    parser.add_argument("--out", type=Path, help="Output installer path (must not already exist)")
    args = parser.parse_args()
    if not args.makensis:
        parser.error("Install NSIS 3 and put makensis on PATH or pass --makensis.")
    version = args.version or tomllib.loads((APP / "Cargo.toml").read_text(encoding="utf-8"))["package"]["version"]
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        parser.error("NSIS setup requires a numeric major.minor.patch version")
    output = (args.out or APP / "target" / f"superpoe-nsh-preview-{version}-windows-x64-setup.exe").resolve()
    if output.exists():
        parser.error(f"Output already exists: {output}")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="ns-") as temporary:
        staging = Path(temporary)
        payload = staging / "payload"
        installer = staging / f"superpoe-nsh-preview-{version}-windows-x64-setup.exe"
        stage(args.zip, payload, staging)
        legacy_inventory = staging / "legacy-files.txt"
        legacy_hash = "none"
        if args.legacy_zip:
            legacy = staging / "legacy"
            write_inventory(legacy_inventory, stage(args.legacy_zip, legacy))
            with (legacy / EXE).open("rb") as executable:
                legacy_hash = file_digest(executable, "sha256").hexdigest()
        else:
            legacy_inventory.write_text("", encoding="utf-8-sig")
        subprocess.run([
            args.makensis, "/V2", "/WX", f"/DVERSION={version}", f"/DOUTPUT={installer}", f"/DPAYLOAD={payload}",
            f"/DDELETE_FILES={staging / 'files.nsh'}", f"/DREMOVE_DIRS={staging / 'directories.nsh'}",
            f"/DCHECK_DIRS={staging / 'check-dirs.nsh'}",
            f"/DLEGACY_FILES={legacy_inventory}", f"/DLEGACY_HASH={legacy_hash}",
            str(APP / "installer-windows.nsi"),
        ], check=True)
        with tempfile.TemporaryDirectory(prefix="nsh-output-", dir=output.parent) as publish:
            ready = Path(publish) / "setup.exe"
            shutil.copyfile(installer, ready)
            ready.rename(output)
    print(f"Windows x64 per-user setup: {output}")


if __name__ == "__main__":
    main()
