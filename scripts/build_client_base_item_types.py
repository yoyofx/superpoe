from __future__ import annotations

import argparse
import json
import struct
from datetime import date
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public" / "data" / "client-base-item-types.json"


def normalize_version(value: str) -> str:
    return value.strip().replace("_", ".")


def read_utf16le(data: bytes, offset: int) -> str:
    if offset < 0 or offset >= len(data):
        return ""
    end = offset
    while end + 1 < len(data) and not (data[end] == 0 and data[end + 1] == 0):
        end += 2
    try:
        return data[offset:end].decode("utf-16-le")
    except UnicodeDecodeError:
        return ""


def names_from_datc64(path: Path) -> list[str]:
    data = path.read_bytes()
    if len(data) < 40:
        raise ValueError(f"{path} is too small to be BaseItemTypes.datc64")
    row_count = struct.unpack_from("<I", data, 0)[0]
    magic = data.find(b"\xbb" * 8)
    if row_count <= 0 or magic <= 4 or (magic - 4) % row_count:
        raise ValueError(f"{path} has an unsupported datc64 layout")

    row_size = (magic - 4) // row_count
    data_start = magic + 8
    names: set[str] = set()
    items = 0
    for row in range(row_count):
        start = 4 + row * row_size
        metadata_pointer = struct.unpack_from("<Q", data, start)[0]
        name_pointer = struct.unpack_from("<Q", data, start + 32)[0]
        metadata = read_utf16le(data, data_start + metadata_pointer - 8)
        name = read_utf16le(data, data_start + name_pointer - 8)
        if not metadata.startswith("Metadata/Items/"):
            continue
        items += 1
        if name and not name.startswith("Metadata/"):
            names.add(name)

    if items < 1000 or len(names) < 1000:
        raise ValueError(f"{path} did not yield a usable BaseItemTypes table")
    return sorted(names, key=lambda value: (value.casefold(), value))


def names_from_jsonl(path: Path) -> list[str]:
    names: set[str] = set()
    for line_number, line in enumerate(path.read_text(encoding="utf-8-sig").splitlines(), 1):
        if not line.strip():
            continue
        try:
            record = json.loads(line)
        except json.JSONDecodeError as error:
            raise ValueError(f"{path}:{line_number}: invalid JSON: {error}") from error
        name = record.get("Name") or record.get("name")
        if isinstance(name, str) and name.strip() and not name.startswith("Metadata/"):
            names.add(name.strip())
    if len(names) < 1000:
        raise ValueError(f"{path} did not yield a usable BaseItemTypes table")
    return sorted(names, key=lambda value: (value.casefold(), value))


def resolve_input(path: Path) -> tuple[list[str], str]:
    if path.is_dir():
        candidates = [path / "us" / "BaseItemTypes.jsonl", path / "BaseItemTypes.jsonl"]
        for candidate in candidates:
            if candidate.is_file():
                return names_from_jsonl(candidate), "Path of Exile 2 client BaseItemTypes (us)"
        raise FileNotFoundError(f"{path} does not contain us/BaseItemTypes.jsonl")
    if path.suffix.lower() == ".jsonl":
        return names_from_jsonl(path), "Path of Exile 2 client BaseItemTypes (us)"
    return names_from_datc64(path), "Path of Exile 2 client BaseItemTypes"


def main() -> None:
    parser = argparse.ArgumentParser(description="Build the versioned client BaseItemTypes registry")
    parser.add_argument("source", type=Path, help="BaseItemTypes.jsonl, client directory, or BaseItemTypes.datc64")
    parser.add_argument("--version", default="1.0", help="Game version key, for example 1.0")
    parser.add_argument("--captured-at", default=date.today().isoformat(), help="Capture date recorded in the output")
    args = parser.parse_args()

    version = normalize_version(args.version)
    names, source = resolve_input(args.source.resolve())
    document = json.loads(OUTPUT.read_text(encoding="utf-8")) if OUTPUT.is_file() else {}
    versions = document.get("versions") if isinstance(document.get("versions"), dict) else {}
    versions[version] = {
        "capturedAt": args.captured_at,
        "source": source,
        "count": len(names),
        "baseTypes": names,
    }
    output = {
        "schemaVersion": 1,
        "current": version,
        "versions": dict(sorted(versions.items())),
    }
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[ok] client BaseItemTypes {version}: {len(names)} names -> {OUTPUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
