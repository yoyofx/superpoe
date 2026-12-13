from __future__ import annotations

import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from html import unescape
import json
import re
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit

from sync_poe2db_item_icons import CatalogParser, MetaParser, fetch

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public" / "data" / "market-item-localizations.json"
TRADE_ITEMS = "https://www.pathofexile.com/api/trade2/data/items"
CN_TRADE_ITEMS = "https://poe.game.qq.com/api/trade2/data/items"
POE2DB = "https://poe2db.tw/"
LOCALES = {"zh-rCN": "cn", "zh-rTW": "tw"}
CATEGORY_PAGES = {
    "weapon.claw": ("Claws",),
    "weapon.dagger": ("Daggers",),
    "weapon.onesword": ("One_Hand_Swords",),
    "weapon.oneaxe": ("One_Hand_Axes",),
    "weapon.onemace": ("One_Hand_Maces",),
    "weapon.spear": ("Spears",),
    "weapon.flail": ("Flails",),
    "weapon.twosword": ("Two_Hand_Swords",),
    "weapon.twoaxe": ("Two_Hand_Axes",),
    "weapon.twomace": ("Two_Hand_Maces",),
    "weapon.warstaff": ("Quarterstaves",),
    "weapon.talisman": ("Talismans",),
    "weapon.bow": ("Bows",),
    "weapon.crossbow": ("Crossbows",),
    "weapon.wand": ("Wands",),
    "weapon.sceptre": ("Sceptres",),
    "weapon.staff": ("Staves",),
    "weapon.trap": ("Traps",),
    "armour.helmet": ("Helmets",),
    "armour.chest": ("Body_Armours",),
    "armour.gloves": ("Gloves",),
    "armour.boots": ("Boots",),
    "armour.quiver": ("Quivers",),
    "armour.shield": ("Shields", "Tower_Shields", "Armoured_Shields", "Crest_Shields", "Parrying_Shields", "Targes"),
    "armour.buckler": ("Bucklers",),
    "armour.focus": ("Foci",),
    "accessory.amulet": ("Amulets",),
    "accessory.ring": ("Rings",),
    "accessory.belt": ("Belts",),
    "flask": ("Flasks",),
    "flask.charm": ("Charms",),
    "jewel": ("Jewels",),
    "gem.activegem": ("Skill_Gems",),
    "gem.supportgem": ("Support_Gems",),
    "gem.metagem": ("Meta_Gems",),
    "currency": ("Currency",),
    "currency.rune": ("Runes",),
    "currency.soulcore": ("Soul_Core",),
    "currency.idol": ("Idol",),
    "currency.omen": ("Omens",),
    "currency.socketable": ("Congealed_Mist",),
    "map.waystone": ("Waystones",),
    "map.fragment": ("Map_Fragments",),
    "map.logbook": ("Expedition_Logbook",),
    "map.tablet": ("Tablets",),
    "map.barya": ("Djinn_Barya",),
    "map.ultimatum": ("Inscribed_Ultimatum",),
    "sanctum.relic": ("Relics",),
}
DETAIL_PAGES = {
    "Prospero's Coin": "Prosperos_Coin",
    "Hinekora's Will": "Hinekoras_Will",
    "Pale Sovereign's Demand": "Pale_Sovereigns_Demand",
    "Rogue's Marker": "Rogues_Marker",
    **{name: name.replace(" ", "_") for name in (
        "Incurable Hide", "Scarlet Hide", "Crimson Leather", "Bloodvial of Eldra", "Auric Gold", "Vermilion Gold",
        "Crimson Silver", "Bloodvial of Komaki", "Bloodvial of Rithva", "Albino Rhoa Feather", "Shattered Triskelion",
        "Abyss Tablet", "Breach Tablet", "Delirium Tablet", "Irradiated Tablet", "Overseer Tablet", "Temple Tablet",
        "Ritual Tablet", "Origin Core", "Origin Cradle", "Origin Spark",
    )},
}
DETAIL_HEADING = re.compile(r"<h3[^>]*>([^<]+)</h3>")
BASE_CLASS_CATEGORIES = {
    "One Hand Mace": "weapon.onemace", "LifeFlask": "flask.life", "ManaFlask": "flask.mana",
    "TowerAugmentation": "map.tablet", "ItemisedSanctum": "map.barya", "PinnacleKeyStackable": "map.bosskey",
    "UncutSkillGemStackable": "gem.activegem", "UncutSupportGemStackable": "gem.supportgem",
    "UncutReservationGemStackable": "gem.metagem", "Support Skill Gem": "gem.supportgem",
    "Active Skill Gem": "gem.activegem", "SoulCore": "currency.soulcore",
}
FILTER_GROUPS = {"accessory", "armour", "currency", "flask", "gem", "jewel", "map", "weapon"}
UNIQUE_LINK = re.compile(r'<a\b[^>]*\bhref="([^"]+)"[^>]*>\s*<span class="uniqueName">([^<]+)</span>')


