#!/usr/bin/env python3
"""Replay the archived four-scope live-filter fixture in the signed AppKit preview."""

import argparse
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
from runpy import run_path
import shutil
import sys
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile


SMOKE = run_path(str(Path(__file__).with_name("smoke-macos.py")))
PROFILE = Path("home/Library/Application Support") / SMOKE["ID"]
ELECTRON = PROFILE.parent / "SuperPoE2"
RECORDS = PROFILE / "live-filter-installations.v1.json"
LOCK = PROFILE / "live-filter-installations.lock"
PACKAGE = "superpoe-nsh-preview-macos-arm64.zip"
PACKAGE_SHA = "fe25c19f40f4b32c0c693ff9738f40e7d455c1f7fecc5754195064fa31375a64"
ARTIFACT_SHA = "81953204c6c83d6709cfe30bde0a5359d6599bce8744f904340c2b79566f28db"
FIXTURE_SHA = "f9bf6007b4fa5b27eec2f1d34f336bca81b260abb4bd9b6fab0cc34e989e43f4"
TARGETS = ("globalAlpha", "globalOmega", "chinaAlpha", "chinaOmega")


@dataclass(frozen=True)
class Case:
    key: str
    row: dict
    quote_file: Path
    quote_seed: dict
    body: bytes

    @property
    def folder(self):
        return Path("exports") / self.key

    @property
    def filter_name(self):
        return f"{self.row['name']}.filter"

    @property
    def zip_name(self):
        return f"{self.row['name']}.zip"

    @property
    def row_label(self):
        return f"{self.row['name']} · {self.row['league']}"

    @property
    def realm_label(self):
        return "Global realm" if self.row["realm"] == "global" else "China realm"


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def refresh_quote(root, case):
    # Keep the replay prices and scope exact. Re-date only before an observation starts.
    now = datetime.now(timezone.utc) - timedelta(seconds=2)
    quote = {**case.quote_seed, "fetchedAt": now.isoformat(timespec="milliseconds"),
             "expiresAt": (now + timedelta(minutes=9)).isoformat(timespec="milliseconds")}
    write_json(root / case.quote_file, quote)
    return quote["fetchedAt"]


@contextmanager
def checked_package(path, root, input_sha):
    if input_sha == PACKAGE_SHA:
        yield path
        return
    if input_sha != ARTIFACT_SHA:
        raise RuntimeError("Expected the archived arm64 ZIP or its GitHub Actions artifact from run 48022945948")
    with tempfile.TemporaryDirectory(prefix="candidate-", dir=root) as scratch, ZipFile(path) as outer:
        if outer.namelist() != [PACKAGE]:
            raise RuntimeError("Unexpected entries in the arm64 artifact")
        package = Path(scratch) / PACKAGE
        with outer.open(PACKAGE) as entry, package.open("xb") as output:
            shutil.copyfileobj(entry, output)
        if SMOKE["digest"](package) != PACKAGE_SHA:
            raise RuntimeError("Arm64 candidate ZIP digest differs from the CI receipt")
        yield package


def seed_fixture(root, fixture):
    if SMOKE["digest"](fixture) != FIXTURE_SHA:
        raise RuntimeError("Expected windows-live-filter-row-zip-logs.zip from the archived Windows row ZIP test")
    bases = root / "bases"
    expected = root / "expected"
    for folder in (bases, expected, root / "game/globalOmega", root / "exports/cancelled", root / "temp"):
        folder.mkdir(parents=True)
    with ZipFile(fixture) as archive:
        manifest = json.loads(archive.read("fixture.json"))
        plans = manifest["plans"]
        for row in plans.values():
            (bases / row["base"]).write_bytes(archive.read(f"bases/{row['base']}"))
        write_json(root / "fixture.json", manifest)
        write_json(root / PROFILE / "live-filter-plans.v1.json", json.loads(archive.read("seed-nsh.json")))
        write_json(root / PROFILE / "live-filter-refresh.v1.json", json.loads(archive.read("seed-settings.json")))
        write_json(root / PROFILE / "live-filter-directory.v1.json",
                   {"schemaVersion": 1, "folder": str(root / "game/globalOmega")})
        profiles = json.loads(archive.read("seed-electron.json"))
        by_id = {(r["realm"], r["league"], r["id"]): r for r in plans.values() if not r["local"]}
        for plan in profiles["plans"]:
            row = by_id[plan["realm"], plan["leagueId"], plan["planId"]]
            plan["basePath"] = str(bases / row["base"])
        write_json(root / ELECTRON / "live-filter/profiles.json", profiles)

        cases = {}
        for key in TARGETS:
            row = plans[key]
            scope = f"{row['realm']}/{row['league']}"
            name = manifest["quotes"][scope]["file"]
            quote = json.loads(archive.read(f"seed-quotes/{name}"))
            if (quote["realm"], quote["leagueId"]) != (row["realm"], row["league"]):
                raise RuntimeError(f"The archived quote is outside {scope}")
            body = archive.read(f"verified-native/nsh-{key}.filter")
            case = Case(key, row, ELECTRON / "currency-market" / name, quote, body)
            (root / case.folder).mkdir()
            (expected / f"{key}.filter").write_bytes(body)
            refresh_quote(root, case)
            cases[key] = case
    (root / "game/globalOmega/Unmanaged.filter").write_text("# Not owned by NSH\nHide\n", encoding="utf-8")
    (root / "exports/cancelled/keep.txt").write_text("Existing sandbox file\n", encoding="utf-8")
    return cases


