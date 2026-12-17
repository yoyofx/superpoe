from __future__ import annotations

import argparse
from collections import defaultdict
import csv
import json
from pathlib import Path

from build_market_item_localizations import POE2DB, ROOT, page_labels
from sync_poe2db_item_icons import fetch

DATA = ROOT / "public" / "data"
OUTPUT = DATA / "poe2db-item-localizations.json"
CATALOGUES = {lang: f"{POE2DB}{lang}/Unique_item" for lang in ("us", "cn")}
BASE_SOURCE = f"{POE2DB}cn/Svalinn"
BASE_NAMES = {
    "Crucible Tower Shield": "熔铸塔盾",
    "Runemastered Crucible Tower Shield": "符文师匠熔铸塔盾",
}


def build_lookup(page_cache: Path | None) -> dict[str, str]:
    catalogues = {}
    for lang, url in CATALOGUES.items():
        text = (page_cache / f"{lang}_Unique_item").read_text(encoding="utf-8") if page_cache else fetch(url).decode("utf-8")
        catalogues[lang] = page_labels(url, text)

    english, chinese = catalogues["us"], catalogues["cn"]
    pairs: dict[str, set[str]] = defaultdict(set)
    for slug, names in english.items():
        labels = chinese.get(slug, set())
        if len(names) == len(labels) == 1:
            pairs[next(iter(names))].update(labels)
    if not pairs:
        raise ValueError("No matching PoE2DB unique item names found")

    with (DATA / "Translate/zh-rCN/Uniques.txt.csv").open(encoding="utf-8-sig", newline="") as source:
        primary = {row[0].strip().casefold() for row in csv.reader(source) if len(row) >= 2 and row[1].strip()}

    lookup = dict(BASE_NAMES)
    for name, labels in sorted(pairs.items()):
        if name and len(labels) == 1 and name.casefold() not in primary:
            label = next(iter(labels))
            if label and label != name and any("\u3400" <= char <= "\u9fff" for char in label):
                lookup.setdefault(name, label)
    return lookup


def main() -> None:
    parser = argparse.ArgumentParser(description="Build offline simplified Chinese names for missing PoE2DB uniques")
    parser.add_argument("--page-cache", type=Path, help="Read saved us_Unique_item and cn_Unique_item HTML")
    args = parser.parse_args()
    lookup = build_lookup(args.page_cache)
    result = {"locale": "zh-rCN", "sources": [BASE_SOURCE, *CATALOGUES.values()], "lookup": lookup}
    OUTPUT.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"[ok] PoE2DB item names: {len(lookup) - len(BASE_NAMES)} uniques and {len(BASE_NAMES)} bases -> {OUTPUT}")


if __name__ == "__main__":
    main()
