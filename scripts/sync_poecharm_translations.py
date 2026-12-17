from __future__ import annotations

import argparse
import csv
import json
import re
import shutil
import subprocess
from pathlib import Path

from upstreams import POECHARM, check


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SOURCE = ROOT / "upstreams" / "PoeCharm2"
POECHARM_REPOSITORY = "https://github.com/Chuanhsing/PoeCharm2.git"
SUPPLEMENTAL_SOURCE = ROOT / "src" / "data" / "translations" / "pob-stat-supplements.csv"
SUPPLEMENTAL_FILENAME = "superpoe-statDescriptions.csv"
TARGET_ROOT = ROOT / "public" / "data" / "Translate"
SUPPORTED_LANGUAGES = ("zh-rCN", "zh-rTW", "ko-KR")

# Tree files come first so a tree-specific translation wins over a generic
# historical entry when the same English source text exists in multiple files.
FILE_PRIORITY = (
    "tree_dn.csv",
    "tree_sd.csv",
    "tree_rt.csv",
    "passiveTree.csv",
    "statDescriptions.csv",
    "GUI.csv",
)


def git_value(source: Path, *args: str) -> str | None:
    try:
        result = subprocess.run(
            ["git", "-C", str(source), *args],
            check=True,
            capture_output=True,
            text=True,
        )
    except (OSError, subprocess.CalledProcessError):
        return None
    return result.stdout.strip() or None


def ordered_csv_files(source_dir: Path) -> list[Path]:
    files = [path for path in source_dir.iterdir() if path.is_file() and path.suffix.lower() == ".csv"]
    priority = {name: index for index, name in enumerate(FILE_PRIORITY)}
    return sorted(files, key=lambda path: (priority.get(path.name, len(priority)), path.name.lower()))


def validate_target(target: Path) -> None:
    target.resolve().relative_to(TARGET_ROOT.resolve())


def sync_language(source_dir: Path, target_dir: Path, dry_run: bool) -> list[str]:
    files = ordered_csv_files(source_dir)
    if not files:
        raise RuntimeError(f"No CSV files found in {source_dir}")

    validate_target(target_dir)
    if not dry_run:
        if target_dir.exists():
            shutil.rmtree(target_dir)
        target_dir.mkdir(parents=True, exist_ok=True)
        for source in files:
            shutil.copy2(source, target_dir / source.name)

    return [path.name for path in files]


def load_stat_supplements() -> dict[str, list[tuple[str, str]]]:
    supplements: dict[str, list[tuple[str, str]]] = {language: [] for language in SUPPORTED_LANGUAGES}
    seen: set[str] = set()
    placeholder = re.compile(r"\{\d+(?::\+d)?\}")
    with SUPPLEMENTAL_SOURCE.open(encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            english = row["en"]
            if not english or english in seen:
                raise ValueError(f"Invalid or duplicate English stat template: {english}")
            seen.add(english)
            for language, entries in supplements.items():
                translated = row[language]
                if not translated or sorted(placeholder.findall(english)) != sorted(placeholder.findall(translated)):
                    raise ValueError(f"Invalid {language} stat translation: {english}")
                entries.append((english, translated))
    return supplements


def main() -> None:
    parser = argparse.ArgumentParser(description="Sync PoeCharm2 translation assets for the web app.")
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE, help="PoeCharm2 repository root")
    parser.add_argument("--source-commit", help="Verified official PoeCharm2 commit for a source archive")
    parser.add_argument("--dry-run", action="store_true", help="Validate and print the planned sync without writing files")
    args = parser.parse_args()

    source = args.source.resolve()
    if source == DEFAULT_SOURCE:
        check(POECHARM)
    translate_root = source / "Data" / "Translate"
    if not translate_root.is_dir():
        raise SystemExit(
            f"PoeCharm2 translations were not found at {translate_root}. "
            "Run npm run upstream:init or pass --source."
        )

    supplements = load_stat_supplements()
    checkout_root = git_value(source, "rev-parse", "--show-toplevel")
    is_checkout = bool(checkout_root and Path(checkout_root).resolve() == source)
    if args.source_commit and not re.fullmatch(r"[0-9a-fA-F]{40}", args.source_commit):
        parser.error("--source-commit must be a full Git commit SHA")
    repository = git_value(source, "config", "--get", "remote.origin.url") if is_checkout else POECHARM_REPOSITORY
    commit = git_value(source, "rev-parse", "HEAD") if is_checkout else args.source_commit

    languages: dict[str, list[str]] = {}
    for language in SUPPORTED_LANGUAGES:
        source_dir = translate_root / language
        if not source_dir.is_dir():
            raise SystemExit(f"Required PoeCharm2 language directory is missing: {source_dir}")
        target = TARGET_ROOT / language
        files = sync_language(source_dir, target, args.dry_run)
        if not args.dry_run:
            with (target / SUPPLEMENTAL_FILENAME).open("w", encoding="utf-8", newline="") as handle:
                csv.writer(handle, lineterminator="\n").writerows(supplements[language])
        languages[language] = [*files, SUPPLEMENTAL_FILENAME]
        print(f"{language}: {len(files)} upstream CSV files and {len(supplements[language])} supplemental stats")

    manifest = {
        "schemaVersion": 1,
        "source": {
            "repository": repository,
            "commit": commit,
            "path": "Data/Translate",
        },
        "supplementalStats": SUPPLEMENTAL_SOURCE.relative_to(ROOT).as_posix(),
        "languages": languages,
    }
    if not args.dry_run:
        TARGET_ROOT.mkdir(parents=True, exist_ok=True)
        (TARGET_ROOT / "translation-files.json").write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
    print("Translation manifest: ready" if not args.dry_run else "Translation manifest: validated")


if __name__ == "__main__":
    main()