def item_slug(url: str, href: str) -> str:
    link = urlsplit(urljoin(url, unescape(href)))
    prefix = urlsplit(url).path.rsplit("/", 1)[0] + "/"
    if link.netloc != "poe2db.tw" or not link.path.startswith(prefix) or link.query or link.fragment:
        return ""
    slug = unquote(link.path.removeprefix(prefix))
    return slug if "/" not in slug else ""


def page_labels(url: str, text: str) -> dict[str, set[str]]:
    labels: dict[str, set[str]] = defaultdict(set)
    if url.endswith("/Unique_item"):
        for href, label in UNIQUE_LINK.findall(text):
            if slug := item_slug(url, href):
                labels[slug].add(unescape(label).strip())
    else:
        parser = CatalogParser()
        parser.feed(text)
        for anchor in parser.anchors:
            slug = item_slug(url, anchor.href)
            label = " ".join("".join(anchor.text).split())
            if slug and label:
                labels[slug].add(label)
    if not labels:
        raise ValueError(f"No item links found on {url}")
    return labels


def detail_name(text: str) -> str:
    parser = MetaParser()
    parser.feed(text)
    return unescape(next(iter(DETAIL_HEADING.findall(text)), parser.values.get("og:title", ""))).strip()


def gem_categories(groups: dict[str, set[str]], language: str) -> dict[str, str]:
    skills = json.loads((OUTPUT.parent / "skill-catalog.json").read_text(encoding="utf-8"))["entries"]
    categories: dict[str, set[str]] = defaultdict(set)
    for skill in skills.values():
        label = skill["name"] if language == "en" else skill.get("localizedNames", {}).get(language, "")
        if not skill.get("gemIds") or "gem" not in groups.get(label, ()):
            continue
        if "meta" in skill.get("tags", ()):
            category = "gem.metagem"
        elif skill.get("gemType") == "Support":
            category = "gem.supportgem"
        else:
            category = "gem.activegem"
        categories[label].add(category)
    return resolved_categories(categories)


def stable_base_categories(groups: dict[str, set[str]]) -> dict[str, str]:
    root = OUTPUT.parent / "xiletrade" / "en-US"
    item_classes = json.loads((root / "ItemClassTwo.json").read_bytes())["item_class"]
    categories = {entry["id"]: BASE_CLASS_CATEGORIES.get(entry["id_origin"]) for entry in item_classes}
    bases = json.loads((root / "BasesTwo.json").read_bytes())["result"]
    matched: dict[str, set[str]] = defaultdict(set)
    for row in (row for group in bases for row in group["data"]):
        name = row.get("name_en")
        category = categories.get(row.get("id_class"))
        if name and category and category.split(".")[0] in groups.get(name, ()):
            matched[name].add(category)
    return resolved_categories(matched)


def add_group_categories(names: dict[str, str], groups: dict[str, set[str]]) -> None:
    for name, ids in groups.items():
        if name in names or len(ids) != 1:
            continue
        group = next(iter(ids))
        if group in FILTER_GROUPS:
            names[name] = group
        elif group == "sanctum":
            names[name] = "sanctum.relic"


def official_names(path: Path | None, url: str) -> tuple[set[str], dict[str, set[str]]]:
    payload = json.loads(path.read_bytes() if path else fetch(url))
    names = set()
    groups: dict[str, set[str]] = defaultdict(set)
    for group in payload["result"]:
        for entry in group["entries"]:
            for key in ("type", "name"):
                if isinstance(entry.get(key), str) and entry[key]:
                    names.add(entry[key])
            if isinstance(entry.get("type"), str) and entry["type"]:
                groups[entry["type"]].add(group["id"])
    if not names:
        raise ValueError(f"Trade2 item directory was empty: {url}")
    return names, groups


