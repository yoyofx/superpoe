from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime, timezone
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path
import time
from urllib.parse import unquote, urlsplit
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "public" / "data"
OUTPUT = DATA / "poe2db-named-modifiers.json"
SITE = "https://poe2db.tw/"
USER_AGENT = "SuperPoE2 named modifier pipeline/1.0 (offline data sync)"
LOCALES = {"en": "us", "zh-CN": "cn", "zh-TW": "tw", "ko-KR": "kr"}
FAMILIES = {
    "affinity": "Affinity_Modifier",
    "mages-legacy": "Mages_Legacy",
}
VOID_TAGS = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}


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

    def find_tag(self, tag: str) -> list[Element]:
        children = [child for child in self.children if isinstance(child, Element)]
        return ([self] if self.tag == tag else []) + [match for child in children for match in child.find_tag(tag)]

    def content(self) -> str:
        if "hidden" in self.attrs or self.classes & {"d-none", "visually-hidden"}:
            return ""
        if self.tag == "br":
            return "\n"
        return "".join(child if isinstance(child, str) else child.content() for child in self.children)

    def lines(self) -> list[str]:
        return [line for part in self.content().splitlines() if (line := " ".join(part.split()))]


class TreeParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.root = Element("document", {})
        self.stack = [self.root]

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        element = Element(tag, dict(attrs))
        self.stack[-1].children.append(element)
        if tag not in VOID_TAGS:
            self.stack.append(element)

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.handle_starttag(tag, attrs)
        if tag not in VOID_TAGS:
            self.handle_endtag(tag)

    def handle_endtag(self, tag: str) -> None:
        for index in range(len(self.stack) - 1, 0, -1):
            if self.stack[index].tag == tag:
                del self.stack[index:]
                break

    def handle_data(self, data: str) -> None:
        self.stack[-1].children.append(data)


def clean(value: str) -> str:
    return " ".join(value.split())


def parse_affinity(html: str) -> dict[str, dict[str, str]]:
    parser = TreeParser()
    parser.feed(html)
    entries: dict[str, dict[str, str]] = {}
    for element in parser.root.find("flex-grow-1"):
        if not {"flex-grow-1", "ms-2"} <= element.classes:
            continue
        blocks = [child for child in element.children if isinstance(child, Element) and child.tag == "div"]
        if not any(clean(block.content()).lower().startswith("tag:") for block in blocks):
            continue
        name = clean("".join(child for child in element.children if isinstance(child, str)))
        if not name or not name.endswith("Affinity"):
            continue
        lines: list[str] = []
        for block in blocks:
            text = clean(block.content())
            if text:
                lines.append(text)
        if len(lines) < 2:
            continue
        entries[name] = {"description": "\n".join(lines)}
    return entries


def parse_mages_legacy(html: str) -> dict[str, dict[str, str]]:
    parser = TreeParser()
    parser.feed(html)
    entries: dict[str, dict[str, str]] = {}
    for card in parser.root.find("keywordPopups"):
        headers = card.find("card-header")
        bodies = card.find("keyword-body")
        if len(headers) != 1 or len(bodies) != 1:
            continue
        anchors = headers[0].find_tag("a")
        if len(anchors) != 1:
            continue
        name = clean(anchors[0].content())
        href = anchors[0].attrs.get("href") or ""
        slug = unquote(urlsplit(href).path.rsplit("/", 1)[-1])
        if not slug.startswith("Legacy_of_") or not name:
            continue
        description = clean(bodies[0].content())
        if description:
            entries[slug] = {"name": name, "description": description}
    return entries


PARSERS = {
    "affinity": parse_affinity,
    "mages-legacy": parse_mages_legacy,
}


def read_page(locale: str, page: str, cache: Path | None) -> bytes:
    if cache:
        path = cache / f"{locale}_{page}"
        if not path.is_file():
            raise ValueError(f"Missing cached page: {path}")
        return path.read_bytes()
    url = f"{SITE}{locale}/{page}"
    headers = {"User-Agent": USER_AGENT, "Accept": "text/html,*/*", "Referer": SITE}
    attempts = 2 if locale == "us" else 1
    last_error: HTTPError | URLError | TimeoutError | None = None
    for attempt in range(attempts):
        try:
            with urlopen(Request(url, headers=headers), timeout=45 if locale == "us" else 30) as response:
                return response.read()
        except (HTTPError, URLError, TimeoutError) as error:
            last_error = error
            if attempt + 1 < attempts:
                time.sleep(1)
    assert last_error is not None
    raise last_error


def parse_locale(family: str, locale: str, page: str, cache: Path | None) -> tuple[dict[str, dict[str, str]], dict[str, str]]:
    url = f"{SITE}{locale}/{page}"
    raw = read_page(locale, page, cache)
    parsed = PARSERS[family](raw.decode("utf-8"))
    if not parsed:
        raise ValueError(f"No named modifiers found at {url}")
    return parsed, {"url": url, "sha256": sha256(raw).hexdigest()}


def build_entries(cache: Path | None) -> tuple[dict[str, dict], dict[str, dict[str, dict[str, str]]]]:
    entries: dict[str, dict] = {}
    sources: dict[str, dict[str, dict[str, str]]] = {}
    for family, page in FAMILIES.items():
        parsed: dict[str, dict[str, dict[str, str]]] = {}
        family_sources: dict[str, dict[str, str]] = {}
        jobs = [(locale, code) for locale, code in LOCALES.items()]
        with ThreadPoolExecutor(max_workers=4) as pool:
            futures = {locale: pool.submit(parse_locale, family, code, page, cache) for locale, code in jobs}
            for locale, future in futures.items():
                try:
                    data, source = future.result()
                except Exception:
                    if locale == "en":
                        raise
                    continue
                parsed[locale] = data
                family_sources[locale] = source

        english = parsed["en"]
        for key, english_entry in sorted(english.items()):
            names = {"en": english_entry.get("name") or key}
            descriptions = {"en": english_entry["description"]}
            for locale in ("zh-CN", "zh-TW", "ko-KR"):
                localized = parsed.get(locale, {}).get(key)
                if not localized:
                    continue
                names[locale] = localized.get("name") or names["en"]
                descriptions[locale] = localized["description"]
            source = names["en"]
            if source in entries:
                raise ValueError(f"Duplicate named modifier: {source}")
            entries[source] = {
                "family": family,
                "source": source,
                "names": names,
                "descriptions": descriptions,
            }
        sources[family] = family_sources
    return entries, sources


def main() -> None:
    parser = argparse.ArgumentParser(description="Build offline descriptions for PoE2DB named modifier families")
    parser.add_argument("--page-cache", type=Path, help="Read saved <poe2db-locale>_<page> HTML files")
    args = parser.parse_args()
    entries, sources = build_entries(args.page_cache)
    result = {
        "schemaVersion": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "sources": sources,
        "entries": entries,
    }
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"[ok] PoE2DB named modifiers: {len(entries)} entries -> {OUTPUT}")


if __name__ == "__main__":
    main()