def fingerprint(path):
    if path.is_symlink():
        raise RuntimeError(f"Unexpected symlink in the sandbox: {path}")
    with path.open("rb") as file:
        stat = os.fstat(file.fileno())
        digest = hashlib.file_digest(file, "sha256").hexdigest()
        observed = path.stat()
        if (stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns) != (
                observed.st_dev, observed.st_ino, observed.st_size, observed.st_mtime_ns):
            raise RuntimeError(f"File changed while taking its fingerprint: {path}")
    return {"bytes": stat.st_size, "sha256": digest, "mtimeNs": str(stat.st_mtime_ns), "inode": str(stat.st_ino)}


def snapshot(root):
    paths = list((root / PROFILE).glob("live-filter-*"))
    for folder in (root / ELECTRON, root / "bases", root / "game", root / "exports"):
        paths.extend(folder.rglob("*"))
    quote_dir = root / PROFILE / "live-filter-quotes"
    paths.extend(quote_dir.rglob("*"))
    return {path.relative_to(root).as_posix(): fingerprint(path) for path in sorted(paths) if path.is_file()}


def expect_changes(label, before, after, required=(), optional=()):
    changed = {path for path in before.keys() | after.keys() if before.get(path) != after.get(path)}
    required, optional = set(required), set(optional)
    if not required <= changed <= required | optional:
        raise RuntimeError(f"{label}: expected changes to {sorted(required)}, observed {sorted(changed)}")
    return sorted(changed)


def verify_zip(path, case):
    with ZipFile(path) as archive:
        if archive.namelist() != [case.filter_name] or archive.read(case.filter_name) != case.body:
            raise RuntimeError(f"{case.key}: ZIP does not contain the exact scoped Windows reference body")


def verify_installation(root, path, case, body):
    ledger = json.loads((root / RECORDS).read_bytes())
    if ledger["schemaVersion"] != 1 or len(ledger["installed"]) != 1:
        raise RuntimeError("Expected one NSH installation in the isolated record")
    record = ledger["installed"][0]
    source = record.get("source", {})
    quote = json.loads((root / case.quote_file).read_bytes())
    if (source.get("realm"), source.get("league"), source.get("planId"), source.get("quotedAt")) != (
            case.row["realm"], case.row["league"], case.row["id"], quote["fetchedAt"]):
        raise RuntimeError("The managed record has the wrong realm, league, plan or quote")
    if (Path(source["library"]) != root / ELECTRON / "live-filter/profiles.json" or
            Path(record["path"]) != path or record.get("pendingRefresh") or
            not re.fullmatch(r"[0-9a-f]{32}", record["id"])):
        raise RuntimeError("The record does not identify the approved path and Electron-source plan")
    marker = f"# SuperPoE2 NSH managed filter {record['id']}\n".encode()
    installed = path.read_bytes()
    if installed != marker + body or hashlib.sha256(installed).hexdigest() != record["sha256"]:
        raise RuntimeError("Installed bytes differ from the exact scoped preview and recorded SHA-256")
    for key, item in (("file", path), ("directory", path.parent)):
        stat = item.stat()
        if record[key] != {"device": stat.st_dev, "file": stat.st_ino}:
            raise RuntimeError(f"The NSH record does not match the installed {key} identity")
    return record


