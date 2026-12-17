from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from hashlib import sha256
from html.parser import HTMLParser
import json
import os
import platform
from pathlib import Path
import re
import subprocess
from urllib.parse import unquote, urlsplit

from build_poe2db_item_localizations import CATALOGUES, DATA, ROOT, fetch

OUTPUT = DATA / "poe2db-unique-catalog.json"
VOID_TAGS = set("area base br col embed hr img input link meta param source track wbr".split())
ITEM_CARD = {"d-flex", "border-top", "rounded"}
GROUPS = {"implicitMod": "implicit", "explicitMod": "explicit", "mutatedMod": "mutated"}


@dataclass
class Element:
    tag: str
    attrs: dict[str, str | None]
    children: list[Element | str] = field(default_factory=list)

    @property
    def classes(self) -> set[str]:
        return set((self.attrs.get("class") or "").split())

    def find(self, class_name: str) -> list[Element]:
        children = [child for child in self.children if isinstance(child, Element)]
        return ([self] if class_name in self.classes else []) + [match for child in children for match in child.find(class_name)]

    def content(self) -> str:
        if "hidden" in self.attrs or self.classes & {"d-none", "visually-hidden"}:
            return ""
        if self.tag == "br":
            return "\n"
        return "".join(child if isinstance(child, str) else child.content() for child in self.children)

    def lines(self) -> list[str]:
        return [line for part in self.content().splitlines() if (line := " ".join(part.split()))]


class CardParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.cards: list[Element] = []
        self.stack: list[Element] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        element = Element(tag, dict(attrs))
        if self.stack:
            self.stack[-1].children.append(element)
        elif tag == "div" and ITEM_CARD <= element.classes:
            self.cards.append(element)
        else:
            return
        if tag not in VOID_TAGS:
            self.stack.append(element)

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.handle_starttag(tag, attrs)
        if tag not in VOID_TAGS:
            self.handle_endtag(tag)

    def handle_endtag(self, tag: str) -> None:
        for index in range(len(self.stack) - 1, -1, -1):
            if self.stack[index].tag == tag:
                del self.stack[index:]
                break

    def handle_data(self, data: str) -> None:
        if self.stack:
            self.stack[-1].children.append(data)


def parse_cards(html: str, locale: str) -> dict[str, list[dict]]:
    parser = CardParser()
    parser.feed(html)
    result = defaultdict(list)
    mutated = defaultdict(list)
    for card in parser.cards:
        labels = card.find("uniqueName")
        bases = card.find("uniqueTypeLine")
        if not labels:
            options = card.find("mutatedMod")
            links = [node for node in card.find("UniqueItem") if node.tag == "a"]
            if options and len(links) == 1:
                path = urlsplit(links[0].attrs.get("href") or "").path
                slug = unquote(path.removeprefix(f"/{locale}/"))
                if slug and "/" not in slug:
                    mutated[slug].extend(line for node in options for line in node.lines())
            continue
        if len(labels) != 1 or len(bases) != 1 or not labels[0].lines() or not bases[0].lines():
            continue
        # The item link may be nested under the card's image and text columns.
        anchor = next((node for node in descendants(card) if node.tag == "a" and node.find("uniqueName")), None)
        href = anchor.attrs.get("href") if anchor else None
        path = urlsplit(href or "").path
        prefix = f"/{locale}/"
        if not path.startswith(prefix) or not path[len(prefix):]:
            continue
        entry = {
            "name": labels[0].lines()[0],
            "base": bases[0].lines()[0],
            "requirements": [line for node in card.find("requirements") for line in node.lines()],
            "modifiers": {
                group: [line for node in card.find(class_name) for line in node.lines()]
                for class_name, group in GROUPS.items()
            },
        }
        slug = unquote(path[len(prefix):])
        if entry not in result[slug]:
            result[slug].append(entry)
    for slug, lines in mutated.items():
        if len(result.get(slug, [])) == 1:
            modifiers = result[slug][0]["modifiers"]
            modifiers["mutated"] = list(dict.fromkeys(modifiers["mutated"] + lines))
    return dict(result)


def descendants(element: Element):
    for child in element.children:
        if isinstance(child, Element):
            yield child
            yield from descendants(child)


def pob_presets(data: Path) -> set[tuple[str, str]]:
    presets = set()
    for path in (data / "Uniques").rglob("*.lua"):
        lua = path.read_text(encoding="utf-8-sig")
        for match in re.finditer(r"\[(=*)\[\s*([^\n]+)\n([^\n]+)\n.*?\]\1\]", lua, re.S):
            presets.add((match[2].strip().casefold(), match[3].strip().casefold()))
        variables = re.findall(r"table\.insert\(data\.uniques\.generated,\s*table\.concat\((\w+),", lua)
        for variable in variables:
            match = re.search(rf'local\s+{variable}\s*=\s*\{{\s*"([^"]+)"\s*,\s*"([^"]+)"', lua)
            if not match:
                raise ValueError(f"Could not identify the generated PoB preset {variable} in {path}")
            presets.add((match[1].casefold(), match[2].casefold()))
    if not presets:
        raise ValueError(f"No PoB unique presets found in {data}")
    return presets



# Translate only the range separator used by the source, leaving the bounds intact.
RANGE_SEPARATOR = re.compile(r"(?<=\d)\s*[\u2013\u2014]\s*(?=-?\d)")
REQUIREMENT = re.compile(r"Requires: Level (\d+)(?:, \d+ (?:Str|Dex|Int))*")