def resolved_categories(categories: dict[str, set[str]]) -> dict[str, str]:
    result = {}
    for name, options in sorted(categories.items()):
        specific = {option for option in options if not any(other.startswith(option + ".") for other in options)}
        if len(specific) == 1:
            result[name] = next(iter(specific))
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description="Build localized names and category mappings for market search.")
    parser.add_argument("--trade-items", type=Path, help="Saved international Trade2 item directory response")
    parser.add_argument("--cn-trade-items", type=Path, help="Saved mainland Trade2 item directory response")
    parser.add_argument("--page-cache", type=Path, help="Directory containing saved {locale}-{page}.html files")
    args = parser.parse_args()
    english, en_groups = official_names(args.trade_items, TRADE_ITEMS)
    simplified, cn_groups = official_names(args.cn_trade_items, CN_TRADE_ITEMS)
    categories = {page: category for category, pages in CATEGORY_PAGES.items() for page in pages}
    urls = {(locale, page): f"{POE2DB}{locale}/{page}"
            for page in (*categories, "Unique_item") for locale in ("us", *LOCALES.values())}

    def load(locale: str, page: str) -> str:
        cached = args.page_cache / f"{locale}-{page}.html" if args.page_cache else None
        return cached.read_text(encoding="utf-8") if cached and cached.is_file() else fetch(f"{POE2DB}{locale}/{page}").decode("utf-8")

    detail_pages = {name: slug for name, slug in DETAIL_PAGES.items() if name in english}
    detail_urls = {(locale, slug): f"{POE2DB}{locale}/{slug}"
                   for slug in detail_pages.values() for locale in ("us", *LOCALES.values())}
    with ThreadPoolExecutor(max_workers=8) as executor:
        pages = dict(zip(urls, executor.map(lambda key: page_labels(urls[key], load(*key)), urls), strict=True))
        details = dict(zip(detail_urls, executor.map(lambda key: detail_name(load(*key)), detail_urls), strict=True))

    lookup = {}
    english_categories: dict[str, set[str]] = defaultdict(set)
    simplified_categories: dict[str, set[str]] = defaultdict(set)
    for language, locale in LOCALES.items():
        translations: dict[str, set[str]] = defaultdict(set)
        for page in (*categories, "Unique_item"):
            localized = pages[locale, page]
            for slug, labels in pages["us", page].items():
                for name in labels & english:
                    translations[name].update(label for label in localized.get(slug, ())
                                              if re.search(r"[\u3400-\u9fff]", label))
            category = categories.get(page)
            if not category:
                continue
            group = category.split(".")[0]
            for labels in pages["us", page].values():
                for name in labels & en_groups.keys():
                    if group in en_groups[name]:
                        english_categories[name].add(category)
            if locale == "cn":
                for labels in localized.values():
                    for name in labels & simplified & cn_groups.keys():
                        if group in cn_groups[name]:
                            simplified_categories[name].add(category)
        for name, slug in detail_pages.items():
            label = details[locale, slug]
            # Shattered Triskelion is a wiki article whose title carries the same fixed page identity.
            if re.search(r"[\u3400-\u9fff]", label) and (details["us", slug] == name or name == "Shattered Triskelion"):
                translations[name].add(label)
        lookup[language] = {name: next(iter(labels)) for name, labels in sorted(translations.items()) if len(labels) == 1}
        if not lookup[language]:
            raise ValueError(f"No unambiguous item names found for {language}")

    mapped_en = {**stable_base_categories(en_groups), **resolved_categories(english_categories),
                 **gem_categories(en_groups, "en")}
    mapped_cn = {**resolved_categories(simplified_categories), **gem_categories(cn_groups, "zh-rCN")}
    for english_name, category in mapped_en.items():
        localized = lookup["zh-rCN"].get(english_name)
        if localized in cn_groups and category.split(".")[0] in cn_groups[localized]:
            mapped_cn.setdefault(localized, category)
    add_group_categories(mapped_en, en_groups)
    add_group_categories(mapped_cn, cn_groups)
    document = {
        "sources": {"tradeItems": TRADE_ITEMS, "cnTradeItems": CN_TRADE_ITEMS,
                    "localizedPages": [*urls.values(), *detail_urls.values()]},
        "lookup": lookup,
        "categories": {"en": dict(sorted(mapped_en.items())), "zh-rCN": dict(sorted(mapped_cn.items()))},
    }
    with OUTPUT.open("w", encoding="utf-8", newline="\n") as output:
        json.dump(document, output, ensure_ascii=False, indent=2)
        output.write("\n")
    for language, translations in lookup.items():
        print(f"{language}: {len(translations)} item names")
    for language, mapped in document["categories"].items():
        print(f"{language}: {len(mapped)} category mappings")


if __name__ == "__main__":
    main()