def replay(bundle, root, cases, preflight):
    checks = {}
    home, temporary = root / "home", root / "temp"
    target = cases["globalOmega"]
    game = root / "game/globalOmega"
    installed_path = game / target.filter_name
    confidence = SMOKE["confirm_window"]

    def observe(child, label, instructions, *, case=None, required=(), optional=()):
        if child.poll() is not None:
            raise RuntimeError("The preview exited before the next AppKit observation")
        quote_at = refresh_quote(root, case) if case is not None else None
        before = snapshot(root)
        confidence(instructions)
        if child.poll() is not None:
            raise RuntimeError("Keep the isolated AppKit window running until asked to quit")
        after = snapshot(root)
        changed = expect_changes(label, before, after, required, optional)
        checks[label] = {"pid": child.pid, "operatorConfirmed": True, "instruction": instructions,
                         "quoteAt": quote_at, "before": before, "after": after, "changed": changed}

    def zip_menu(case):
        return (f"切到 {case.realm_label}。从 {case.row_label} 那一行点「⋯ → Download ZIP」，"
                f"核对 AppKit 的 Save filter ZIP 保存面板及建议文件名 {case.zip_name}。")

    def install_menu():
        return (f"从 Global realm 的 {target.row_label} 行重新点 Install…；"
                "在 Template & market 核对赛季 Z Fixture League 和底滤 globalOmega.filter。"
                "点 Choose folder and install…，确认打开 AppKit 目录选择器。"
                f"用 Cmd+Shift+G 前往 {game}。")

    def file_confirmation():
        return (f"在应用确认区核对 {target.row['name']} · Global realm · {target.row['league']}，"
                f"以及完整路径 {installed_path}。")

    def regenerate_menu():
        return f"从同一行点「⋯ → Regenerate」，核对预览已显示修改后的 AppKit fixture 注释。{file_confirmation()}"

    print("请先退出其他预览实例。只操作本脚本启动的窗口；除明确要求外，请保留窗口打开。", flush=True)
    with SMOKE["appkit_window"](bundle, root, home, "live-filter", temporary=temporary) as child:
        observe(child, "initial-window",
                "切到预览应用，在界面选择 English，然后打开 Live filter。切换 Global realm 和 China realm，"
                "确认两区各有 A Fixture League 和 Z Fixture League 两个 Shared ZIP Plan 行。"
                "回到 Global realm，选中 Global anchor，保留窗口打开。")
        cancelled = root / "exports/cancelled" / target.zip_name
        observe(child, "cancel-zip", zip_menu(target) + f"用 Cmd+Shift+G 转到 {cancelled.parent}，"
                f"填入 {cancelled.name} 后在系统面板点 Cancel。确认原先选择保持不变。", case=target)
        for key, case in cases.items():
            path = root / case.folder / case.zip_name
            observe(child, f"zip-{key}", zip_menu(case) + f"将 ZIP 保存到 {path}，等待 Filter ZIP saved. 提示。",
                    case=case, required=(path.relative_to(root).as_posix(),))
            verify_zip(path, case)

        observe(child, "cancel-folder", install_menu() + "在目录选择器里点 Cancel。确认未进入应用的安装确认。", case=target)
        observe(child, "cancel-install", install_menu() + "选择该目录。" + file_confirmation() +
                "点 Cancel filter file change。", case=target)
        required = (installed_path.relative_to(root).as_posix(), RECORDS.as_posix())
        observe(child, "confirm-install", install_menu() + "选择该目录。" + file_confirmation() +
                "点 Confirm filter install，等到 Filter installed 提示。", case=target, required=required,
                optional=(LOCK.as_posix(),))
        original_record = verify_installation(root, installed_path, target, target.body)
        shutil.copyfile(installed_path, root / "first-installed.filter")

        # Change only this external fixture base, keeping all price values and saved rules.
        base = root / "bases" / target.row["base"]
        old_comment = b"# Saved fixture baseline: globalOmega"
        new_comment = old_comment + b" (AppKit fixture regeneration)"
        original_base = base.read_bytes()
        if original_base.count(old_comment) != 1 or target.body.count(old_comment) != 1:
            raise RuntimeError("The replay base marker was not unique")
        modified_body = target.body.replace(old_comment, new_comment, 1)
        base.write_bytes(original_base.replace(old_comment, new_comment, 1))
        fixture_edit = {"path": base.relative_to(root).as_posix(), "beforeSha256": hashlib.sha256(original_base).hexdigest(),
                        "afterSha256": SMOKE["digest"](base)}
        observe(child, "cancel-regenerate", regenerate_menu() + "点 Cancel filter file change。", case=target)
        observe(child, "confirm-regenerate", regenerate_menu() +
                "点 Confirm filter regeneration，等待 Filter regenerated.。", case=target, required=required)
        final_record = verify_installation(root, installed_path, target, modified_body)
        if final_record["id"] != original_record["id"] or final_record["file"] == original_record["file"]:
            raise RuntimeError("Regeneration must replace the file while retaining the installation ID")
        confidence("用 Cmd+Q 退出当前隔离预览，再回终端确认。")

    before_cold = snapshot(root)
    with SMOKE["appkit_window"](bundle, root, home, "live-filter-cold", temporary=temporary) as child:
        observe(child, "cold-read", f"冷启后打开 Live filter，确认 Global realm 的 {target.row_label} 仍显示 Installed。"
                f"打开 Manage installed filters，确认仍有 {installed_path}。")
        confidence("用 Cmd+Q 退出冷启后的隔离预览，再回终端确认。")
    expect_changes("cold launch and normal quit", before_cold, snapshot(root))
    evidence = {"result": "passed-appkit-live-filter-window", "runtime": "Apple Silicon AppKit", "preflight": preflight,
                "observationMethod": "operator confirmed native windows; disk checked by the harness",
                "fixtureBaseEdit": fixture_edit, "observations": checks, "originalInstallation": original_record,
                "finalInstallation": final_record}
    report = root / "macos-live-filter-appkit-verification.json"
    write_json(report, evidence)
    archive = root / "macos-live-filter-appkit-evidence.zip"
    with ZipFile(archive, "x", compression=ZIP_DEFLATED) as log:
        for name in ("preflight.json", "fixture.json", report.name, "live-filter.log", "live-filter-cold.log",
                     "first-installed.filter", *snapshot(root)):
            log.write(root / name, name)
    print(f"PASS AppKit live-filter: {len(checks)} operator-observed checkpoints; four byte-exact ZIPs; scope and file fingerprints verified")
    print(f"AppKit evidence: {report}\nLog bundle: {archive}; SHA-256 {SMOKE['digest'](archive)}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--zip", type=Path, required=True, help="Archived run 48022945948 candidate ZIP or Actions artifact")
    parser.add_argument("--fixture", type=Path, required=True, help="Archived windows-live-filter-row-zip-logs.zip")
    parser.add_argument("--work-dir", type=Path, help="Fresh evidence and sandbox directory (default: a new temporary directory)")
    parser.add_argument("--prepare-only", action="store_true", help="Verify archive inputs and prepare the fixture without opening windows")
    args = parser.parse_args()
    if not args.prepare_only:
        SMOKE["PACK"]["require_macos"]()
        if not sys.stdin.isatty() or os.stat("/dev/console").st_uid != os.getuid():
            parser.error("AppKit verification needs an interactive terminal for the logged-in macOS console user")
    if args.work_dir:
        root = args.work_dir.resolve()
        root.mkdir(parents=True)
    else:
        root = Path(tempfile.mkdtemp(prefix="superpoe-nsh-macos-live-filter-")).resolve()
    print(f"Isolated live-filter sandbox and evidence: {root}", flush=True)
    input_sha = SMOKE["digest"](args.zip)
    with checked_package(args.zip.resolve(), root, input_sha) as package:
        with ZipFile(package) as archive:
            info = plistlib.loads(archive.read(f"{SMOKE['NAME']}/Contents/Info.plist"))
        cases = seed_fixture(root, args.fixture.resolve())
        preflight = {"result": "prepared-fixture-no-window-observations", "candidateSha256": PACKAGE_SHA,
                     "inputSha256": input_sha, "fixtureSha256": FIXTURE_SHA,
                     "bundleVersion": info["CFBundleShortVersionString"], "minimumMacOS": info["LSMinimumSystemVersion"],
                     "targets": {key: {"realm": case.row["realm"], "league": case.row["league"],
                                       "planId": case.row["id"], "local": case.row["local"],
                                       "expectedBodySha256": hashlib.sha256(case.body).hexdigest()}
                                 for key, case in cases.items()},
                     "initialFingerprints": snapshot(root)}
        write_json(root / "preflight.json", preflight)
        if args.prepare_only:
            print("PASS preflight: archived arm64 package and Windows fixture digests; four scoped plans and reference bodies ready")
            return
        bundle = SMOKE["extract"](package, root / "installed")
        if SMOKE["bundle_info"](bundle) != preflight["bundleVersion"]:
            raise RuntimeError("The extracted AppKit bundle is not the checked candidate")
    replay(bundle, root, cases, preflight)


if __name__ == "__main__":
    main()
