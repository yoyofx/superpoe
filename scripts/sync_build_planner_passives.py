#!/usr/bin/env python3
"""Build the PoB node id -> game Build Planner passive id mapping."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "public" / "data"


def poe2db_tree_version(tree_version: str) -> str:
    if tree_version == "1_0":
        return "1.0"
    parts = tree_version.split("_", 1)
    if len(parts) != 2 or not all(part.isdigit() for part in parts):
        raise ValueError(f"Invalid tree version: {tree_version}")
    if parts[0] == "0":
        return f"4.{int(parts[1])}"
    return ".".join(parts)


def load_json(path: Path) -> dict:
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def fetch_json(url: str) -> dict:
    request = Request(url, headers={"User-Agent": "SuperPoE2 resource pipeline"})
    with urlopen(request, timeout=90) as response:
        return json.loads(response.read().decode("utf-8"))


def load_pob_planner_ids(tree_version: str) -> dict[str, str]:
    tree_path = ROOT / "public" / "pob-lua" / "TreeData" / tree_version / "tree.lua"
    if not tree_path.exists():
        return {}

    result: dict[str, str] = {}
    skill_id: str | None = None
    for line in tree_path.read_text(encoding="utf-8").splitlines():
        if line.startswith("\t\t\tskill="):
            skill_id = line.partition("=")[2].strip().rstrip(",")
        elif skill_id and line.startswith("\t\t\tstringId="):
            planner_id = line.partition("=")[2].strip().rstrip(",").strip('\"')
            if planner_id:
                result[skill_id] = planner_id
            skill_id = None
    return result


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("version", nargs="?", default="1_0")
    parser.add_argument("--poe2db-version")
    args = parser.parse_args()

    tree_path = DATA_DIR / f"tree-web-{args.version}.json"
    if not tree_path.exists():
        raise SystemExit(f"Tree data not found: {tree_path}")

    source_version = args.poe2db_version or poe2db_tree_version(args.version)
    source_url = f"https://poe2db.tw/data/passive-skill-tree/{source_version}/data_us.json"
    source = fetch_json(source_url)
    source_nodes = source.get("nodes") or {}
    mapping = {
        str(node.get("skill")): str(node.get("id") or "")
        for node in source_nodes.values()
        if isinstance(node, dict) and node.get("skill") is not None
    }
    for node_id, planner_id in load_pob_planner_ids(args.version).items():
        if not mapping.get(node_id):
            mapping[node_id] = planner_id

    tree = load_json(tree_path)
    local_nodes = tree.get("nodes") or {}
    required = {
        str(node_id)
        for node_id, node in local_nodes.items()
        if isinstance(node, dict)
        and node.get("type") not in {"ClassStart", "AscendClassStart", "OnlyImage"}
    }
    unmapped = sorted(
        (required - mapping.keys()) | {node_id for node_id in required if not mapping.get(node_id)},
        key=lambda value: int(value) if value.isdigit() else value,
    )
    local_mapping = {
        node_id: mapping.get(node_id, "")
        for node_id in sorted(local_nodes, key=lambda value: int(value) if value.isdigit() else value)
    }
    output = {
        "schemaVersion": 1,
        "treeVersion": args.version,
        "source": source_url,
        "sourceVersion": source_version,
        "nodes": local_mapping,
    }
    output_path = DATA_DIR / f"build-planner-passives-{args.version}.json"
    output_path.write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    mapped_count = sum(bool(value) for node_id, value in local_mapping.items() if node_id in required)
    print(
        f"[ok] {output_path.relative_to(ROOT)}: {mapped_count}/{len(required)} allocatable nodes mapped"
    )
    if unmapped:
        preview = ", ".join(unmapped[:20])
        print(
            f"[warning] No planner ID was found in PoE2DB or the PoB tree for {len(unmapped)} "
            f"allocatable nodes in {args.version}: {preview}. Empty entries remain reportable during export."
        )


if __name__ == "__main__":
    main()