def item_candidate(card: dict) -> tuple[str, Counter] | None:
    requirements = card["requirements"]
    if len(requirements) > 1 or (requirements and not REQUIREMENT.fullmatch(requirements[0])):
        return None
    modifiers = card["modifiers"]
    if modifiers["mutated"]:
        return None
    lines = ["Rarity: UNIQUE", card["name"], card["base"]]
    if requirements:
        lines.append(f"LevelReq: {REQUIREMENT.match(requirements[0])[1]}")
        # Attribute requirements come from the base. Check them against the runtime below.
    lines.append(f"Implicits: {len(modifiers['implicit'])}")
    expected = Counter()
    for group in ("implicit", "explicit"):
        for text in modifiers[group]:
            text = RANGE_SEPARATOR.sub("-", text)
            lines.append(text)
            expected[group, text] += 1
    return ("\n".join(lines), expected) if expected else None


def normalize_candidates(bundle: Path, requests: dict[str, str]) -> dict[str, dict]:
    if not requests:
        return {}
    arch = {"amd64": "x64", "x86_64": "x64", "aarch64": "arm64"}.get(platform.machine().lower(), platform.machine().lower())
    platform_name = {"Windows": "win32", "Darwin": "darwin", "Linux": "linux"}[platform.system()]
    binary = "luajit.exe" if platform_name == "win32" else "luajit"
    bundled_executable = ROOT / "native" / "bin" / f"{platform_name}-{arch}" / binary
    executable = os.environ.get("SUPERPOE_LUAJIT_EXECUTABLE") or str(bundled_executable)
    process = subprocess.run(
        [executable, str(ROOT / "native" / "pob-lua-runner.lua"), str(bundle), str(ROOT / "public" / "superpoe-lua")],
        input="".join(json.dumps({"id": key, "type": "normalizeItem", "payload": {"raw": raw}}) + "\n" for key, raw in requests.items()),
        text=True, encoding="utf-8", capture_output=True, cwd=bundle, timeout=120, check=True,
    )
    responses = {}
    for line in process.stdout.splitlines():
        frame = json.loads(line)
        if frame.get("id") in requests:
            responses[frame["id"]] = frame.get("data") or {}
    if responses.keys() != requests.keys():
        raise ValueError("PoB did not return a result for every unique item")
    return responses


def verified_raw(card: dict, expected: Counter, response: dict) -> str | None:
    if not response.get("success"):
        return None
    view = response["view"]
    item = response["item"]
    if (view.get("name"), view.get("baseType"), view.get("rarity")) != (card["name"], card["base"], "UNIQUE"):
        return None
    requirements = {}
    if card["requirements"]:
        for segment in card["requirements"][0].removeprefix("Requires: ").split(", "):
            if segment.startswith("Level "):
                requirements["level"] = int(segment.split()[1])
            else:
                value, stat = segment.split()
                requirements[{"Str": "strength", "Dex": "dexterity", "Int": "intelligence"}[stat]] = int(value)
    raw_requirements = {line["key"].lower(): int(line["values"][0]) for line in view.get("requirements", [])}
    if requirements != raw_requirements:
        return None
    modifiers = item.get("modifierSupport", [])
    if any(not modifier.get("supported") for modifier in modifiers):
        return None
    if Counter((modifier["group"], modifier["text"]) for modifier in modifiers) != expected:
        return None
    return item.get("raw")


def add_verified_imports(entries: list[dict], bundle: Path) -> None:
    candidates = {}
    for entry in entries:
        candidate = item_candidate(entry["en"])
        if candidate:
            candidates[entry["id"]] = candidate
    normalized = normalize_candidates(bundle, {key: raw for key, (raw, _) in candidates.items()})
    first_pass = {}
    for entry in entries:
        key = entry["id"]
        if key in candidates and (raw := verified_raw(entry["en"], candidates[key][1], normalized[key])):
            first_pass[key] = raw
    round_trip = normalize_candidates(bundle, first_pass)
    for entry in entries:
        key = entry["id"]
        if key in first_pass and verified_raw(entry["en"], candidates[key][1], round_trip[key]) == first_pass[key]:
            entry["pobRaw"] = first_pass[key]

def main() -> None:
    parser = argparse.ArgumentParser(description="Build offline PoE2DB unique items and visible modifiers missing from bundled PoB")
    parser.add_argument("--page-cache", type=Path, help="Read saved us_Unique_item and cn_Unique_item HTML")
    args = parser.parse_args()
    catalogs, sources = {}, {}
    for locale, url in CATALOGUES.items():
        page = (args.page_cache / f"{locale}_Unique_item").read_bytes() if args.page_cache else fetch(url)
        catalogs[locale] = parse_cards(page.decode("utf-8"), locale)
        if not catalogs[locale]:
            raise ValueError(f"No PoE2DB unique cards found at {url}")
        sources[locale] = {"url": url, "sha256": sha256(page).hexdigest()}

    bundle = ROOT / "public" / "pob-lua"
    presets = pob_presets(bundle / "Data")
    entries = []
    for slug, cards in sorted(catalogs["us"].items()):
        localized = catalogs["cn"].get(slug, [])
        for index, card in enumerate(cards):
            if (card["name"].casefold(), card["base"].casefold()) in presets:
                continue
            # A shared slug can represent several cards. Only join unambiguous translations.
            cn = localized[0] if len(cards) == len(localized) == 1 else None
            entries.append({"id": f"{slug}:{index}", "slug": slug, "en": card, "zhCN": cn})

    add_verified_imports(entries, bundle)
    manifest = json.loads((bundle / "manifest.json").read_text(encoding="utf-8"))
    result = {"schemaVersion": 1, "pob": manifest["pob"], "sources": sources, "entries": entries}
    OUTPUT.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"[ok] PoE2DB unique catalog: {len(entries)} entries ({sum('pobRaw' in entry for entry in entries)} importable) from {sum(map(len, catalogs['us'].values()))} English cards -> {OUTPUT}")


if __name__ == "__main__":
    main()
