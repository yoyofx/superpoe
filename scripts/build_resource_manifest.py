from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from upstreams import check
from verify_pob_runtime import verify_pob_provenance


ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
DATA = PUBLIC / "data"
OUTPUT = DATA / "resource-manifest.json"
POB = ROOT / "upstreams" / "PathOfBuilding-PoE2"
POECHARM = ROOT / "upstreams" / "PoeCharm2"
GENERATED_EQUIPMENT_BASES = frozenset({"Energy Blade One Handed", "Energy Blade Two Handed"})
GENERATED_EQUIPMENT_PREFIXES = ("Enriched ", "Runeforged ", "Runemastered ")


def is_generated_equipment_base(name: str) -> bool:
    return name in GENERATED_EQUIPMENT_BASES or name.startswith(GENERATED_EQUIPMENT_PREFIXES)


def load_json(path: Path) -> Any:
    if not path.is_file():
        raise RuntimeError(f"Missing required generated file: {path.relative_to(ROOT)}")
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        raise RuntimeError(f"Invalid JSON in {path.relative_to(ROOT)}: {error}") from error


def git_value(path: Path, *args: str) -> str | None:
    try:
        result = subprocess.run(
            ["git", "-C", str(path), *args],
            check=True,
            capture_output=True,
            text=True,
        )
    except (OSError, subprocess.CalledProcessError):
        return None
    return result.stdout.strip() or None


def upstream_info(path: Path) -> dict[str, Any]:
    if not path.is_dir():
        raise RuntimeError(f"Missing upstream checkout: {path.relative_to(ROOT)}")
    status = git_value(path, "status", "--porcelain")
    return {
        "repository": git_value(path, "config", "--get", "remote.origin.url"),
        "commit": git_value(path, "rev-parse", "HEAD"),
        "dirty": bool(status),
    }


def public_path(value: str) -> Path:
    relative = value.lstrip("/")
    path = (PUBLIC / relative).resolve()
    path.relative_to(PUBLIC.resolve())
    return path


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def validate_local_paths(label: str, paths: set[str], errors: list[str]) -> None:
    for value in sorted(paths):
        path = public_path(value)
        if not path.is_file() or path.stat().st_size == 0:
            errors.append(f"{label}: missing or empty {value}")


def validate_and_collect(version: str) -> tuple[dict[str, Any], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    skill_catalog = load_json(DATA / "skill-catalog.json")
    item_icons = load_json(DATA / "item-icons.json")
    skill_icons = load_json(DATA / "skill-icons.json")
    rune_details = load_json(DATA / "rune-details.json")
    item_bases = load_json(DATA / "item-bases.json")
    client_base_item_types = load_json(DATA / "client-base-item-types.json")
    tree_versions = load_json(DATA / "tree-versions.json")
    translations = load_json(DATA / "Translate" / "translation-files.json")
    _, lua_manifest, unique_catalog = verify_pob_provenance()
    named_modifiers = load_json(DATA / "poe2db-named-modifiers.json")
    passive_modifiers = load_json(DATA / "poe2-passive-modifiers.json")
    project_lua_manifest = load_json(PUBLIC / "superpoe-lua" / "manifest.json")
    if lua_manifest.get("pob", {}).get("commit") != check(POB.relative_to(ROOT).as_posix()):
        errors.append("PoB gitlink changed: run npm run pipeline:lua")
    if translations.get("source", {}).get("commit") != check(POECHARM.relative_to(ROOT).as_posix()):
        errors.append("PoeCharm2 gitlink changed: run npm run pipeline:translations")

    if unique_catalog.get("schemaVersion") != 1 or unique_catalog.get("pob") != lua_manifest.get("pob"):
        errors.append("unique catalog: unsupported schema or stale PoB bundle provenance")
    client_versions = client_base_item_types.get("versions", {})
    client_current = client_base_item_types.get("current")
    client_current_data = client_versions.get(client_current, {}) if isinstance(client_versions, dict) else {}
    client_current_names = client_current_data.get("baseTypes") if isinstance(client_current_data, dict) else None
    if client_base_item_types.get("schemaVersion") != 1 or not isinstance(client_versions, dict) or client_current not in client_versions:
        errors.append("client base item types: unsupported schema or missing current version")
    elif not isinstance(client_current_names, list) or not client_current_names:
        errors.append("client base item types: current version has no BaseType entries")
    elif isinstance(item_bases.get("bases"), dict):
        allowed_bases = set(client_current_names)
        unknown_bases = sorted(
            name for name in item_bases["bases"] if name not in allowed_bases and not is_generated_equipment_base(name)
        )
        if unknown_bases:
            errors.append(f"item bases: names absent from client BaseItemTypes: {', '.join(unknown_bases[:20])}")
    unique_sources = unique_catalog.get("sources", {})
    for locale in ("us", "cn"):
        source = unique_sources.get(locale, {})
        if source.get("url") != f"https://poe2db.tw/{locale}/Unique_item" or not re.fullmatch(
            r"[0-9a-f]{64}", source.get("sha256", "")
        ):
            errors.append(f"unique catalog: invalid {locale} source metadata")
    unique_entries = unique_catalog.get("entries", [])
    unique_ids = {entry.get("id") for entry in unique_entries}
    if None in unique_ids or len(unique_ids) != len(unique_entries):
        errors.append("unique catalog: missing or duplicate entry IDs")
    for entry in unique_entries:
        if not entry.get("en"):
            errors.append(f"unique catalog: missing English item data for {entry.get('id')}")
        chinese = entry.get("zhCN")
        if chinese is None:
            warnings.append(f"unique catalog: no Simplified Chinese data for {entry.get('id')} ({entry.get('en', {}).get('name')})")
        elif not isinstance(chinese, dict) or not chinese.get("name"):
            errors.append(f"unique catalog: invalid Simplified Chinese item data for {entry.get('id')}")

    named_entries = named_modifiers.get("entries")
    if named_modifiers.get("schemaVersion") != 1 or not isinstance(named_entries, dict) or not named_entries:
        errors.append("named modifiers: unsupported schema or empty entries")
    else:
        named_families: dict[str, int] = {}
        for key, entry in named_entries.items():
            if not isinstance(entry, dict) or not entry.get("source") or not entry.get("family"):
                errors.append(f"named modifiers: invalid entry metadata for {key}")
                continue
            family = str(entry["family"])
            named_families[family] = named_families.get(family, 0) + 1
            descriptions = entry.get("descriptions")
            if not isinstance(descriptions, dict) or not descriptions.get("en"):
                errors.append(f"named modifiers: missing English description for {key}")
            elif not descriptions.get("zh-CN"):
                warnings.append(f"named modifiers: no Simplified Chinese description for {key}")
        for family in ("affinity", "mages-legacy"):
            if not named_families.get(family):
                errors.append(f"named modifiers: missing {family} family")

    passive_entries = passive_modifiers.get("entries")
    if passive_modifiers.get("schemaVersion") != 1 or not isinstance(passive_entries, list) or not passive_entries:
        errors.append("passive modifiers: unsupported schema or empty entries")
    else:
        if passive_modifiers.get("treeVersion") != version:
            errors.append(f"passive modifiers: version mismatch (expected {version})")
        if passive_modifiers.get("source", {}).get("sha256") != sha256(DATA / f"tree-web-{version}.json"):
            errors.append("passive modifiers: tree changed, regenerate with scripts/build_pob_passive_modifiers.ts")
        invalid_passives = 0
        for entry in passive_entries:
            stats = entry.get("stats") if isinstance(entry, dict) else None
            has_stats = isinstance(stats, list) or isinstance(stats, dict) and isinstance(stats.get("en"), list)
            if not isinstance(entry, dict) or not entry.get("id") or not isinstance(entry.get("name"), dict) \
                    or not entry["name"].get("en") or not has_stats or not (
                        stats.get("en") if isinstance(stats, dict) else stats
                    ):
                invalid_passives += 1
        if invalid_passives:
            errors.append(f"passive modifiers: {invalid_passives} invalid entries")

    visible_skills = [entry for entry in skill_catalog.get("entries", {}).values() if entry.get("userVisible")]
    skill_paths = {entry["icon"] for entry in visible_skills if entry.get("icon")}
    validate_local_paths("skill", skill_paths, errors)
    for entry in visible_skills:
        if not entry.get("icon"):
            errors.append(f"skill: no icon for {entry.get('id')} ({entry.get('name')})")
        if not entry.get("description"):
            warnings.append(f"skill: no upstream description for {entry.get('id')} ({entry.get('name')})")

    granted_skill_details = [
        detail for detail in rune_details.get("lookup", {}).values()
        if detail.get("variants", {}).get("skill")
    ]
    granted_skill_localizations = {
        language: sum(bool(
            detail.get("variants", {}).get("skill", {}).get("localizedStats", {}).get(language)
        ) for detail in granted_skill_details)
        for language in ("zh-rCN", "zh-rTW", "ko-KR")
    }
    for language, count in granted_skill_localizations.items():
        if count < len(granted_skill_details):
            warnings.append(
                f"skill: {language} item-granted descriptions {count}/{len(granted_skill_details)}"
            )
    item_paths = {item.get("path") for item in item_icons.get("items", []) if item.get("path")}
    validate_local_paths("item", item_paths, errors)
    indexed_skill_paths = {item.get("path") for item in skill_icons.get("items", []) if item.get("path")}
    validate_local_paths("skill-index", indexed_skill_paths, errors)

    versions = [value for value in tree_versions if isinstance(value, str)]
    planner_passive_counts: dict[str, int] = {}
    if version not in versions:
        errors.append(f"tree: requested version {version} is absent from tree-versions.json")
    for tree_version in versions:
        tree_path = DATA / f"tree-web-{tree_version}.json"
        if not tree_path.is_file() or tree_path.stat().st_size == 0:
            errors.append(f"tree: missing data/tree-web-{tree_version}.json")
        else:
            tree = load_json(tree_path)
            planner_path = DATA / f"build-planner-passives-{tree_version}.json"
            if not planner_path.is_file():
                errors.append(f"planner: missing data/build-planner-passives-{tree_version}.json")
            else:
                planner = load_json(planner_path)
                planner_nodes = planner.get("nodes", {})
                required_nodes = {
                    str(node_id)
                    for node_id, node in tree.get("nodes", {}).items()
                    if node.get("type") not in {"ClassStart", "AscendClassStart", "OnlyImage"}
                }
                missing_nodes = required_nodes - planner_nodes.keys()
                if planner.get("treeVersion") != tree_version:
                    errors.append(f"planner: version mismatch in {planner_path.name}")
                if missing_nodes:
                    errors.append(
                        f"planner: {tree_version} is missing {len(missing_nodes)} allocatable passive ids"
                    )
                planner_passive_counts[tree_version] = len(planner_nodes)
        for asset_dir in ("dds", "orbit", "connectors"):
            path = PUBLIC / "assets" / asset_dir / tree_version
            if not path.is_dir() or not any(file.is_file() for file in path.rglob("*")):
                errors.append(f"tree: missing assets/{asset_dir}/{tree_version}")

    for language, files in translations.get("languages", {}).items():
        for filename in files:
            path = DATA / "Translate" / language / filename
            if not path.is_file() or path.stat().st_size == 0:
                errors.append(f"translation: missing data/Translate/{language}/{filename}")

    for entry in lua_manifest.get("files", []):
        path = PUBLIC / "pob-lua" / entry["path"]
        if not path.is_file() or path.stat().st_size != entry.get("size"):
            errors.append(f"lua: missing or changed pob-lua/{entry.get('path')}")
    for entry in project_lua_manifest.get("files", []):
        path = PUBLIC / "superpoe-lua" / entry["path"]
        if not path.is_file() or path.stat().st_size != entry.get("size"):
            errors.append(f"lua: missing or changed superpoe-lua/{entry.get('path')}")

    stats = {
        "treeVersions": versions,
        "buildPlannerPassives": planner_passive_counts,
        "itemIcons": len(item_icons.get("items", [])),
        "poe2dbUniqueCatalog": {
            "entries": len(unique_entries),
            "importable": sum(bool(entry.get("pobRaw")) for entry in unique_entries),
        },
        "poe2dbNamedModifiers": {
            "entries": len(named_entries) if isinstance(named_entries, dict) else 0,
        },
        "pobPassiveModifiers": {
            "treeVersion": passive_modifiers.get("treeVersion"),
            "entries": len(passive_entries) if isinstance(passive_entries, list) else 0,
            "ambiguousNamesSkipped": passive_modifiers.get("ambiguousNameCount", 0),
        },
        "itemBases": len(item_bases.get("bases", {})),
        "clientBaseItemTypes": {
            "current": client_current,
            "count": len(client_current_names) if isinstance(client_current_names, list) else 0,
        },
        "runeDetails": len(rune_details.get("lookup", {})),
        "itemGrantedSkillDescriptions": {
            "total": len(granted_skill_details),
            **granted_skill_localizations,
        },
        "skillIcons": len(skill_icons.get("items", [])),
        "skills": skill_catalog.get("stats", {}),
        "translationLanguages": {
            language: len(files) for language, files in translations.get("languages", {}).items()
        },
        "luaFiles": len(lua_manifest.get("files", [])),
        "projectLuaFiles": len(project_lua_manifest.get("files", [])),
    }
    return {"stats": stats, "warnings": warnings}, errors


def generated_files() -> list[dict[str, Any]]:
    files: list[dict[str, Any]] = []
    for path in sorted(PUBLIC.rglob("*"), key=lambda value: value.relative_to(PUBLIC).as_posix().lower()):
        if not path.is_file() or path == OUTPUT or path.suffix == ".tmp":
            continue
        files.append({
            "path": path.relative_to(PUBLIC).as_posix(),
            "size": path.stat().st_size,
            "hash": sha256(path),
        })
    return files


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate generated resources and build the global manifest")
    parser.add_argument("version", nargs="?", default="1_0")
    parser.add_argument("--validate-only", action="store_true")
    args = parser.parse_args()

    report, errors = validate_and_collect(args.version)
    if errors:
        print("Resource validation failed:")
        for error in errors[:100]:
            print(f"  - {error}")
        raise SystemExit(1)

    print(f"[ok] Resource references valid; {len(report['warnings'])} documented warnings")
    if args.validate_only:
        return

    files = generated_files()
    client_base_item_types = load_json(DATA / "client-base-item-types.json")
    client_current = client_base_item_types.get("current")
    client_current_data = client_base_item_types.get("versions", {}).get(client_current, {})
    manifest = {
        "schemaVersion": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "dataVersion": args.version,
        "sources": {
            "pathOfBuilding": upstream_info(POB),
            "poeCharm": load_json(DATA / "Translate" / "translation-files.json")["source"],
            "clientBaseItemTypes": {
                "capturedAt": client_current_data.get("capturedAt") if isinstance(client_current_data, dict) else None,
                "source": client_current_data.get("source") if isinstance(client_current_data, dict) else None,
                "count": client_current_data.get("count") if isinstance(client_current_data, dict) else None,
            },
            "poe2db": {
                "site": "https://poe2db.tw/",
                "runtimeDependency": False,
                "uniqueCatalog": load_json(DATA / "poe2db-unique-catalog.json")["sources"],
                "namedModifiers": load_json(DATA / "poe2db-named-modifiers.json")["sources"],
                "passiveModifiers": load_json(DATA / "poe2-passive-modifiers.json").get("source", {}),
            },
        },
        **report,
        "fileCount": len(files),
        "totalBytes": sum(entry["size"] for entry in files),
        "files": files,
    }
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[ok] Resource manifest: {len(files)} files, {manifest['totalBytes']} bytes -> {OUTPUT}")


if __name__ == "__main__":
    main()
