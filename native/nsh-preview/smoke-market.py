"""Exercise the integrated NSH marketplace via native UI Automation and loopback only."""

import argparse
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from collections import Counter
from copy import deepcopy
from hashlib import sha1, sha256
from base64 import b64encode, urlsafe_b64encode
from gzip import compress
import json
from math import isclose
from pathlib import Path
import runpy
from socket import SHUT_RDWR
import subprocess
import struct
import tempfile
from threading import Lock, Thread
from time import monotonic, sleep, time_ns
from urllib.parse import parse_qs, quote as url_quote, urlsplit

ROOT = Path(__file__).resolve().parent
COOKIE = "superpoe_market_fixture"
REALMS = ("cn", "global")
LOCAL_FAVORITE_PHASES = (
    "favorites-search", "favorites-folders", "favorites-move", "favorites-folder-backup",
    "favorites-folder-rename", "favorites-folder-delete", "favorites-folder-move", "favorites-folder-order", "favorites-tags", "favorites-archive", "favorites-delete",
    "favorites-archive-backup", "favorites-tags-backup", "favorites-note", "favorites-note-backup",
)
LEAGUE = "Fixture%20%2B%20%E8%B5%9B%E5%AD%A3"
LIBRARY_LEAGUE = "Fixture + 赛季"
FAVORITE_ID = "favorite-shared-id"
PRICE_LEAGUES = {"cn": "China Price Fixture", "global": "Global Price Fixture"}
PRICE_BASES = {"cn": "紫晶戒指", "global": "Amethyst Ring"}
LOCALIZED_PRICE_BASES = {"cn": "金光戒指", "global": "Gold Ring"}
PRICE_IDS = ("priced-first", "priced-second", "wrong-base", "wrong-league", "duplicate-price")
PRICE_DETAILS_PHASE = "price-listing-details"
PRICE_FAVORITE_PHASE = "price-listing-favorite"
PRICE_OPEN_PHASE = "price-listing-open"
PRICE_VISIT_PHASE = "price-listing-visit"
PRICE_UNIQUE_PHASE = "price-unique-name"
PRICE_FOIL_PHASE = "price-unique-foil"
PRICE_FOIL_POB_PHASE = "foil-favorite-pob"
PRICE_MULTILINE_PHASE = "price-multiline-affixes"
PRICE_CORRUPTED_BLOOD_PHASE = "price-corrupted-blood"
PRICE_GEMINI_SURGE_PHASE = "price-gemini-surge"
PRICE_ATTACK_PHYSICAL_PHASE = "price-attack-physical"
PRICE_PHYSICAL_THORNS_PHASE = "price-physical-thorns"
PRICE_ATTACK_CHAOS_PHASE = "price-attack-chaos"
PRICE_ATTACK_FIRE_PHASE = "price-attack-fire"
PRICE_ATTACK_COLD_PHASE = "price-attack-cold"
PRICE_ATTACK_LIGHTNING_PHASE = "price-attack-lightning"
PRICE_LOCAL_LIGHTNING_PHASE = "price-local-lightning"
PRICE_LOCAL_COLD_PHASE = "price-local-cold"
PRICE_LOCAL_FIRE_PHASE = "price-local-fire"
PRICE_LOCAL_PHYSICAL_PHASE = "price-local-physical"
PRICE_LOCAL_ATTACK_SPEED_PHASE = "price-local-attack-speed"
PRICE_LOCAL_ACCURACY_PHASE = "price-local-accuracy"
PRICE_LOCAL_EVASION_PHASE = "price-local-evasion"
PRICE_LOCAL_FLAT_EVASION_PHASE = "price-local-flat-evasion"
PRICE_LOCAL_ARMOUR_PHASE = "price-local-armour"
PRICE_LOCAL_FLAT_ARMOUR_PHASE = "price-local-flat-armour"
PRICE_LOCAL_ENERGY_SHIELD_PHASE = "price-local-energy-shield"
PRICE_LOCAL_FLAT_ENERGY_SHIELD_PHASE = "price-local-flat-energy-shield"
PRICE_LOCAL_BLOCK_PHASE = "price-local-block"
PRICE_ADDED_BLOCK_PHASE = "price-added-block"
PRICE_MAXIMUM_BLOCK_PHASE = "price-maximum-block"
PRICE_NEGATIVE_MAXIMUM_BLOCK_PHASE = "price-negative-maximum-block"
PRICE_LOCAL_POISON_PHASE = "price-local-poison"
PRICE_GLOBAL_POISON_PHASE = "price-global-poison"
PRICE_POISON_PHASES = (PRICE_LOCAL_POISON_PHASE, PRICE_GLOBAL_POISON_PHASE)
PRICE_FLASK_DURATION_PHASE = "price-flask-duration"
PRICE_CHARM_DURATION_PHASE = "price-charm-duration"
PRICE_DURATION_PHASES = (PRICE_FLASK_DURATION_PHASE, PRICE_CHARM_DURATION_PHASE)
PRICE_BELT_CHARM_SLOTS_PHASE = "price-belt-charm-slots"
PRICE_HELMET_CHARM_SLOTS_PHASE = "price-helmet-charm-slots"
PRICE_CHARM_SLOT_PHASES = (PRICE_BELT_CHARM_SLOTS_PHASE, PRICE_HELMET_CHARM_SLOTS_PHASE)
PRICE_EXPERIENCE_GAIN_PHASE = "price-experience-gain"
PRICE_SHIELD_MANA_LOSS_PHASE = "price-shield-mana-loss"
PRICE_JEWEL_MANA_RECOVERY_PHASE = "price-jewel-mana-recovery"
PRICE_MANA_ON_KILL_PHASES = (PRICE_SHIELD_MANA_LOSS_PHASE, PRICE_JEWEL_MANA_RECOVERY_PHASE)
PRICE_DELIRIUM_SOURCE_PHASE = "price-delirium-source-gate"
PRICE_DELIRIUM_TABLET_PHASE = "price-delirium-tablet"
PRICE_LOCAL_WEAPON_DAMAGE_PHASES = (
    PRICE_LOCAL_LIGHTNING_PHASE, PRICE_LOCAL_COLD_PHASE, PRICE_LOCAL_FIRE_PHASE, PRICE_LOCAL_PHYSICAL_PHASE,
)
PRICE_LOCAL_SINGLE_ROLL_PHASES = (
    PRICE_LOCAL_ATTACK_SPEED_PHASE, PRICE_LOCAL_ACCURACY_PHASE, PRICE_LOCAL_EVASION_PHASE,
    PRICE_LOCAL_FLAT_EVASION_PHASE, PRICE_LOCAL_ARMOUR_PHASE, PRICE_LOCAL_FLAT_ARMOUR_PHASE,
    PRICE_LOCAL_ENERGY_SHIELD_PHASE, PRICE_LOCAL_FLAT_ENERGY_SHIELD_PHASE, PRICE_LOCAL_BLOCK_PHASE,
)
PRICE_SCOPED_ROLL_PHASES = (*PRICE_LOCAL_WEAPON_DAMAGE_PHASES, *PRICE_LOCAL_SINGLE_ROLL_PHASES, *PRICE_POISON_PHASES,
                            PRICE_EXPERIENCE_GAIN_PHASE)
PRICE_ONE_LINE_ROLL_PHASES = (
    PRICE_ATTACK_PHYSICAL_PHASE, PRICE_PHYSICAL_THORNS_PHASE, PRICE_ATTACK_CHAOS_PHASE,
    PRICE_ATTACK_FIRE_PHASE, PRICE_ATTACK_COLD_PHASE, PRICE_ATTACK_LIGHTNING_PHASE, *PRICE_SCOPED_ROLL_PHASES,
    PRICE_ADDED_BLOCK_PHASE, PRICE_MAXIMUM_BLOCK_PHASE, PRICE_NEGATIVE_MAXIMUM_BLOCK_PHASE,
    *PRICE_DURATION_PHASES, *PRICE_CHARM_SLOT_PHASES, *PRICE_MANA_ON_KILL_PHASES, PRICE_DELIRIUM_TABLET_PHASE,
)
PRICE_SAME_TEXT_IMPLICIT_PHASES = (PRICE_ATTACK_FIRE_PHASE, PRICE_ADDED_BLOCK_PHASE)
PRICE_OPTION_PHASE = "price-fixed-option"
PRICE_LEGACY_PHASE = "price-legacy-amethyst"
PRICE_OPTION_PHASES = (PRICE_OPTION_PHASE, PRICE_LEGACY_PHASE)
PRICE_REVIEW_STEPS = {
    PRICE_MULTILINE_PHASE: ("missing-stat", "reviewed"),
    PRICE_CORRUPTED_BLOOD_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_GEMINI_SURGE_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_ATTACK_PHYSICAL_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_PHYSICAL_THORNS_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_ATTACK_CHAOS_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_ATTACK_FIRE_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_ATTACK_COLD_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_ATTACK_LIGHTNING_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_LOCAL_LIGHTNING_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_LOCAL_COLD_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_LOCAL_FIRE_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_LOCAL_PHYSICAL_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_LOCAL_ATTACK_SPEED_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_LOCAL_ACCURACY_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_LOCAL_EVASION_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_LOCAL_FLAT_EVASION_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_LOCAL_ARMOUR_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_LOCAL_FLAT_ARMOUR_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_LOCAL_ENERGY_SHIELD_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_LOCAL_FLAT_ENERGY_SHIELD_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_LOCAL_BLOCK_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_ADDED_BLOCK_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_MAXIMUM_BLOCK_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_NEGATIVE_MAXIMUM_BLOCK_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_LOCAL_POISON_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_GLOBAL_POISON_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_FLASK_DURATION_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_CHARM_DURATION_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_BELT_CHARM_SLOTS_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_HELMET_CHARM_SLOTS_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_EXPERIENCE_GAIN_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_SHIELD_MANA_LOSS_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_JEWEL_MANA_RECOVERY_PHASE: ("missing-stat", "default", "reviewed"),
    PRICE_DELIRIUM_SOURCE_PHASE: (),
    PRICE_DELIRIUM_TABLET_PHASE: ("missing-base", "missing-stat-direct", "missing-stat", "default", "reviewed"),
    PRICE_OPTION_PHASE: ("missing-option", "reviewed"),
    PRICE_LEGACY_PHASE: ("missing-option", "ambiguous-option", "reviewed"),
}
PRICE_NAMED_PHASES = (PRICE_UNIQUE_PHASE, PRICE_FOIL_PHASE, PRICE_FOIL_POB_PHASE, *PRICE_REVIEW_STEPS)
PRICE_FOIL_RECHECKS = {"reject-favorite": "first", "favorite": "first", "reject-visit": "first", "visit": "second"}
PRICE_UNIQUE_ID = "unique-exact"
PRICE_UNIQUE_FAULTS = ("wrong-name", "wrong-base", "wrong-realm", "wrong-league", "wrong-query", "wrong-rarity",
                       "unidentified", "foil", "missing-league")
WORKBENCH_SOURCE_PHASE = "equipment-workbench-source"
WORKBENCH_SOURCE_LEAGUES = {"cn": "Source + 国服", "global": "Source + 国际服"}
WORKBENCH_SIMILAR_PHASE = "equipment-workbench-similar"
WORKBENCH_SIMILAR_CASES = {
    "build": ("global", "Similar + Local League", "Amethyst Ring", 81),
    "custom": ("global", "Similar + Local League", "Gold Ring", 92),
    "favorite-global": ("global", WORKBENCH_SOURCE_LEAGUES["global"], "Amethyst Ring", 20),
    "favorite-cn": ("cn", WORKBENCH_SOURCE_LEAGUES["cn"], PRICE_BASES["cn"], 125),
}
PRICE_LISTING_PHASES = (PRICE_DETAILS_PHASE, PRICE_FAVORITE_PHASE, PRICE_OPEN_PHASE, PRICE_VISIT_PHASE)
PRICE_OPEN_LEAGUES = {realm: f"{league} + 赛季" for realm, league in PRICE_LEAGUES.items()}
FIND_BETTER_PHASE = "find-better"
FIND_BETTER_COMPARISON_PHASE = "find-better-comparison"
FIND_BETTER_PAGES_PHASE = "find-better-pages"
FIND_BETTER_DETAILS_PHASE = "find-better-details"
FIND_BETTER_THRESHOLD_PHASE = "find-better-threshold"
FIND_BETTER_VISIT_PHASE = "find-better-visit"
FIND_BETTER_OPEN_PHASE = "find-better-open"
FIND_BETTER_FAVORITE_PHASES = ("find-better-favorite", "find-better-favorite-restart")
FIND_BETTER_FAVORITE_STEPS = ("wrong-listing", "wrong-realm", "wrong-league", "wrong-query", "save")
FIND_BETTER_THRESHOLD_PHASES = (FIND_BETTER_THRESHOLD_PHASE, FIND_BETTER_VISIT_PHASE)
FIND_BETTER_PAGING_PHASES = (FIND_BETTER_PAGES_PHASE, FIND_BETTER_DETAILS_PHASE)
FIND_BETTER_PHASES = (FIND_BETTER_PHASE, FIND_BETTER_COMPARISON_PHASE, *FIND_BETTER_PAGING_PHASES,
                      *FIND_BETTER_THRESHOLD_PHASES, FIND_BETTER_FAVORITE_PHASES[0], FIND_BETTER_OPEN_PHASE)
FIND_BETTER_STABLE_TOTAL = 125
FIND_BETTER_IDS = ("candidate-shared", "candidate-wrong-league", "candidate-wrong-realm")
FIND_BETTER_COMPARISON_IDS = (FIND_BETTER_IDS[0], "candidate-unsupported", "candidate-second", *FIND_BETTER_IDS[1:])
FIND_BETTER_PAGE_ONE = ("candidate-shared", *(f"candidate-missing-{index}" for index in range(1, 10)))
FIND_BETTER_PAGE_TWO = ("candidate-second", *FIND_BETTER_IDS[1:], "candidate-old-query", "candidate-duplicate")
FIND_BETTER_NARROW_IDS = (*FIND_BETTER_PAGE_ONE, "candidate-narrow-missing", "candidate-second")
FIND_BETTER_CAP_IDS = ("candidate-shared", "candidate-fallback", *(f"candidate-cap-{index}" for index in range(1, 10)))
FIND_BETTER_PROBE_WEIGHT = 128
PRICE_DETAIL_IDS = (*PRICE_IDS, "wrong-realm", "wrong-item-realm", "no-league")
PRICE_FILTER_PHASES = {
    "price-item-states": ("direct", "reviewed", "cleared"),
    "price-trade-filters": ("direct", "currency", "reviewed", "cleared"),
}
MANA_STAT = "explicit.stat_1050105434"
LIVE_ID = "shared-live-listing"
LIVE_TOKEN = "fixture.result.token"
BACKGROUND_ID = "background-live-listing"
BACKGROUND_TOKEN = "fixture.background.token"
LATE_TOKEN = "fixture.afterstop.token"
LIVE_FETCH_PHASE = "live-fetch-recovery"
LIVE_FETCH_STOPS = ("401", "403", "429", "malformed", "redirect")
LIVE_RATE_STATUS_PHASE = "live-rate-status"
LIVE_FAULT_MODES = {
    LIVE_FETCH_PHASE: ("recover", *LIVE_FETCH_STOPS),
    LIVE_RATE_STATUS_PHASE: ("search-429", "429", "ws-1013", "rate-resume"),
}
LIVE_RATE_RESUMED_ID = "after-rate-limit"
LIVE_STATUS_FIXTURE_MARKER = "fixture-rate-unrecorded-content"
LIVE_FETCH_LISTINGS = {
    "before-fetch-drop": "Verified before the Fetch disconnect",
    "interrupted-fetch": "Verified after re-delivery",
    "after-fetch-drop": "Verified after Live reconnect",
}


def ordered_weighted_query(body):
    """PoB does not prescribe an order among the terms of a weighted sum."""
    normalized = deepcopy(body)
    group = normalized["query"]["stats"][0]
    group["filters"].sort(key=lambda item: json.dumps(item, sort_keys=True))
    return normalized


def favorite_mod(realm):
    return "+20 to maximum Mana" if realm == "global" else "Fixture modifier PoB must not treat as supported"


def search_body(realm):
    return {"query": {"name": f"chosen-{realm}"}, "sort": {"price": "asc"}}


ELECTRON_SEARCH_RESTORE_PHASE = "electron-search-restore"
ELECTRON_LIVE_RESTORE_PHASE = "electron-live-restore"
MULTI_SEARCH_PHASES = ("multi-search-save", "multi-search-restart")
SEARCH_FOLDER_PHASES = ("search-folders", "search-folders-restart")
SEARCH_FOLDER_RENAME_PHASES = ("search-folder-rename", "search-folder-rename-restart")
SEARCH_FOLDER_DELETE_PHASES = ("search-folder-delete", "search-folder-delete-restart")
SEARCH_FOLDER_NEST_PHASES = ("search-folder-nest", "search-folder-nest-restart")
SEARCH_FOLDER_MOVE_PHASES = ("search-folder-move", "search-folder-move-restart")
SEARCH_FOLDER_ORDER_PHASES = ("search-folder-order", "search-folder-order-restart")
SEARCH_CARD_ORDER_PHASES = ("search-card-order", "search-card-order-restart")
SEARCH_FOLDER_BACKUP_PHASE = "search-folder-backup"
SEARCH_MANAGE_PHASES = ("search-manage", "search-manage-delete", "search-manage-deleted")
MANAGED_SEARCH_LEAGUE = "Updated League"
SEARCH_CODE_PHASES = ("search-code-refresh", "search-code-refresh-restart")
SEARCH_CODE_LEAGUES = {"global": "Global + Past League", "cn": "China + Past League"}
CODE_ONLY_LEAGUE = "Unrelated League"
SEARCH_FOLDER_EDIT_PHASES = (*SEARCH_FOLDER_RENAME_PHASES, *SEARCH_FOLDER_DELETE_PHASES, *SEARCH_FOLDER_NEST_PHASES,
                             *SEARCH_FOLDER_MOVE_PHASES, *SEARCH_FOLDER_ORDER_PHASES, *SEARCH_CARD_ORDER_PHASES)
MULTI_LIVE_PHASES = ("multi-live", "multi-live-restart")
LIVE_PRIORITY_PHASES = ("live-priority", "live-priority-restart")
LIVE_OVERLAY_PRIORITY_PHASE = "live-overlay-priority"
OVERLAY_PRIORITY_IDS = {"high": (*(f"high-{index}" for index in range(1, 6)), "rank-shared"),
                        "normal": ("normal-only",), "low": ("low-only", "rank-shared")}
LIVE_BATCH_PHASES = ("live-batches", "live-batches-restart")
LIVE_COMPLETE_PHASES = ("live-complete", "live-complete-restart")
LIVE_DELETE_PHASES = ("live-delete", "live-delete-restart")
LIVE_SYNC_PHASES = ("live-sync", "live-sync-restart")
LIVE_SYNC_LEAGUE = "Updated League"
LIVE_HISTORY_PHASES = ("live-history", "live-history-restart")
LIVE_SOUND_PHASES = ("live-alert-sound", "live-alert-sound-restart")
LIVE_VISIT_PHASES = ("live-visit-hideout", "live-visit-hideout-restart")
VISIT_LEAGUES = {"cn": "China + Past League", "global": "Global + Past League"}
VISIT_LISTINGS = {"cn": ("no-token", "other-id", "same-listing"), "global": ("gone", "wrong-season", "same-listing")}
LIVE_BATCH_FIXTURE_PHASES = (*LIVE_BATCH_PHASES, *LIVE_COMPLETE_PHASES, *LIVE_DELETE_PHASES, *LIVE_HISTORY_PHASES, *LIVE_SOUND_PHASES)
LIVE_BATCH_ACTIVE_PHASES = (LIVE_BATCH_PHASES[0], LIVE_COMPLETE_PHASES[0], LIVE_DELETE_PHASES[0], LIVE_HISTORY_PHASES[0], LIVE_SOUND_PHASES[0])
LIVE_BATCH_IDS = {"global-old": ("batch-shared", "old-only"),
                  "global-new": (*(f"new-{i:02}" for i in range(1, 12)), "batch-shared")}
LIVE_BATCH_TOKEN = "fixture.batch.token"
LIVE_BATCH_LATER = ("later-first", "later-second")
MULTI_LIVE_KEYS = tuple(f"{realm}-{kind}" for realm in REALMS for kind in ("old", "new"))


def second_search_body(realm):
    return {"query": {"name": f"second-{realm}"}, "sort": {"price": "desc"}}


def overlay_priority_body(priority):
    return {"query": {"name": f"priority-{priority}"}, "sort": {"price": "asc"}}


def restored_search_body(realm, mode):
    use_local = (mode == "conflict" and realm == "global") or realm == "cn"
    name = f"local-{realm}" if use_local else f"electron-{realm}"
    return {"query": {"name": name}, "sort": {"price": "asc"}}


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def handle(self):
        try:
            super().handle()
        except ConnectionError:
            pass  # A closing popup may cancel an incidental request.

    def realm_cookie(self):
        cookie = SimpleCookie(self.headers.get("Cookie", "")).get(COOKIE)
        return cookie.value if cookie is not None else ""

    def reply(self, body, content_type="application/json"):
        self.send_response(200)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", content_type)
        self.end_headers()
        self.wfile.write(body.encode("utf-8"))

    def market_assert(self, valid, step):
        with self.server.lock:
            if valid:
                (self.server.root / f"{self.server.phase}-{step}.ok").touch()
            else:
                self.server.errors.append(f"{self.server.phase}/{step}: unexpected request")
        return valid

    def electron_search_replay(self):
        marker = self.server.root / "electron-search-replay.txt"
        name = marker.read_text(encoding="ascii").strip() if marker.exists() else ""
        return name, self.server.electron_search_cases.get(name)

    def library_price(self, realm):
        return self.server.phase == "after-clear" and realm == "global"

    def price_request_allowed(self, realm):
        if self.server.phase == "price-affix-bounds":
            return (self.server.root / f"price-affix-bounds-{realm}-confirmed.ready").is_file()
        if self.server.phase in PRICE_FILTER_PHASES:
            return self.price_filter_step(realm) in PRICE_FILTER_PHASES[self.server.phase]
        if self.server.phase == PRICE_OPEN_PHASE:
            return self.price_open_step(realm) in ("stale", "fresh")
        if self.server.phase in PRICE_LISTING_PHASES:
            return (self.server.root / f"{self.server.phase}-{realm}.ready").is_file()
        return self.library_price(realm) or self.server.phase == "restart"

    def price_ids(self):
        return PRICE_DETAIL_IDS if self.server.phase in PRICE_LISTING_PHASES else PRICE_IDS

    def price_league(self, realm):
        return (PRICE_OPEN_LEAGUES if self.server.phase in (PRICE_OPEN_PHASE, FIND_BETTER_OPEN_PHASE) else PRICE_LEAGUES).get(realm)

    def price_open_step(self, realm):
        marker = self.server.root / f"{PRICE_OPEN_PHASE}-{realm}.ready"
        return marker.read_text(encoding="ascii") if marker.is_file() else "unapproved"

    def listing_open_navigation(self, page, realm):
        server = self.server
        weighted = server.phase == FIND_BETTER_OPEN_PHASE
        counts = server.find_better_requests if weighted else server.price_detail_requests
        label = "weighted" if weighted else "price"
        if page == "start" and realm in REALMS:
            if not self.market_assert(self.realm_cookie() == realm and self.path == f"/start/{realm}", realm):
                self.send_error(400)
                return True
            if weighted:
                if self.find_better_step(realm) == "reload":
                    with server.lock:
                        counts[realm, "reload"] += 1
                    self.market_assert(True, f"{realm}-open-reloaded")
                self.reply(f"<!doctype html><h1>Weighted Market start {realm}</h1>", "text/html; charset=utf-8")
            else:
                with server.lock:
                    counts[realm, "start"] += 1
                    count = counts[realm, "start"]
                self.market_assert(True, f"{realm}-open-start-{count}")
                self.reply(f"<!doctype html><title>Price Market start {realm}</title><h1>Price Market start {realm} {count}</h1>", "text/html; charset=utf-8")
            return True
        if page in REALMS and realm.startswith("trade2/search/"):
            query = f"weighted-{page}-fresh" if weighted else f"open-fresh-{page}"
            expected = f"/{page}/trade2/search/poe2/{url_quote(self.price_league(page), safe='')}/{query}"
            approval = server.root / f"{label}-open-navigation-{page}.ready"
            if not self.market_assert(self.path == expected and self.realm_cookie() == page and approval.is_file(), f"{page}-open-result"):
                self.send_error(400)
                return True
            with server.lock:
                counts[page, "navigate"] += 1
                server.listing_open_routes[page] = self.path
            self.reply(f"<!doctype html><h1>Opened verified {label} search {page}</h1>", "text/html; charset=utf-8")
            return True
        return False

    def workbench_home(self, page, realm):
        if page == "start" and realm in REALMS:
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Set-Cookie", f"{COOKIE}={realm}; HttpOnly; Secure; Path=/")
            self.end_headers()
            self.wfile.write(f"<h1>Workbench marketplace fixture {realm}</h1>".encode("utf-8"))
            self.market_assert(True, f"{realm}-home")
            return True
        return False

    def workbench_source_navigation(self, page, realm):
        server = self.server
        if self.workbench_home(page, realm):
            return
        if page in REALMS and realm.startswith("trade2/search/"):
            league = url_quote(WORKBENCH_SOURCE_LEAGUES[page], safe="")
            expected = f"/{page}/trade2/search/poe2/{league}/saved-source-{page}"
            approved = (server.root / f"{WORKBENCH_SOURCE_PHASE}-{page}.ready").is_file()
            if not self.market_assert(self.path == expected and self.realm_cookie() == page and approved, f"{page}-source"):
                self.send_error(400)
                return
            with server.lock:
                server.workbench_source_opens[page] += 1
            self.reply(f"<h1>Opened workbench source {page}</h1>", "text/html; charset=utf-8")
            return
        if realm.startswith("api/") or self.headers.get("Upgrade"):
            self.market_assert(False, "unexpected-source-api-request")
        self.send_error(404)

    def workbench_similar_request(self, realm, path, query=None, body=None):
        server = self.server
        marker = server.root / f"{WORKBENCH_SIMILAR_PHASE}.ready"
        step = marker.read_text(encoding="ascii") if marker.is_file() else "unconfirmed"
        case = WORKBENCH_SIMILAR_CASES.get(step)
        if not self.market_assert(case is not None and realm == case[0] and self.realm_cookie() == realm
                                  and not self.headers.get("Authorization"), f"{step}-scope"):
            self.send_error(400)
            return
        _, league, base, mana = case
        search_id, listing_id = f"similar-{step}", "similar-listing"
        responses = {
            "api/trade2/data/leagues": ("leagues", {"result": [{"id": league}]}),
            "api/trade2/data/items": ("items", {"result": [{"id": "accessory", "entries": [{"type": base}]}]}),
            "api/trade2/data/stats": ("stats", {"result": [{"id": "explicit", "entries": [{"id": MANA_STAT}]}]}),
            f"api/trade2/fetch/{listing_id}": ("fetch", {"result": [{"id": listing_id,
                "item": {"baseType": base, "league": league, "frameType": 2},
                "listing": {"price": {"amount": mana, "currency": "exalted"}}}]}),
        }
        if body is not None:
            kind = "search"
            expected = {"query": {"status": {"option": "securable"}, "type": base,
                                  "stats": [{"type": "and", "filters": [{"id": MANA_STAT, "value": {"min": mana}}]}],
                                  "filters": {"type_filters": {"disabled": False, "filters": {"rarity": {"option": "rare"}}},
                                              "trade_filters": {"disabled": False, "filters": {"sale_type": {"option": "priced"}}}}},
                        "sort": {"price": "asc"}}
            valid = path == f"api/trade2/search/poe2/{url_quote(league, safe='')}" and not query and body == expected
            payload = {"id": search_id, "result": [listing_id], "total": 1}
        else:
            kind, payload = responses.get(path, ("unexpected-get", {}))
            valid = query == ({"query": [search_id], "realm": ["poe2"]} if kind == "fetch" else {}) and path in responses
        if not self.market_assert(valid, f"{step}-{kind}"):
            self.send_error(400)
            return
        with server.lock:
            server.workbench_similar_requests[step, kind] += 1
            if kind == "search":
                server.workbench_similar_searches[step] = {"realm": realm, "league": league, "request": body}
        self.reply(json.dumps(payload))

    def find_better_step(self, realm):
        marker = self.server.root / f"find-better-{realm}.ready"
        return marker.read_text(encoding="ascii") if marker.is_file() else None

    def find_better_ids(self):
        if self.server.phase == FIND_BETTER_DETAILS_PHASE:
            return tuple(self.server.find_better_details["searchListingIds"])
        if self.server.phase == FIND_BETTER_PAGES_PHASE:
            return (*FIND_BETTER_PAGE_ONE, "candidate-shared", *FIND_BETTER_PAGE_TWO, "candidate-second")
        if self.server.phase in (FIND_BETTER_FAVORITE_PHASES[0], FIND_BETTER_OPEN_PHASE):
            return (FIND_BETTER_IDS[0], "candidate-second", *FIND_BETTER_IDS[1:])
        return FIND_BETTER_COMPARISON_IDS if self.server.phase == FIND_BETTER_COMPARISON_PHASE else FIND_BETTER_IDS

    def find_better_favorite_fetch(self, realm, route, params, step):
        query = f"weighted-{realm}"
        if not self.market_assert(route == "api/trade2/fetch/candidate-second" and self.realm_cookie() == realm
                                  and params == {"realm": ["poe2"], "query": [query]}, f"{realm}-favorite-{step}"):
            self.send_error(400)
            return
        with self.server.lock:
            self.server.find_better_requests[realm, f"favorite-{step}"] += 1
        other = "cn" if realm == "global" else "global"
        listing = {"id": "candidate-second", "realm": other if step == "wrong-realm" else realm,
                   "queryId": "foreign-query" if step == "wrong-query" else query,
                   "item": {"name": f"Saved {realm} second candidate", "baseType": "Amethyst Ring", "frameType": 2,
                            "league": PRICE_LEAGUES[other if step == "wrong-league" else realm], "ilvl": 76,
                            "explicitMods": [f"+{83 if realm == 'cn' else 71} to maximum Mana"]},
                   "listing": {"price": {"amount": 31 if realm == "cn" else 22,
                                         "currency": "chaos" if realm == "cn" else "exalted"}}}
        decoy = {**listing, "id": "candidate-shared", "item": {**listing["item"], "name": "Unselected candidate"}}
        rows = [decoy] if step == "wrong-listing" else [decoy, listing]
        self.reply(json.dumps({"queryId": query, "result": rows}))

    def find_better_threshold_search(self, realm, body):
        server = self.server
        if realm not in REALMS or self.find_better_step(realm) != "search" or self.realm_cookie() != realm:
            self.market_assert(False, "unexpected-threshold-realm")
            self.send_error(400)
            return
        with server.lock:
            attempt = server.find_better_requests[realm, "threshold-search"] + 1
        reference = json.loads((server.root / f"find-better-{realm}-reference.json").read_bytes())
        expected = ordered_weighted_query(reference["query"])
        actual = ordered_weighted_query(body)
        initial = expected["query"]["stats"][0]["value"]["min"]
        group = actual["query"]["stats"][0]["value"]
        observed_min = group["min"]
        if realm == "global":
            threshold = initial if attempt == 1 else initial / 2
            query_id, total, ids = ("weighted-global-sparse", 2, ("sparse-a", "sparse-b")) if attempt == 1 else (
                "weighted-global-looser", FIND_BETTER_STABLE_TOTAL, (*FIND_BETTER_PAGE_ONE, *FIND_BETTER_PAGE_TWO))
            bounded = attempt <= 2
        else:
            threshold = initial if attempt == 1 else ((FIND_BETTER_PROBE_WEIGHT + initial) / 2) / 2**(attempt-2)
            query_id, total, ids = ("weighted-cn-cap", 10_000, FIND_BETTER_CAP_IDS) if attempt == 1 else (
                f"weighted-cn-narrow-{attempt}", len(FIND_BETTER_NARROW_IDS), FIND_BETTER_NARROW_IDS)
            bounded = attempt <= 5
        group["min"] = initial
        valid = (bounded and isclose(observed_min, threshold, rel_tol=1e-12) and actual == expected
                 and self.path == f"/{realm}/api/trade2/search/poe2/{PRICE_LEAGUES[realm].replace(' ', '%20')}")
        if not self.market_assert(valid, f"{realm}-search"):
            self.send_error(400)
            return
        with server.lock:
            server.find_better_requests[realm, "threshold-search"] += 1
            server.find_better_queries[realm] = body
            server.find_better_thresholds.append({"realm": realm, "attempt": attempt, "queryId": query_id,
                                                  "threshold": observed_min, "expected": threshold, "total": total})
        self.reply(json.dumps({"id": query_id, "result": ids, "total": total}))

    def find_better_threshold_fetch(self, realm, route, params, step):
        server = self.server
        if server.phase == FIND_BETTER_VISIT_PHASE and step in ("wrong-realm", "verified"):
            self.find_better_visit_fetch(realm, route, params, step)
            return
        routes = {
            ("global", "search", "weighted-global-looser"): ("fetch", FIND_BETTER_PAGE_ONE),
            ("global", "page-two", "weighted-global-looser"): ("page-two", FIND_BETTER_PAGE_TWO),
            ("cn", "search", "weighted-cn-cap"): ("weight-probe", FIND_BETTER_CAP_IDS[:10]),
            ("cn", "search", "weighted-cn-narrow-5"): ("fetch", FIND_BETTER_NARROW_IDS[:10]),
            ("cn", "page-two", "weighted-cn-narrow-5"): ("page-two", FIND_BETTER_NARROW_IDS[10:]),
            ("cn", "page-two", "weighted-cn-cap"): ("page-two-fallback", FIND_BETTER_CAP_IDS[1:9]),
        }
        query = params.get("query", [""])[0]
        kind, ids = routes.get((realm, step, query), ("unexpected-threshold-fetch", ()))
        if not self.market_assert(bool(ids) and route == "api/trade2/fetch/" + ",".join(ids)
                                  and params == {"realm": ["poe2"], "query": [query]}
                                  and self.realm_cookie() == realm, f"{realm}-{kind}"):
            self.send_error(400)
            return
        with server.lock:
            server.find_better_requests[realm, kind] += 1
            server.find_better_page_fetches.append({"realm": realm, "step": kind, "queryId": query, "ids": ids})
        league = PRICE_LEAGUES[realm]
        if kind == "weight-probe":
            self.reply(json.dumps({"result": [
                {"id": "candidate-shared", "item": {"league": PRICE_LEAGUES["global"], "pseudoMods": ["Sum: 5000"]}},
                {"id": "candidate-fallback", "item": {"league": league, "pseudoMods": [f"Sum: {FIND_BETTER_PROBE_WEIGHT}"]}},
            ]}))
            return
        reference = json.loads((server.root / f"find-better-{realm}-reference.json").read_bytes())
        candidate = reference["candidates"][0 if kind == "fetch" else 1]
        item = candidate["item"]
        listing_id = candidate["id"]
        if kind == "page-two-fallback":
            item = {**item, "name": "Original capped candidate"}
            listing_id = "candidate-fallback"
        currency = "exalted" if realm == "global" else "chaos"
        self.reply(json.dumps({"queryId": query, "result": [{"id": listing_id, "queryId": query,
            "item": {"league": league, **item}, "listing": {"price": {"amount": 7 if realm == "global" else 11, "currency": currency},
            "hideout_token": "weighted.stale.fixture.token"}}]}))

    def find_better_visit_fetch(self, realm, route, params, step):
        server = self.server
        if realm == "cn":
            listing, query = ("candidate-shared", "weighted-cn-narrow-5") if step == "wrong-realm" else ("candidate-fallback", "weighted-cn-cap")
        else:
            listing = "candidate-shared" if step == "wrong-realm" else "candidate-second"
            query = "weighted-global-looser"
        if not self.market_assert(route == f"api/trade2/fetch/{listing}" and self.realm_cookie() == realm
                                  and params == {"realm": ["poe2"], "query": [query]}, f"{realm}-visit-{step}"):
            self.send_error(400)
            return
        with server.lock:
            server.find_better_requests[realm, step] += 1
            server.find_better_page_fetches.append({"realm": realm, "step": step, "queryId": query, "ids": [listing]})
        foreign = "global" if realm == "cn" else "cn"
        self.reply(json.dumps({"result": [{"id": listing, "realm": foreign if step == "wrong-realm" else realm,
            "item": {"league": PRICE_LEAGUES[realm]}, "listing": {"hideout_token": f"weighted.fresh.{realm}.token"}}]}))

    def find_better_page_fetch(self, realm, route, params, step):
        first_page = step in ("search", "fresh")
        fresh = step in ("fresh", "fresh-page-two")
        query = f"weighted-{realm}" + ("-fresh" if fresh else "")
        ids = FIND_BETTER_PAGE_ONE if first_page else FIND_BETTER_PAGE_TWO
        kind = {"search": "fetch", "fresh": "fresh-fetch"}.get(step, step)
        valid = (step in ("search", "page-two", "page-fault") or (fresh and realm == "global"))
        if not self.market_assert(valid and self.realm_cookie() == realm
                                  and route == "api/trade2/fetch/" + ",".join(ids)
                                  and params == {"query": [query], "realm": ["poe2"]}, f"{realm}-{kind}"):
            self.send_error(400)
            return
        with self.server.lock:
            self.server.find_better_requests[realm, kind] += 1
            self.server.find_better_page_fetches.append({"realm": realm, "step": kind, "queryId": query, "ids": ids})
        if step == "page-fault":
            self.reply(json.dumps({"queryId": "old-search-response", "result": []}))
            return
        if self.server.phase == FIND_BETTER_DETAILS_PHASE:
            page = "firstPage" if first_page else "secondPage"
            self.reply(json.dumps(self.server.find_better_details["realms"][realm][page]))
            return
        reference = json.loads((self.server.root / f"find-better-{realm}-reference.json").read_bytes())
        candidate = reference["candidates"][0 if first_page else 1]
        if fresh and not first_page:
            candidate = reference["refreshed"]
        amount = (7 if realm == "global" else 11) + (0 if first_page else 1) + (10 if fresh else 0)
        currency = "exalted" if realm == "global" else "chaos"
        rows = [{"id": candidate["id"], "realm": realm, "queryId": query,
                 "item": {"league": PRICE_LEAGUES[realm], **candidate["item"]},
                 "listing": {"price": {"amount": amount, "currency": currency}}}]
        if not first_page:
            other = "cn" if realm == "global" else "global"
            stray_item = {"league": PRICE_LEAGUES[realm], "name": "Unexpected candidate", "baseType": "Amethyst Ring"}
            stray = {**rows[0], "item": stray_item}
            rows.extend([{**stray, "id": "candidate-shared"},
                         {**stray, "id": "candidate-old-query", "queryId": f"weighted-{realm}" if fresh else "old-search-response"},
                         {**stray, "id": "candidate-wrong-league", "item": {**stray_item, "league": PRICE_LEAGUES[other]}},
                         {**stray, "id": "candidate-wrong-realm", "realm": other},
                         {**stray, "id": "candidate-duplicate"}, {**stray, "id": "candidate-duplicate"}])
        self.reply(json.dumps({"queryId": query, "result": rows}))

    def price_filter_step(self, realm):
        if self.server.phase in PRICE_FILTER_PHASES:
            marker = self.server.root / f"{self.server.phase}-{realm}.ready"
            if marker.is_file():
                return marker.read_text(encoding="ascii")
        return None

    def price_filter_prefix(self, step):
        return f"{'state' if self.server.phase == 'price-item-states' else 'trade'}-{step}"

    def price_review_request(self, realm, path, params, body=None):
        server = self.server
        sample = server.price_affix_reference.get(realm)
        marker = server.root / f"{server.phase}-{realm}.ready"
        step = marker.read_text(encoding="ascii") if marker.is_file() else "unconfirmed"
        if not self.market_assert(sample and step in PRICE_REVIEW_STEPS[server.phase] and self.realm_cookie() == realm,
                                  f"{realm}-{step}-scope"):
            self.send_error(400)
            return
        league = sample["league"]
        search_id = f"{'fixed-option' if server.phase in PRICE_OPTION_PHASES else 'multiline'}-{realm}"
        if step == "default":
            search_id += "-default"
        listing_id = "multiline-listing"
        wrong_base = sample.get("wrongFetchBase")
        listing_ids = [listing_id, "wrong-base"] if wrong_base else [listing_id]
        rarity = sample.get("rarity", "unique")
        unique = rarity == "unique"
        has_stat = step in ("default", "reviewed")
        scope = sample["statId"].split(".", 1)[0]
        stat_entries = [{"id": stat_id} for stat_id in sample["ambiguousIds"]]
        label = sample.get("statText", "\n".join(sample["lines"]))
        if server.phase == PRICE_LEGACY_PHASE:
            peer_label = label.replace(" ", "") if step == "ambiguous-option" else sample["peerLine"]
            stat_entries[0].update({"text": peer_label, "type": scope})
        if has_stat or step == "ambiguous-option":
            stat_entries.append({"id": sample["statId"], "text": label, "type": scope})
        elif server.phase in PRICE_OPTION_PHASES:
            # Neither the family ID nor other codes for that family verify the selected option.
            stat_entries.append({"id": sample["baseStatId"], "type": scope})
        stat_groups = [{"id": scope, "entries": stat_entries}]
        if server.phase in PRICE_SAME_TEXT_IMPLICIT_PHASES:
            # Keep the same wording and numeric suffix in the implicit catalog even when the explicit ID is missing.
            stat_groups.append({"id": "implicit", "entries": [{"id": sample["implicitId"], "text": label, "type": "implicit"}]})
        for same_text in sample.get("sameTextAlternatives", ()):
            stat_groups.append({"id": same_text["type"], "entries": [same_text]})
        if server.phase in PRICE_DURATION_PHASES:
            stat_entries.append(sample["oppositeStat"])
        for other in sample.get("alternateStats", sample.get("otherSlotStats", ())):
            source = other["id"].split(".", 1)[0]
            if source == scope:
                stat_entries.append(other)
            else:
                stat_groups.append({"id": source, "entries": [other]})
        if server.phase in PRICE_SCOPED_ROLL_PHASES:
            stat_entries.append(sample["attackStat"])
            same_text = sample.get("fracturedStat") or sample["runeStat"]
            stat_groups.append({"id": same_text["type"], "entries": [same_text]})
        item_group = sample.get("itemGroup", "accessory")
        base_entry = {"type": sample["base"]}
        ordinary_rows = [{"id": item_group, "entries": [
            {**base_entry, "name": sample["name"], "flags": {"unique": True}} if unique else base_entry]}]
        if step == "missing-base":
            # The right type in a different group and the same-base named unique in map are not the ordinary tablet.
            ordinary_rows = [{"id": item_group, "entries": [{"type": wrong_base},
                              {**base_entry, "name": sample["namedUnique"], "flags": {"unique": True}}]},
                             {"id": "accessory", "entries": [base_entry]}]
        routes = {
            "api/trade2/data/leagues": ("leagues", {"result": [{"id": league}]}),
            "api/trade2/data/items": ("items", {"result": ordinary_rows}),
            "api/trade2/data/stats": ("stats", {"result": stat_groups}),
        }
        if body is not None:
            kind = "search"
            expected_query = sample["defaultQuery"] if step == "default" else sample["query"]
            valid = has_stat and not params and body == expected_query \
                and path == f"api/trade2/search/poe2/{url_quote(league, safe='')}"
            result = {"id": search_id, "total": len(listing_ids), "result": listing_ids}
        elif path in routes and not params:
            kind, result = routes[path]
            valid = True
        elif path == f"api/trade2/fetch/{','.join(listing_ids)}" and params == {"query": [search_id], "realm": ["poe2"]}:
            kind = "fetch"
            with server.lock:
                valid = has_stat and (realm, step) in server.price_affix_queries
            item = {"name": sample["name"], "baseType": sample["base"], "frameType": {"magic": 1, "rare": 2, "unique": 3}[rarity],
                    "identified": True, "league": league}
            rows = [{"id": listing_id, "realm": realm, "item": item, "listing": {"price": sample["price"]}}]
            if wrong_base:
                rows.append({"id": "wrong-base", "realm": realm, "item": {**item, "baseType": wrong_base},
                             "listing": {"price": {**sample["price"], "amount": 97}}})
            result = {"queryId": search_id, "result": rows}
        else:
            kind, result, valid = "unexpected", None, False
        if not self.market_assert(valid, f"{realm}-{step}-{kind}"):
            self.send_error(400)
            return
        with server.lock:
            server.price_detail_requests[realm, step, kind] += 1
            if kind == "search":
                server.price_affix_queries[realm, step] = body
            if kind == "fetch" and server.phase == PRICE_DELIRIUM_TABLET_PHASE:
                server.delirium_tablet_fetches[realm, step] = {"path": path, "params": params}
            if kind == "stats" and server.phase == PRICE_LEGACY_PHASE:
                server.legacy_option_stats[realm, step] = stat_entries
        self.reply(json.dumps(result))

    def price_foil_request(self, realm, path, params, body=None):
        server = self.server
        marker = server.root / f"{server.phase}.ready"
        key, _, step = marker.read_text(encoding="ascii").partition(":") if marker.is_file() else ("", "", "")
        sample = server.unique_price_reference.get(key)
        if not self.market_assert(sample and sample["realm"] == realm and self.realm_cookie() == realm, f"{key}-{step}-scope"):
            self.send_error(400)
            return
        league, name, base = sample["league"], sample["name"], sample["base"]
        foil = sample["rarity"] == "uniquefoil"
        search_id = f"price-{key}"
        path_search = f"api/trade2/search/poe2/{url_quote(league, safe='')}"
        version = "foil" if foil else "ordinary"
        listing_ids = ("opposite-version", f"{version}-first", "malformed-variation", f"{version}-second")
        first, second = listing_ids[1], listing_ids[3]
        fetch_params = {"query": [search_id], "realm": ["poe2"]}

        def listing(listing_id, is_foil, amount, fresh=False, malformed=False):
            item = {"name": name, "baseType": base, "league": league, "identified": True, "ilvl": 75, "explicitMods": [sample["mod"]]}
            item.update(sample.get("itemFields", {}))
            item.update({"frameTypeId": "Unique"} if realm == "global" else {"frameType": 3})
            if is_foil:
                item.update({"foilVariation": 0} if realm == "global" else {"isRelic": True})
            if malformed:
                item["foilVariation"] = "0"
            return {"id": listing_id, "realm": realm, "queryId": search_id, "item": item,
                    "listing": {"price": {"amount": amount, "currency": sample["currency"]},
                                "hideout_token": f"fixture.{key}.{'fresh' if fresh else 'stale'}"}}

        if body is not None:
            if path == "api/trade2/whisper":
                kind, response = "hideout", None
                valid = step == "visit" and not params and body == {"token": f"fixture.{key}.fresh"}
            else:
                kind = "search"
                valid = step == "quote" and not params and path == path_search and body == sample["query"]
                response = {"id": search_id, "total": len(listing_ids), "realm": realm, "league": league, "result": listing_ids}
        elif step == "quote" and not params and path == "api/trade2/data/leagues":
            kind, response, valid = "leagues", {"result": [{"id": league}]}, True
        elif step == "quote" and not params and path == "api/trade2/data/items":
            # The shared catalogue has one unique identity. Version comes from the query filter and Fetch.
            kind, response, valid = "items", {"result": [{"id": "accessory", "entries": [
                {"name": name, "type": base, "flags": {"unique": True}}]}]}, True
        elif step == "quote" and sample["review"] and not params and path == "api/trade2/data/stats":
            kind, response, valid = "stats", {"result": [{"id": "explicit", "entries": [{"id": MANA_STAT}]}]}, True
        elif step == "quote" and params == fetch_params and path == "api/trade2/fetch/" + ",".join(listing_ids):
            kind, valid = "fetch", True
            response = {"queryId": search_id, "result": [listing(listing_ids[0], not foil, 91), listing(first, foil, sample["amount"]),
                                                          listing(listing_ids[2], False, 92, malformed=True), listing(second, foil, sample["amount"] + 1)]}
        elif step in PRICE_FOIL_RECHECKS and params == fetch_params and path == f"api/trade2/fetch/{version}-{PRICE_FOIL_RECHECKS[step]}":
            kind, valid = "recheck", True
            selected = second if step == "visit" else first
            amount = sample["amount"] + (selected == second)
            response = {"queryId": search_id, "result": [listing(selected, foil != step.startswith("reject-"), amount, fresh=True)]}
        else:
            kind, response, valid = "unexpected", None, False
        if not self.market_assert(valid, f"{key}-{step}-{kind}"):
            self.send_error(400)
            return
        with server.lock:
            server.unique_price_requests[key, step, kind] += 1
            if kind == "search":
                server.unique_price_queries[key] = body
        if kind == "hideout":
            self.send_response(204)
            self.end_headers()
        else:
            self.reply(json.dumps(response))

    def price_unique_request(self, realm, path, params, body=None):
        server = self.server
        marker = server.root / f"{PRICE_UNIQUE_PHASE}.ready"
        key, _, step = marker.read_text(encoding="ascii").partition(":") if marker.is_file() else ("", "", "")
        sample = server.unique_price_reference.get(key)
        if not self.market_assert(sample and sample["realm"] == realm and self.realm_cookie() == realm,
                                  f"{key}-{step}-scope"):
            self.send_error(400)
            return
        league, base, name = sample["league"], sample["base"], sample["name"]
        quote_request = step in ("quote", "quote-fresh")
        fresh_query = step in ("quote-fresh", "visit")
        query_id = f"unique-{key}" + ("-fresh" if fresh_query else "")
        search_path = f"api/trade2/search/poe2/{url_quote(league, safe='')}"
        fetch_params = {"query": [query_id], "realm": ["poe2"]}
        listing_ids = (*PRICE_UNIQUE_FAULTS, PRICE_UNIQUE_ID)
        foreign = "cn" if realm == "global" else "global"

        def row(listing_id, fault=None, fresh=False):
            item = {"name": name, "baseType": base, "league": league, "frameType": 3, "identified": True,
                    "ilvl": 75, "explicitMods": [sample["mod"]]}
            amount = sample["amount"] if listing_id == PRICE_UNIQUE_ID else 401 + PRICE_UNIQUE_FAULTS.index(fault)
            if fault == "missing-league":
                del item["league"]
            item.update({"wrong-name": {"name": sample["otherName"]}, "wrong-base": {"baseType": sample["otherBase"]["type"]},
                         "wrong-league": {"league": PRICE_LEAGUES[foreign]}, "wrong-rarity": {"frameType": 2},
                         "unidentified": {"identified": False}, "foil": {"foilVariation": 0}}.get(fault, {}))
            return {"id": listing_id, "realm": foreign if fault == "wrong-realm" else realm,
                    "queryId": "old-unique-search" if fault == "wrong-query" else query_id, "item": item,
                    "listing": {"price": {"amount": amount, "currency": sample["currency"]},
                                "hideout_token": f"fixture.{realm}.{'fresh' if fresh else 'stale'}"}}

        if body is not None:
            if path == "api/trade2/whisper":
                kind, response = "hideout", None
                valid = step == "visit" and not params and body == {"token": f"fixture.{realm}.fresh"}
            else:
                kind = "search"
                response = {"id": query_id, "league": league, "realm": realm, "result": listing_ids, "total": len(listing_ids)}
                valid = quote_request and not params and path == search_path and body == sample["query"]
        elif (quote_request or step == "catalog-mismatch") and not params and path == "api/trade2/data/leagues":
            kind, response, valid = "leagues", {"result": [{"id": league}]}, True
        elif (quote_request or step == "catalog-mismatch") and not params and path == "api/trade2/data/items":
            kind = "items"
            entries = [{"type": base}, {"name": name, "type": base}, {"name": name, "type": base, "flags": {"unique": True}},
                       {"name": sample["otherName"], "type": base, "flags": {"unique": True}},
                       {**sample["otherBase"], "flags": {"unique": True}}]
            response, valid = {"result": [{"id": "accessory", "entries": entries}]}, True
        elif quote_request and sample["review"] and not params and path == "api/trade2/data/stats":
            kind, response, valid = "stats", {"result": [{"id": "explicit", "entries": [{"id": MANA_STAT}]}]}, True
        elif quote_request and params == fetch_params and path == "api/trade2/fetch/" + ",".join(listing_ids):
            kind, response, valid = "fetch", {"queryId": query_id, "result": [row(PRICE_UNIQUE_ID), *(row(fault, fault) for fault in PRICE_UNIQUE_FAULTS)]}, True
        elif step in ("favorite-wrong-name", "favorite", "visit-wrong-name", "visit") and params == fetch_params \
                and path == f"api/trade2/fetch/{PRICE_UNIQUE_ID}":
            kind = "recheck"
            response, valid = {"queryId": query_id, "result": [row(PRICE_UNIQUE_ID, "wrong-name" if step.endswith("wrong-name") else None, fresh=True)]}, True
        else:
            kind, response, valid = "unexpected", None, False
        if not self.market_assert(valid, f"{key}-{step}-{kind}"):
            self.send_error(400)
            return
        with server.lock:
            server.unique_price_requests[key, step, kind] += 1
            if kind == "search":
                server.unique_price_queries[key, step] = body
        if kind == "hideout":
            self.send_response(204)
            self.end_headers()
        else:
            self.reply(json.dumps(response))

    def live_fetch_mode(self):
        return (self.server.root / "live-fetch-mode.txt").read_text(encoding="ascii").strip()

    def record_live_rate_status(self, source, code):
        if self.server.phase == LIVE_RATE_STATUS_PHASE:
            with self.server.lock:
                self.server.live_rate_status.append({"source": source, "code": code})

    def live_rate_limited(self, source):
        self.send_response(429)
        self.send_header("Set-Cookie", f"status_fixture={LIVE_STATUS_FIXTURE_MARKER}; HttpOnly")
        self.end_headers()
        self.wfile.write(LIVE_STATUS_FIXTURE_MARKER.encode("ascii"))
        self.record_live_rate_status(source, 429)

    def live_sync_post(self):
        server = self.server
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        old_route = f"/global/api/trade2/search/poe2/{LEAGUE}"
        new_route = f"/global/api/trade2/search/poe2/{url_quote(LIVE_SYNC_LEAGUE)}"
        if self.path == new_route and body == {**second_search_body("global"), "session": "fixture-capture-only"}:
            step = "capture"
            allowed = (server.root / "sync-capture.ready").is_file()
        elif self.path == old_route and body == search_body("global"):
            with server.lock:
                restarted = server.live_requests["reject-search"] == 1
            step = "old2" if restarted else "old1"
            allowed = (server.root / "sync-start.ready").is_file()
        elif self.path == new_route and body == second_search_body("global"):
            step = (server.root / "sync-approval.txt").read_text(encoding="ascii").strip() if (server.root / "sync-approval.txt").is_file() else "unapproved"
            previous = {"reject": "old1", "new": "old2"}.get(step)
            allowed = previous is not None and self.wait_for_live_marker(step, f"live-sync-{previous}-closed.ok")
        else:
            step, allowed = "wrong-conditions", False
        with server.lock:
            allowed = allowed and not server.live_requests[f"{step}-search"]
            if allowed:
                server.live_requests[f"{step}-search"] += 1
        if not self.market_assert(server.phase == LIVE_SYNC_PHASES[0] and allowed and self.realm_cookie() == "global", f"{step}-search"):
            self.send_error(400)
        elif step == "reject":
            self.send_error(400)
        else:
            self.reply(json.dumps({"id": "replacement" if step == "capture" else f"sync-{step}", "result": []}))

    def live_sync_socket(self, kind):
        server = self.server
        key = self.headers.get("Sec-WebSocket-Key")
        with server.lock:
            allowed = server.live_requests[f"{kind}-search"] == 1 and not server.live_requests[f"{kind}-socket"]
            if allowed:
                server.live_requests[f"{kind}-socket"] += 1
        if not self.market_assert(key and allowed and self.realm_cookie() == "global", f"{kind}-socket"):
            self.send_error(400)
            return
        self.upgrade_live_socket(key)
        if kind == "new" and not self.wait_for_live_marker(kind, "sync-new-auth.ready"):
            return
        self.send_live_frames({"auth": True})
        if kind != "old2":
            self.send_live_frames({"new": [f"sync-{kind}-listing"]})
        self.connection.settimeout(30)
        try:
            header = self.rfile.read(2)
            approval = "sync-new-stop.ready" if kind == "new" else "sync-approval.txt"
            if not self.market_assert(len(header) == 2 and header[0] == 0x88
                                      and (server.root / approval).is_file(), f"{kind}-closed"):
                return
            self.rfile.read(4 + (header[1] & 0x7f))
            self.wfile.write(struct.pack("!BBH", 0x88, 2, 1000))
            with server.lock:
                server.live_requests[f"{kind}-closed"] += 1
        except (TimeoutError, ConnectionError):
            self.market_assert(False, f"{kind}-close-failed")

    def live_sync_get(self, realm, path, query):
        server = self.server
        if realm == "start" and path in REALMS:
            script = ""
            if server.phase == LIVE_SYNC_PHASES[0] and path == "global" and (server.root / "sync-capture.ready").is_file():
                league = url_quote(LIVE_SYNC_LEAGUE)
                body = {**second_search_body("global"), "session": "fixture-capture-only"}
                script = f"""<script>fetch('/global/api/trade2/search/poe2/{league}', {{method:'POST',
                  headers:{{'Content-Type':'application/json'}}, body:JSON.stringify({json.dumps(body)})}})
                  .then(reply => reply.json()).then(result => {{
                    history.pushState(null, '', '/global/trade2/search/poe2/{league}/' + result.id);
                    document.querySelector('h1').textContent = 'Sync source results ready';
                  }});</script>"""
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Set-Cookie", f"{COOKIE}={path}; HttpOnly; Secure; Path=/")
            self.end_headers()
            self.wfile.write(f"<!doctype html><h1>Live sync fixture: {path}</h1>{script}".encode())
            self.market_assert(True, path)
            return
        if server.phase == LIVE_SYNC_PHASES[0] and realm == "global":
            for kind, (league, encoded) in {"old1": (LIBRARY_LEAGUE, LEAGUE), "old2": (LIBRARY_LEAGUE, LEAGUE),
                                            "new": (LIVE_SYNC_LEAGUE, url_quote(LIVE_SYNC_LEAGUE))}.items():
                if path == f"api/trade2/live/poe2/{encoded}/sync-{kind}":
                    return self.live_sync_socket(kind)
                listing = f"sync-{kind}-listing"
                if kind != "old2" and path == f"api/trade2/fetch/{listing}" and query == {"query": [f"sync-{kind}"], "realm": ["poe2"]}:
                    committed = True
                    if kind == "new":
                        profile = server.root / "SuperPoE2 NSH Preview/build-library.v1.json"
                        target = json.loads(profile.read_bytes())["liveTargets"][0]
                        committed = target["league"] == LIVE_SYNC_LEAGUE and target["body"] == second_search_body(realm)
                    with server.lock:
                        allowed = committed and server.live_requests[f"{kind}-socket"] == 1 and not server.live_requests[f"{kind}-closed"] and not server.live_requests[f"{kind}-fetch"]
                        if allowed:
                            server.live_requests[f"{kind}-fetch"] += 1
                    if not self.market_assert(allowed and self.realm_cookie() == realm, f"{kind}-fetch"):
                        self.send_error(400)
                        return
                    return self.reply(json.dumps({"result": [{"id": listing, "item": {"name": f"Verified {kind} sync listing", "league": league},
                                                              "listing": {"price": {"amount": 17, "currency": "exalted"}}}]}))
        if path.startswith("api/") or self.headers.get("Upgrade"):
            self.market_assert(False, "unexpected-live-sync-request")
        self.send_error(404)

    def do_POST(self):
        if self.server.phase in PRICE_NAMED_PHASES:
            parts = urlsplit(self.path)
            realm, _, path = parts.path.lstrip("/").partition("/")
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            request = {PRICE_UNIQUE_PHASE: self.price_unique_request, PRICE_FOIL_PHASE: self.price_foil_request,
                       PRICE_FOIL_POB_PHASE: self.price_foil_request}.get(
                self.server.phase, self.price_review_request)
            return request(realm, path, parse_qs(parts.query), body)
        if self.server.phase in LIVE_SYNC_PHASES:
            return self.live_sync_post()
        if self.server.phase in SEARCH_MANAGE_PHASES:
            approved = self.server.root / "search-manage-capture.ready"
            expected = {**second_search_body("global"), "session": "fixture-must-not-be-saved"}
            path = f"/global/api/trade2/search/poe2/{url_quote(MANAGED_SEARCH_LEAGUE)}"
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            if not self.market_assert(self.server.phase == SEARCH_MANAGE_PHASES[0] and approved.is_file()
                                      and self.path == path and body == expected, "managed-capture"):
                self.send_error(400)
                return
            with self.server.lock:
                self.server.search_replays["managed-capture"] += 1
            self.reply(json.dumps({"id": "new-code", "result": []}))
            return
        if self.server.phase == ELECTRON_SEARCH_RESTORE_PHASE:
            name, search = self.electron_search_replay()
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
            except ValueError:
                body = None
            if not self.market_assert(search is not None and self.path == search["apiPath"]
                                      and body == search["body"] and not self.realm_cookie(), f"{name}-search"):
                self.send_error(400)
                return
            with self.server.lock:
                self.server.search_replays[name] += 1
            self.reply(json.dumps({"id": f"replay-{name}", "result": []}))
            return
        if self.server.phase == ELECTRON_LIVE_RESTORE_PHASE:
            self.market_assert(False, "unexpected-live-restore-post")
            self.send_error(400)
            return
        if self.server.phase == FIND_BETTER_FAVORITE_PHASES[1]:
            self.market_assert(False, "unexpected-cold-favorite-post")
            self.send_error(400)
            return
        if self.server.phase == WORKBENCH_SIMILAR_PHASE:
            parts = urlsplit(self.path)
            realm, _, path = parts.path.lstrip("/").partition("/")
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            return self.workbench_similar_request(realm, path, parse_qs(parts.query), body)
        if self.server.phase == WORKBENCH_SOURCE_PHASE:
            self.market_assert(False, "unexpected-source-post")
            self.send_error(400)
            return
        realm = self.path.split("/")[1]
        if self.server.phase in (PRICE_VISIT_PHASE, FIND_BETTER_VISIT_PHASE) and self.path == f"/{realm}/api/trade2/whisper":
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            weighted = self.server.phase == FIND_BETTER_VISIT_PHASE
            counts = self.server.find_better_requests if weighted else self.server.price_detail_requests
            token = f"weighted.fresh.{realm}.token" if weighted else f"fresh.{realm}.token"
            with self.server.lock:
                valid = (realm in REALMS and self.realm_cookie() == realm and counts[realm, "verified"] == 1
                         and counts[realm, "hideout"] == 0 and body == {"token": token}
                         and self.headers.get("X-Requested-With") == "XMLHttpRequest")
                if valid:
                    counts[realm, "hideout"] += 1
            if not self.market_assert(valid, f"{realm}-hideout"):
                self.send_error(400)
                return
            self.send_response(204)
            self.end_headers()
            return
        if self.server.phase == LIVE_OVERLAY_PRIORITY_PHASE:
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            priority = next((tier for tier in OVERLAY_PRIORITY_IDS if body == overlay_priority_body(tier)), "invalid")
            step = f"{priority}-search"
            if not self.market_assert(realm == "global" and self.realm_cookie() == realm and priority in OVERLAY_PRIORITY_IDS
                                      and self.path == f"/{realm}/api/trade2/search/poe2/{LEAGUE}"
                                      and (self.server.root / f"overlay-{priority}-start.ready").is_file(), step):
                self.send_error(400)
                return
            with self.server.lock:
                self.server.live_requests[step] += 1
            self.reply(json.dumps({"id": f"overlay-{priority}", "result": []}))
            return
        if self.server.phase in LIVE_VISIT_PHASES:
            server = self.server
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            with server.lock:
                verified = server.live_requests[f"{realm}-same-listing-fetch"] == 1
                first_post = not server.live_requests[f"{realm}-hideout"]
                valid = (server.phase == LIVE_VISIT_PHASES[0] and realm in REALMS and self.realm_cookie() == realm
                         and self.path == f"/{realm}/api/trade2/whisper" and verified and first_post
                         and (server.root / f"visit-{realm}-same-listing.ready").is_file()
                         and body == {"token": f"fresh.{realm}.token"}
                         and self.headers.get("X-Requested-With") == "XMLHttpRequest")
                if valid:
                    server.live_requests[f"{realm}-hideout"] += 1
            if not self.market_assert(valid, f"{realm}-hideout"):
                self.send_error(400)
                return
            self.send_response(204)
            self.end_headers()
            return
        if self.server.phase in LIVE_PRIORITY_PHASES:
            self.market_assert(False, "unexpected-live-priority-post")
            self.send_error(400)
            return
        if self.server.phase in SEARCH_CODE_PHASES:
            stage = self.server.root / f"search-code-{realm}.ready"
            mode = stage.read_text(encoding="ascii").strip() if stage.is_file() else "unapproved"
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            league = url_quote(SEARCH_CODE_LEAGUES.get(realm, ""), safe="")
            step = f"{realm}-{mode}-search"
            allowed = self.server.phase == SEARCH_CODE_PHASES[0] and mode in ("fail", "renew") and realm in REALMS
            if not self.market_assert(allowed and self.realm_cookie() == realm and body == search_body(realm)
                                      and self.path == f"/{realm}/api/trade2/search/poe2/{league}", step):
                self.send_error(400)
                return
            with self.server.lock:
                self.server.search_code_requests[step] += 1
            if mode == "fail":
                self.send_error(400)
            else:
                self.reply(json.dumps({"id": f"fresh-{realm}", "result": ["verified-listing"]}))
            return
        if self.server.phase == SEARCH_FOLDER_BACKUP_PHASE:
            self.market_assert(False, "unexpected-backup-post")
            self.send_error(400)
            return
        if self.server.phase in FIND_BETTER_PHASES:
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            if self.server.phase in FIND_BETTER_THRESHOLD_PHASES:
                return self.find_better_threshold_search(realm, body)
            reference_path = self.server.root / f"find-better-{realm}-reference.json"
            reference = json.loads(reference_path.read_bytes()) if realm in REALMS and reference_path.is_file() else None
            try:
                matches = reference is not None and ordered_weighted_query(body) == ordered_weighted_query(reference["query"])
            except (KeyError, IndexError, TypeError, AttributeError):
                matches = False
            step = self.find_better_step(realm) if realm in REALMS else None
            late = step == "late" and self.server.phase == FIND_BETTER_COMPARISON_PHASE and realm == "global"
            fresh = step == "fresh" and (self.server.phase == FIND_BETTER_OPEN_PHASE
                                        or (self.server.phase == FIND_BETTER_PAGES_PHASE and realm == "global"))
            search_kind = "late-search" if late else "fresh-search" if fresh else "search"
            league = url_quote(self.price_league(realm) or "", safe="")
            valid = (matches and (step == "search" or late or fresh) and self.realm_cookie() == realm
                     and self.path == f"/{realm}/api/trade2/search/poe2/{league}")
            if not self.market_assert(valid, f"{realm}-{search_kind}"):
                (self.server.root / "rejected-find-better-search.json").write_text(json.dumps({
                    "path": self.path, "realmMatched": self.realm_cookie() == realm,
                    "approved": step == "search" or late or fresh, "body": body,
                }), encoding="utf-8")
                self.send_error(400)
                return
            with self.server.lock:
                self.server.find_better_requests[realm, search_kind] += 1
                self.server.find_better_queries[realm] = body
            ids = self.find_better_ids()
            suffix = "-late" if late else "-fresh" if fresh else ""
            self.reply(json.dumps({"id": f"weighted-{realm}" + suffix, "result": ids, "total": FIND_BETTER_STABLE_TOTAL}))
            return
        if self.server.phase in (*MULTI_LIVE_PHASES, *LIVE_BATCH_FIXTURE_PHASES):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            kinds = {"old": search_body(realm), "new": second_search_body(realm)}
            kind = next((name for name in kinds if kinds[name] == body), "unknown")
            target = f"{realm}-{kind}"
            active_targets = (MULTI_LIVE_KEYS if self.server.phase == "multi-live" else LIVE_BATCH_IDS
                              if self.server.phase in LIVE_BATCH_ACTIVE_PHASES else ())
            if not self.market_assert(target in active_targets
                                      and self.path == f"/{realm}/api/trade2/search/poe2/{LEAGUE}"
                                      and self.realm_cookie() == realm and not self.headers.get("Authorization")
                                      and (self.server.root / f"{target}-start.ready").is_file(), f"{target}-search"):
                self.send_error(400)
                return
            with self.server.lock:
                self.server.live_requests[f"{target}-search"] += 1
            self.reply(json.dumps({"id": f"multi-{target}", "result": []}))
            return
        if self.server.phase in (*SEARCH_FOLDER_PHASES, *SEARCH_FOLDER_EDIT_PHASES):
            self.market_assert(False, f"{realm}-unexpected-folder-post")
            self.send_error(400)
            return
        if self.server.phase in MULTI_SEARCH_PHASES:
            if not self.market_assert(realm in REALMS and self.realm_cookie() == realm
                                      and self.path == f"/{realm}/api/trade2/search/poe2/{LEAGUE}", f"{realm}-route"):
                self.send_error(400)
                return
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            if self.server.phase == "multi-search-save":
                key, expected, result_id = "capture", second_search_body(realm), "second-shared-id"
                expected["session"] = "fixture-must-not-be-saved"
            else:
                marker = self.server.root / "multi-search-selection.txt"
                key = marker.read_text(encoding="ascii").strip() if marker.exists() else ""
                expected = {f"{realm}-old": search_body(realm), f"{realm}-new": second_search_body(realm)}.get(key)
                result_id = f"replay-{key}"
            if not self.market_assert(body == expected, f"{realm}-{key}-search"):
                self.send_error(400)
                return
            with self.server.lock:
                self.server.search_replays[f"{realm}-{key}-search"] += 1
            self.reply(json.dumps({"id": result_id, "result": ["multi-listing"]}))
            return
        if self.server.phase == "nsh-search-backup":
            marker = self.server.root / "search-replay-mode.txt"
            mode = marker.read_text(encoding="ascii").strip() if marker.exists() else ""
            if not self.market_assert(mode in ("fresh", "conflict") and realm in REALMS
                                      and self.path == f"/{realm}/api/trade2/search/poe2/{LEAGUE}",
                                      f"{realm}-explicit-replay"):
                self.send_error(400)
                return
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            if not self.market_assert(body == restored_search_body(realm, mode) and not self.realm_cookie(), f"{mode}-{realm}-search"):
                self.send_error(400)
                return
            with self.server.lock:
                self.server.search_replays[(mode, realm)] += 1
            self.reply(json.dumps({"id": f"replay-{mode}-{realm}", "result": []}))
            return
        if self.server.phase in (*LOCAL_FAVORITE_PHASES, "equipment-restore"):
            self.market_assert(False, f"{realm}-unexpected-post")
            self.send_error(400)
            return
        if self.server.phase in ("live", *LIVE_FAULT_MODES) and realm in REALMS and self.path == f"/{realm}/api/trade2/search/poe2/{LEAGUE}":
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            fault_modes = LIVE_FAULT_MODES.get(self.server.phase)
            mode = self.live_fetch_mode() if fault_modes else realm
            valid = not fault_modes or (realm == "global" and mode in fault_modes)
            if self.market_assert(valid and self.realm_cookie() == realm and body == search_body(realm), f"{mode}-live-search"):
                with self.server.lock:
                    self.server.live_requests[f"{mode}-search"] += 1
                if mode == "search-429":
                    self.live_rate_limited("search")
                else:
                    self.reply(json.dumps({"id": f"live-{realm}", "result": []}))
            else:
                self.send_error(400)
            return
        from_library = self.library_price(realm)
        if realm in REALMS and self.path == f"/{realm}/api/trade2/search/poe2/{LEAGUE if from_library else url_quote(self.price_league(realm), safe='')}":
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            with_affixes = bool(body.get("query", {}).get("stats"))
            base = PRICE_BASES[realm] if from_library or (with_affixes and realm == "global") else LOCALIZED_PRICE_BASES[realm]
            reference = self.server.price_affix_reference.get(realm)
            filter_step = self.price_filter_step(realm)
            if reference:
                base = reference["base"]
            expected = {"query": {"status": {"option": "securable"}, "type": base, "stats": [],
                                  "filters": {"type_filters": {"disabled": False, "filters": {"rarity": {"option": "rare"}}},
                                              "trade_filters": {"disabled": False, "filters": {"sale_type": {"option": "priced"}}}}},
                        "sort": {"price": "asc"}}
            if reference and "queries" in reference:
                selected = reference["queries"].get(filter_step, reference["queries"]["direct"])
                expected["query"]["status"] = selected["query"]["status"]
                expected["query"]["stats"] = selected["query"]["stats"]
                expected["sort"] = selected["sort"]
                for section in ("misc_filters", "trade_filters"):
                    if section in selected["query"]["filters"]:
                        expected["query"]["filters"][section] = selected["query"]["filters"][section]
            elif reference:
                expected["query"]["status"] = reference["status"]
                expected["query"]["stats"] = reference["stats"]
                expected["sort"] = reference["sort"]
            elif with_affixes:
                expected["query"]["stats"] = [{"type": "and", "filters": [{"id": MANA_STAT, "value": {"min": 176 if realm == "cn" else 20}}]}]
            prefix = self.price_filter_prefix(filter_step) if filter_step else "library-price" if from_library else "affix" if with_affixes else "price"
            if self.server.phase == PRICE_OPEN_PHASE:
                prefix = "open-" + self.price_open_step(realm)
            valid = self.price_request_allowed(realm) and self.realm_cookie() == realm and body == expected
            if reference:
                key = f"{realm}:{filter_step}" if filter_step else realm
                with self.server.lock:
                    valid &= key not in self.server.price_affix_queries
                    self.server.price_affix_queries[key] = body
            if not self.market_assert(valid and (not with_affixes or not from_library),
                                      f"{realm}-{prefix}-search"):
                self.send_error(400)
                return
            if realm == "cn" and with_affixes:
                self.server.localized_affix_query = body
            ids = self.price_ids()
            if self.server.phase in PRICE_LISTING_PHASES:
                with self.server.lock:
                    kind = prefix + "-search" if self.server.phase == PRICE_OPEN_PHASE else "search"
                    self.server.price_detail_requests[realm, kind] += 1
            self.reply(json.dumps({"id": f"{prefix}-{realm}", "total": len(ids), "result": ids}))
            return
        if realm not in REALMS or self.path != f"/{realm}/api/trade2/search/poe2/{LEAGUE}":
            self.server.errors.append("Unexpected POST route")
            self.send_error(404)
            return
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        expected = search_body(realm)
        phase = self.server.phase
        if phase == "seed":
            other = body["query"]["name"] == "other"
            expected["query"]["name"] = "other" if other else expected["query"]["name"]
            expected["query"]["headers"] = {"Authorization": "fixture-must-not-be-saved"}
            expected["session"] = "fixture-must-not-be-saved"
            if other:
                sleep(0.3)  # This competing response finishes after the selected one.
            result_id = f"{'other' if other else 'chosen'}-{realm}"
        else:
            other = False
            result_id = f"restored-{realm}"
        if not self.market_assert(phase in ("seed", "restart") and self.realm_cookie() == realm and body == expected,
                                  f"{realm}-search{'-other' if other else ''}"):
            self.send_error(400)
            return
        self.reply(json.dumps({"id": result_id, "result": [f"listing-{realm}"]}))

    def search_page(self, realm):
        expected = search_body(realm)
        code = urlsafe_b64encode(compress(json.dumps(expected["query"]).encode())).decode().rstrip("=")
        expected["query"]["headers"] = {"Authorization": "fixture-must-not-be-saved"}
        expected["session"] = "fixture-must-not-be-saved"
        return f"""
            const body = {json.dumps(expected)};
            const send = value => fetch('/{realm}/api/trade2/search/poe2/{LEAGUE}', {{
                method: 'POST', headers: {{ 'Content-Type': 'application/json' }}, body: JSON.stringify(value),
            }}).then(response => response.json());
            Promise.all([send(body), send({{ ...body, query: {{ ...body.query, name: 'other' }} }})]).then(([chosen]) => {{
                const pageCode = {json.dumps(code)};
                history.pushState(null, '', '/{realm}/trade2/search/poe2/{LEAGUE}/' + ({str(realm == "cn").lower()} ? pageCode : chosen.id));
                document.querySelector('h1').textContent = 'Search results ready';
            }});
        """

    def live_socket(self, realm):
        key = self.headers.get("Sec-WebSocket-Key")
        fault_modes = LIVE_FAULT_MODES.get(self.server.phase)
        mode = self.live_fetch_mode() if fault_modes else realm
        valid = not fault_modes or (realm == "global" and mode in fault_modes)
        if not self.market_assert(valid and self.realm_cookie() == realm and bool(key) and not self.headers.get("Authorization"), f"{mode}-live-open"):
            self.send_error(400)
            return
        server = self.server
        with server.lock:
            server.live_requests[f"{mode}-socket"] += 1
            attempt = server.live_requests[f"{mode}-socket"]
        if not fault_modes and realm == "global" and attempt > 1:
            delay = monotonic() - server.live_dropped_at
            if self.market_assert(attempt in (2, 3) and (1 if attempt == 2 else 2) <= delay < 8,
                                  f"global-live-backoff-{attempt}"):
                print(f"Live Global retry {attempt - 1}: {delay:.2f}s after disconnect", flush=True)
        self.upgrade_live_socket(key)
        def send(*payloads):
            self.send_live_frames(*payloads)

        if fault_modes:
            self.live_fetch_socket(mode, attempt, send)
            return

        message = {"count": 1, "result": LIVE_TOKEN} if realm == "cn" else {"new": [LIVE_ID, LIVE_ID, "bad/id"]}
        send({"auth": True}, message, message)
        if attempt == 1:
            if not self.wait_for_live_marker(realm, "live-in-build-workspace.ok"):
                return
            background = {"count": 1, "result": BACKGROUND_TOKEN} if realm == "cn" else {"new": [BACKGROUND_ID]}
            send(background, background)
        elif attempt == 3 and not self.wait_for_live_marker(realm, "live-drop-before-stop.ok"):
            return
        if realm == "global":
            if attempt == 1 and not self.wait_for_live_marker(realm, "live-global-live-background-fetch.ok"):
                return
            server.live_dropped_at = monotonic()
            return  # Abrupt EOF with no WebSocket close frame.
        self.connection.settimeout(22)
        try:
            header = self.rfile.read(2)
            if header and header[0] == 0x88:
                self.rfile.read(4 + (header[1] & 0x7f))
                if self.market_assert(realm == "cn", "late-opportunity-offered"):
                    send({"count": 1, "result": LATE_TOKEN})
                self.wfile.write(struct.pack("!BBH", 0x88, 2, 1000))
                self.wfile.flush()
            self.market_assert(not header or header[0] == 0x88, f"{realm}-live-closed")
        except ConnectionError:
            self.market_assert(True, f"{realm}-live-closed")
        except TimeoutError:
            self.market_assert(False, f"{realm}-live-close-timeout")

    def upgrade_live_socket(self, key):
        accept = b64encode(sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
        self.protocol_version = "HTTP/1.1"
        self.close_connection = True
        self.send_response(101)
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", accept)
        self.end_headers()

    def send_live_frames(self, *payloads):
        for payload in payloads:
            data = json.dumps(payload).encode()
            self.wfile.write(bytes((0x81, len(data))) + data)
        self.wfile.flush()

    def overlay_priority_socket(self, priority):
        server = self.server
        key = self.headers.get("Sec-WebSocket-Key")
        with server.lock:
            searched = server.live_requests[f"{priority}-search"] == 1
        if not self.market_assert(priority in OVERLAY_PRIORITY_IDS and key and searched and self.realm_cookie() == "global", f"{priority}-socket"):
            self.send_error(400)
            return
        with server.lock:
            server.live_requests[f"{priority}-socket"] += 1
        self.upgrade_live_socket(key)
        self.send_live_frames({"auth": True})
        if not self.wait_for_live_marker(priority, f"overlay-{priority}-push.ready"):
            return
        self.send_live_frames({"new": OVERLAY_PRIORITY_IDS[priority]})
        self.connection.settimeout(20)
        try:
            header = self.rfile.read(2)
            if not self.market_assert(len(header) == 2 and header[0] == 0x88
                                      and (server.root / f"overlay-{priority}-stop.ready").is_file(), f"{priority}-stopped"):
                return
            self.rfile.read(4 + (header[1] & 0x7f))
            self.wfile.write(struct.pack("!BBH", 0x88, 2, 1000))
            with server.lock:
                server.live_requests[f"{priority}-stopped"] += 1
        except (TimeoutError, ConnectionError):
            self.market_assert(False, f"{priority}-close-failed")

    def multi_live_socket(self, realm, target):
        server = self.server
        key = self.headers.get("Sec-WebSocket-Key")
        with server.lock:
            matching_search = server.live_requests[f"{target}-search"] == 1
        batches = server.phase in LIVE_BATCH_ACTIVE_PHASES
        valid_targets = LIVE_BATCH_IDS if batches else MULTI_LIVE_KEYS if server.phase == "multi-live" else ()
        if not self.market_assert(target in valid_targets
                                  and target.startswith(f"{realm}-") and matching_search and bool(key)
                                  and self.realm_cookie() == realm and not self.headers.get("Authorization"), f"{target}-socket"):
            self.send_error(400)
            return
        with server.lock:
            server.live_requests[f"{target}-socket"] += 1
        self.upgrade_live_socket(key)
        if batches:
            ids = LIVE_BATCH_IDS[target]
            self.send_live_frames({"auth": True}, {"new": [*ids[:7], ids[0]]}, {"new": ids[7:]})
            if target == "global-new" and server.phase != LIVE_SOUND_PHASES[0]:
                if not self.wait_for_live_marker(target, f"{server.phase}-global-old-closed.ok"):
                    return
                self.send_live_frames({"count": 2, "result": LIVE_BATCH_TOKEN}, {"new": [ids[0]]})
        else:
            self.send_live_frames({"auth": True}, {"new": ["multi-shared", "multi-shared"]})
        if not batches and target != "cn-old":
            if not self.wait_for_live_marker(target, "multi-live-cn-old-closed.ok"):
                return
            self.send_live_frames({"new": ["multi-after-stop"]})
        self.connection.settimeout(20)
        try:
            header = self.rfile.read(2)
            if not self.market_assert(len(header) == 2 and header[0] == 0x88
                                      and (server.root / f"{target}-stop.ready").is_file(), f"{target}-closed"):
                return
            self.rfile.read(4 + (header[1] & 0x7f))
            if target == ("global-old" if batches else "cn-old"):
                self.send_live_frames({"new": ["multi-late-stopped"]})
            self.wfile.write(struct.pack("!BBH", 0x88, 2, 1000))
            with server.lock:
                server.live_requests[f"{target}-closed"] += 1
        except (TimeoutError, ConnectionError):
            self.market_assert(False, f"{target}-close-failed")

    def multi_live_fetch(self, realm, listing, query):
        server = self.server
        target = query.get("query", [""])[0].removeprefix("multi-")
        if server.phase in LIVE_BATCH_FIXTURE_PHASES:
            ids = LIVE_BATCH_IDS.get(target, ())
            if ids and listing == ",".join(ids[:10]):
                step, rows = "first", ids[:10]
            elif len(ids) > 10 and listing == ",".join(ids[10:]):
                step, rows = "remainder", ids[10:]
            elif target == "global-new" and listing == LIVE_BATCH_TOKEN and (server.root / f"{server.phase}-global-old-closed.ok").is_file():
                step, rows = "token", LIVE_BATCH_LATER
            else:
                step, rows = "unexpected", ()
            with server.lock:
                open_socket = server.live_requests[f"{target}-socket"] == 1 and not server.live_requests[f"{target}-closed"]
            if not self.market_assert(server.phase in LIVE_BATCH_ACTIVE_PHASES and rows and open_socket and realm == "global"
                                      and self.realm_cookie() == realm and query == {"query": [f"multi-{target}"], "realm": ["poe2"]},
                                      f"{target}-{step}-fetch"):
                self.send_error(400)
                return
            with server.lock:
                server.live_requests[f"{target}-{step}-fetch"] += 1
            if server.phase == LIVE_SOUND_PHASES[0]:
                if target == "global-old":
                    self.reply('{"result":null}')
                    return
                if step == "remainder" and not self.wait_for_live_marker(target, "market-sound-remainder.ready"):
                    self.send_error(400)
                    return
            self.reply(json.dumps({"result": [
                {"id": id, "item": {"name": f"Verified {target} {id}", "league": league},
                 "listing": {"price": {"amount": 17, "currency": "exalted"},
                             "account": {"name": "never-persist-history"}, "whisper": "never-persist-history"}}
                for id, league in [*((id, LIBRARY_LEAGUE) for id in rows), ("foreign-row", "Foreign League")]
            ]}))
            return
        expected = listing == "multi-shared" or (listing == "multi-after-stop" and target != "cn-old"
                                                  and (server.root / "multi-live-cn-old-closed.ok").is_file())
        with server.lock:
            open_socket = server.live_requests[f"{target}-socket"] == 1 and not server.live_requests[f"{target}-closed"]
        if not self.market_assert(server.phase == "multi-live" and target in MULTI_LIVE_KEYS and target.startswith(f"{realm}-")
                                  and query == {"query": [f"multi-{target}"], "realm": ["poe2"]}
                                  and expected and open_socket and self.realm_cookie() == realm
                                  and not self.headers.get("Authorization"), f"{target}-{listing}-fetch"):
            self.send_error(400)
            return
        with server.lock:
            server.live_requests[f"{target}-{listing}-fetch"] += 1
        label = "first" if listing == "multi-shared" else "after stop"
        self.reply(json.dumps({"result": [
            {"id": listing, "item": {"name": f"Verified {target} {label}", "league": LIBRARY_LEAGUE},
             "listing": {"price": {"amount": 17, "currency": "exalted"}}},
            {"id": "wrong-id", "item": {"name": "Unrequested fixture listing", "league": LIBRARY_LEAGUE},
             "listing": {"price": {"amount": 13, "currency": "exalted"}}},
        ]}))

    def wait_for_live_marker(self, scope, marker):
        end = monotonic() + 15
        while monotonic() < end:
            if (self.server.root / marker).exists():
                return True
            sleep(0.05)
        return self.market_assert(False, f"{scope}-missing-{marker}")

    def live_fetch_socket(self, mode, attempt, send):
        if not self.market_assert(attempt <= (2 if mode == "recover" else 1), f"{mode}-live-allowed-attempt"):
            return
        if mode == "ws-1013":
            send({"auth": True})
            close = struct.pack("!H", 1013) + LIVE_STATUS_FIXTURE_MARKER.encode("ascii")
            self.wfile.write(bytes((0x88, len(close))) + close)
            self.wfile.flush()
            self.record_live_rate_status("websocket", 1013)
        elif mode == "rate-resume":
            send({"auth": True}, {"new": LIVE_RATE_RESUMED_ID})
        elif mode != "recover":
            send({"auth": True}, {"new": "terminal-fetch"})
        elif attempt == 1:
            send({"auth": True}, {"new": "before-fetch-drop"})
            if not self.wait_for_live_marker(mode, "live-fetch-start-interrupted-batch.ok"):
                return
            send({"new": "interrupted-fetch"})
        else:
            delay = monotonic() - self.server.live_fetch_dropped_at
            if not self.market_assert(1 <= delay < 8, "recover-live-backoff"):
                return
            self.server.live_fetch_retry_delay = delay
            print(f"Live Fetch reconnect: {delay:.3f}s after interrupted response", flush=True)
            send({"auth": True}, {"new": list(LIVE_FETCH_LISTINGS)})

        # For HTTP faults the client initiates the close; 1013 gets a client acknowledgement.
        self.connection.settimeout(20)
        try:
            header = self.rfile.read(2)
            if self.market_assert(len(header) == 2 and header[0] == 0x88, f"{mode}-live-closed-{attempt}"):
                self.rfile.read(4 + (header[1] & 0x7f))
                if mode != "ws-1013":
                    self.wfile.write(struct.pack("!BBH", 0x88, 2, 1000))
        except (TimeoutError, ConnectionError):
            self.market_assert(False, f"{mode}-live-close-{attempt}")

    def live_fetch_recovery(self, realm, listing, query):
        mode = self.live_fetch_mode()
        batches = {"before-fetch-drop": "baseline", "interrupted-fetch": "interrupted",
                   "interrupted-fetch,after-fetch-drop": "recovered"}
        kind = batches.get(listing) if mode == "recover" else None
        if mode in LIVE_FETCH_STOPS and listing == "terminal-fetch":
            kind = "terminal"
        if mode == "rate-resume" and listing == LIVE_RATE_RESUMED_ID:
            kind = "verified"
        if not self.market_assert(bool(kind) and realm == "global" and self.realm_cookie() == realm and not self.headers.get("Authorization")
                                  and query == {"query": ["live-global"], "realm": ["poe2"]}, f"{mode}-live-{kind}-fetch"):
            self.send_error(400)
            return
        with self.server.lock:
            self.server.live_requests[f"{mode}-{kind}-fetch"] += 1
        if kind == "interrupted":
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", "128")
            self.end_headers()
            self.wfile.write(b'{"result":[')
            self.wfile.flush()
            self.market_assert(True, "recover-live-response-in-flight")
            if self.wait_for_live_marker(mode, "live-fetch-cut-in-flight.ok"):
                self.server.live_fetch_dropped_at = monotonic()
                self.connection.shutdown(SHUT_RDWR)
        elif mode in LIVE_FETCH_STOPS:
            if mode == "malformed":
                self.reply('{"result":')
            elif mode == "redirect":
                self.send_response(302)
                self.send_header("Location", "/global/api/trade2/fetch/redirect-must-not-be-followed")
                self.end_headers()
            elif mode == "429":
                self.live_rate_limited("fetch")
            else:
                self.send_response(int(mode))
                self.end_headers()
        elif mode == "rate-resume":
            self.reply(json.dumps({"result": [
                {"id": LIVE_RATE_RESUMED_ID, "item": {"name": "Verified after manual Live restart", "league": LIBRARY_LEAGUE},
                 "listing": {"price": {"amount": 17, "currency": "exalted"}}},
            ]}))
        else:
            self.reply(json.dumps({"result": [
                {"id": value, "item": {"name": LIVE_FETCH_LISTINGS[value], "league": LIBRARY_LEAGUE},
                 "listing": {"price": {"amount": 17, "currency": "exalted"}}}
                for value in listing.split(",")
            ]}))

    def do_GET(self):
        parts = urlsplit(self.path)
        page, _, realm = parts.path.lstrip("/").partition("/")
        server = self.server
        if server.phase in LIVE_SYNC_PHASES:
            return self.live_sync_get(page, realm, parse_qs(parts.query))
        if server.phase == ELECTRON_LIVE_RESTORE_PHASE:
            if page == "start" and realm in REALMS:
                self.market_assert(not self.realm_cookie(), realm)
                self.reply(f"<!doctype html><h1>Live backup fixture ready: {realm}</h1>", "text/html; charset=utf-8")
                return
            if "/api/trade2/" in parts.path or self.headers.get("Upgrade"):
                self.market_assert(False, "unexpected-live-restore-request")
                self.send_error(400)
                return
        if server.phase == FIND_BETTER_FAVORITE_PHASES[1] and ("/api/" in parts.path or self.headers.get("Upgrade")):
            self.market_assert(False, "unexpected-cold-favorite-request")
            self.send_error(400)
            return
        if server.phase == PRICE_FOIL_POB_PHASE and (server.root / f"{server.phase}.cold").is_file():
            self.market_assert(False, "cold-favorite-request")
            self.send_error(400)
            return
        if server.phase in (PRICE_VISIT_PHASE, *PRICE_NAMED_PHASES) and page == "start" and realm in REALMS:
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Set-Cookie", f"{COOKIE}={realm}; HttpOnly; Secure; Path=/")
            self.end_headers()
            self.wfile.write(f"<h1>Price visit fixture: {realm}</h1>".encode())
            self.market_assert(True, realm)
            return
        if server.phase in PRICE_NAMED_PHASES:
            if realm.startswith("api/") or self.headers.get("Upgrade"):
                request = {PRICE_UNIQUE_PHASE: self.price_unique_request, PRICE_FOIL_PHASE: self.price_foil_request,
                           PRICE_FOIL_POB_PHASE: self.price_foil_request}.get(
                    server.phase, self.price_review_request)
                return request(page, realm, parse_qs(parts.query))
            self.send_error(404)
            return
        if server.phase == WORKBENCH_SOURCE_PHASE:
            return self.workbench_source_navigation(page, realm)
        if server.phase == WORKBENCH_SIMILAR_PHASE:
            if self.workbench_home(page, realm):
                return
            if realm.startswith("api/") or self.headers.get("Upgrade"):
                return self.workbench_similar_request(page, realm, parse_qs(parts.query))
            self.send_error(404)
            return
        if server.phase == LIVE_OVERLAY_PRIORITY_PHASE:
            if page == "start" and realm == "global":
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Set-Cookie", f"{COOKIE}=global; HttpOnly; Secure; Path=/")
                self.end_headers()
                self.wfile.write(b"<h1>Global overlay priority fixture</h1>")
                self.market_assert(True, "global")
                return
            if page == "global" and realm.startswith(f"api/trade2/live/poe2/{LEAGUE}/overlay-"):
                self.overlay_priority_socket(realm.rsplit("overlay-", 1)[1])
                return
            if page == "global" and realm.startswith("api/trade2/fetch/"):
                query = parse_qs(parts.query)
                priority = query.get("query", [""])[0].removeprefix("overlay-")
                ids = OVERLAY_PRIORITY_IDS.get(priority, ())
                with server.lock:
                    connected = server.live_requests[f"{priority}-socket"] == 1 and not server.live_requests[f"{priority}-stopped"]
                if not self.market_assert(bool(ids) and connected and self.realm_cookie() == page
                                          and query == {"query": [f"overlay-{priority}"], "realm": ["poe2"]}
                                          and realm == "api/trade2/fetch/" + ",".join(ids), f"{priority}-fetch"):
                    self.send_error(400)
                    return
                with server.lock:
                    server.live_requests[f"{priority}-fetch"] += 1
                self.reply(json.dumps({"result": [{"id": id, "item": {"name": f"{priority} {id}", "league": LIBRARY_LEAGUE},
                                                   "listing": {"price": {"amount": 17, "currency": "exalted"}}} for id in ids]}))
                return
            if realm.startswith("api/") or self.headers.get("Upgrade"):
                self.market_assert(False, "unexpected-overlay-priority-request")
            self.send_error(404)
            return
        if server.phase in LIVE_VISIT_PHASES:
            if page == "start" and realm in REALMS:
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Set-Cookie", f"{COOKIE}={realm}; HttpOnly; Secure; Path=/")
                self.end_headers()
                route = f"/{realm}/trade2/search/poe2/Current%20Other%20League/current-other-query"
                self.wfile.write(f"<h1>Hideout fixture: {realm}</h1><script>history.replaceState(null,'',{json.dumps(route)})</script>".encode())
                self.market_assert(True, realm)
                return
            if page in REALMS and realm.startswith("api/trade2/fetch/"):
                listing = realm.removeprefix("api/trade2/fetch/")
                step = f"{page}-{listing}-fetch"
                valid = (server.phase == LIVE_VISIT_PHASES[0] and self.realm_cookie() == page and listing in VISIT_LISTINGS[page]
                         and parse_qs(parts.query) == {"query": [f"original-{page}"], "realm": ["poe2"]}
                         and (server.root / f"visit-{page}-{listing}.ready").is_file())
                if not self.market_assert(valid, step):
                    self.send_error(400)
                    return
                with server.lock:
                    server.live_requests[step] += 1
                item = {"league": "Foreign League" if listing == "wrong-season" else VISIT_LEAGUES[page]}
                detail = {} if listing == "no-token" else {"hideout_token": f"fresh.{page}.token"}
                rows = [] if listing == "gone" else [{"id": "foreign-listing" if listing == "other-id" else listing, "item": item, "listing": detail}]
                self.reply(json.dumps({"result": rows}))
                return
            if realm.startswith("api/") or self.headers.get("Upgrade"):
                self.market_assert(False, "unexpected-visit-request")
            self.send_error(404)
            return
        if server.phase in LIVE_PRIORITY_PHASES:
            if page == "start" and realm in REALMS:
                self.reply(f"<h1>Live priority fixture: {realm}</h1>", "text/html; charset=utf-8")
                self.market_assert(True, realm)
                return
            if realm.startswith("api/") or self.headers.get("Upgrade"):
                self.market_assert(False, "unexpected-live-priority-network-request")
            self.send_error(404)
            return
        if server.phase in SEARCH_MANAGE_PHASES:
            if page == "start" and realm in REALMS:
                script = ""
                if server.phase == SEARCH_MANAGE_PHASES[0] and realm == "global" and (server.root / "search-manage-capture.ready").is_file():
                    league = url_quote(MANAGED_SEARCH_LEAGUE)
                    body = {**second_search_body(realm), "session": "fixture-must-not-be-saved"}
                    script = f"""<script>
                      fetch('/{realm}/api/trade2/search/poe2/{league}', {{method:'POST',
                        headers:{{'Content-Type':'application/json'}}, body:JSON.stringify({json.dumps(body)})}})
                        .then(reply => reply.json()).then(result => {{
                          history.pushState(null, '', '/{realm}/trade2/search/poe2/{league}/' + result.id);
                          document.querySelector('h1').textContent = 'Managed results ready';
                        }});
                    </script>"""
                self.reply(f"<!doctype html><h1>Search management: {realm}</h1>{script}", "text/html; charset=utf-8")
                self.market_assert(True, realm)
                return
            if realm.startswith("api/") or self.headers.get("Upgrade"):
                self.market_assert(False, "unexpected-search-management-request")
            self.send_error(404)
            return
        if server.phase in SEARCH_CODE_PHASES:
            if page == "start" and realm in REALMS:
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Set-Cookie", f"{COOKIE}={realm}; HttpOnly; Secure; Path=/")
                self.end_headers()
                route = f"/{realm}/trade2/search/poe2/{url_quote(CODE_ONLY_LEAGUE)}/code-only"
                html = f"<h1>Code-only result: {realm}</h1><script>history.replaceState(null, '', {json.dumps(route)})</script>"
                self.wfile.write(html.encode("utf-8"))
                self.market_assert(True, realm)
                return
            if page in REALMS and (realm.startswith("api/") or realm.startswith("trade2/search/")):
                fetch = realm == "api/trade2/fetch/verified-listing" and parse_qs(parts.query) == {"query": [f"fresh-{page}"], "realm": ["poe2"]}
                result = realm == f"trade2/search/poe2/{url_quote(SEARCH_CODE_LEAGUES[page], safe='')}/fresh-{page}" and not parts.query
                step = f"{page}-renew-{'fetch' if fetch else 'result'}"
                if not self.market_assert(server.phase == SEARCH_CODE_PHASES[0] and (fetch or result) and self.realm_cookie() == page, step):
                    self.send_error(400)
                    return
                with server.lock:
                    server.search_code_requests[step] += 1
                if fetch:
                    self.reply(json.dumps({"result": [{"id": "verified-listing", "item": {"league": SEARCH_CODE_LEAGUES[page]}, "listing": {"price": {"amount": 1}}}]}))
                else:
                    self.reply(f"<h1>Refreshed results: {page}</h1>", "text/html; charset=utf-8")
                return
            self.send_error(404)
            return
        if server.phase == SEARCH_FOLDER_BACKUP_PHASE and (realm.startswith("api/") or self.headers.get("Upgrade")):
            self.market_assert(False, "unexpected-backup-api-request")
            self.send_error(400)
            return
        if server.phase in (PRICE_OPEN_PHASE, FIND_BETTER_OPEN_PHASE) and self.listing_open_navigation(page, realm):
            return
        if server.phase in FIND_BETTER_PHASES and "/api/trade2/" in parts.path:
            step = self.find_better_step(page) if page in REALMS else None
            comparing = server.phase == FIND_BETTER_COMPARISON_PHASE
            late = step == "late" and comparing and page == "global"
            fresh = step == "fresh" and (server.phase == FIND_BETTER_OPEN_PHASE
                                        or (server.phase == FIND_BETTER_PAGES_PHASE and page == "global"))
            if realm == "api/trade2/data/leagues" and (step in ("reject", "search") or late or fresh) and self.realm_cookie() == page:
                with server.lock:
                    server.find_better_requests[page, step + "-leagues"] += 1
                self.market_assert(True, f"{page}-{step}-leagues")
                self.reply(json.dumps({"result": [{"id": self.price_league(page)}]}))
                return
            if server.phase in FIND_BETTER_PAGING_PHASES and page in REALMS and realm.startswith("api/trade2/fetch/"):
                self.find_better_page_fetch(page, realm, parse_qs(parts.query), step)
                return
            if server.phase in FIND_BETTER_THRESHOLD_PHASES and page in REALMS and realm.startswith("api/trade2/fetch/"):
                self.find_better_threshold_fetch(page, realm, parse_qs(parts.query), step)
                return
            if server.phase == FIND_BETTER_FAVORITE_PHASES[0] and step in FIND_BETTER_FAVORITE_STEPS:
                self.find_better_favorite_fetch(page, realm, parse_qs(parts.query), step)
                return
            query = f"weighted-{page}" + ("-late" if late else "-fresh" if fresh else "")
            ids = self.find_better_ids()
            if (realm == "api/trade2/fetch/" + ",".join(ids) and (step == "search" or late or fresh) and self.realm_cookie() == page
                and parse_qs(parts.query) == {"realm": ["poe2"], "query": [query]}):
                fetch_kind = "late-fetch" if late else "fresh-fetch" if fresh else "fetch"
                with server.lock:
                    server.find_better_requests[page, fetch_kind] += 1
                self.market_assert(True, f"{page}-{fetch_kind}")
                if late:
                    release = server.root / "find-better-late-release.ready"
                    deadline = monotonic() + 10
                    while not release.is_file() and monotonic() < deadline:
                        sleep(.05)
                    if not release.is_file():
                        self.market_assert(False, f"{page}-late-release")
                        self.send_error(400)
                        return
                other = "cn" if page == "global" else "global"
                with_items = comparing or server.phase in (FIND_BETTER_FAVORITE_PHASES[0], FIND_BETTER_OPEN_PHASE)
                reference = json.loads((server.root / f"find-better-{page}-reference.json").read_bytes()) if with_items else {}
                items = {candidate["id"]: candidate["item"] for candidate in reference.get("candidates", [])}
                if comparing:
                    items["candidate-unsupported"] = {"name": "Unsupported rune candidate", "baseType": "Amethyst Ring",
                                                        "frameType": 2, "runeMods": ["+99 to maximum Life"]}
                amount = (7 if page == "global" else 11) + (10 if fresh else 0)
                self.reply(json.dumps({"result": [
                    {"id": listing, "realm": other if listing.endswith("wrong-realm") else page,
                     "item": {"league": self.price_league(other if listing.endswith("wrong-league") else page),
                              **items.get(listing, {"name": f"{page} weighted candidate" if listing == FIND_BETTER_IDS[0] else "Unverified candidate",
                                                   "baseType": "Amethyst Ring"})},
                     "listing": {"price": {"amount": amount, "currency": "exalted" if page == "global" else "chaos"}}}
                    for listing in ids]}))
                return
            self.market_assert(False, f"{page}-unexpected-find-better-request")
            self.send_error(400)
            return
        if server.phase in (*MULTI_LIVE_PHASES, *LIVE_BATCH_FIXTURE_PHASES):
            if page == "start" and realm in REALMS:
                if server.phase in LIVE_BATCH_FIXTURE_PHASES:
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html; charset=utf-8")
                    self.send_header("Set-Cookie", f"{COOKIE}={realm}; HttpOnly; Secure; Path=/")
                    self.end_headers()
                    self.wfile.write(f"<h1>Live batch fixture: {realm}</h1>".encode())
                    self.market_assert(True, realm)
                    return
                self.market_assert(self.realm_cookie() == realm, realm)
                self.reply(f"<!doctype html><title>Multiple Live targets</title><h1>Live fixture ready: {realm}</h1>",
                           "text/html; charset=utf-8")
                return
            if page in REALMS and realm.startswith(f"api/trade2/live/poe2/{LEAGUE}/multi-"):
                self.multi_live_socket(page, realm.split("/multi-", 1)[1])
                return
            if page in REALMS and realm.startswith("api/trade2/fetch/"):
                self.multi_live_fetch(page, realm.removeprefix("api/trade2/fetch/"), parse_qs(parts.query))
                return
            if "/api/trade2/" in parts.path:
                self.market_assert(False, f"{page}-unexpected-api")
                self.send_error(400)
                return
        if server.phase in (*SEARCH_FOLDER_PHASES, *SEARCH_FOLDER_EDIT_PHASES):
            if page == "start" and realm in REALMS:
                self.market_assert(True, realm)
                self.reply(f"<!doctype html><title>Search folders</title><h1>Market {realm}</h1>", "text/html; charset=utf-8")
                return
            if "/api/trade2/" in parts.path:
                self.market_assert(False, f"{page}-unexpected-folder-api")
                self.send_error(400)
                return
        if server.phase in MULTI_SEARCH_PHASES:
            if page == "start" and realm in REALMS:
                self.market_assert(self.realm_cookie() == realm, realm)
                script = ""
                if server.phase == "multi-search-save":
                    body = {**second_search_body(realm), "session": "fixture-must-not-be-saved"}
                    script = f"""<script>
                        fetch('/{realm}/api/trade2/search/poe2/{LEAGUE}', {{method:'POST',
                          headers:{{'Content-Type':'application/json'}}, body:JSON.stringify({json.dumps(body)})}})
                          .then(reply => reply.json()).then(result => {{
                            history.pushState(null, '', '/{realm}/trade2/search/poe2/{LEAGUE}/' + result.id);
                            document.querySelector('h1').textContent = 'Second search results ready';
                          }});
                        </script>"""
                self.reply(f"<!doctype html><title>Multiple saved searches</title><h1>Market {realm}</h1>{script}",
                           "text/html; charset=utf-8")
                return
            if page in REALMS and realm == "api/trade2/fetch/multi-listing":
                query = parse_qs(parts.query).get("query", [""])[0]
                key = query.removeprefix("replay-")
                with server.lock:
                    expected = server.search_replays[f"{page}-{key}-search"]
                    server.search_replays[f"{page}-{key}-fetch"] += 1
                if not self.market_assert(server.phase == "multi-search-restart" and expected > 0
                                          and key in (f"{page}-old", f"{page}-new") and self.realm_cookie() == page
                                          and parse_qs(parts.query) == {"query": [query], "realm": ["poe2"]}, f"{page}-{key}-fetch"):
                    self.send_error(400)
                    return
                self.reply(json.dumps({"result": [{"id": "multi-listing", "item": {}, "listing": {}}]}))
                return
            if page in REALMS and realm.startswith(f"trade2/search/poe2/{LEAGUE}/replay-{page}-"):
                kind = realm.rsplit("-", 1)[-1]
                self.market_assert(kind in ("old", "new") and self.realm_cookie() == page, f"{page}-{kind}-result")
                self.reply(f"<!doctype html><h1>Restored {page} {kind} search</h1>", "text/html; charset=utf-8")
                return
            if "/api/trade2/" in parts.path:
                self.market_assert(False, f"{page}-unexpected-api")
                self.send_error(400)
                return
        if server.phase == ELECTRON_SEARCH_RESTORE_PHASE:
            if page == "start" and realm in REALMS and not self.headers.get("Upgrade"):
                self.market_assert(not self.realm_cookie(), realm)
                self.reply(f"<!doctype html><h1>Search fixture ready: {realm}</h1>", "text/html; charset=utf-8")
                return
            name, search = self.electron_search_replay()
            if (search is not None and self.path == search["resultPath"] and server.search_replays[name] == 1
                    and not self.headers.get("Upgrade")):
                self.market_assert(True, f"{name}-result-page")
                self.reply("<!doctype html><title>Restored Electron search</title>", "text/html; charset=utf-8")
                return
            if "/api/" in parts.path or "/trade2/search/" in parts.path or self.headers.get("Upgrade"):
                self.market_assert(False, "unexpected-electron-search-request")
            self.send_error(404)
            return
        if server.phase == "nsh-search-backup":
            if page == "start" and realm in REALMS:
                self.market_assert(not self.realm_cookie(), realm)
                self.reply(f"<!doctype html><title>Saved search fixture</title><h1>Search fixture ready: {realm}</h1>",
                           "text/html; charset=utf-8")
                return
            if "/api/trade2/" in parts.path:
                self.market_assert(False, f"{page}-unexpected-api")
                self.send_error(400)
                return
            for mode in ("fresh", "conflict"):
                if page in REALMS and realm == f"trade2/search/poe2/{LEAGUE}/replay-{mode}-{page}":
                    self.market_assert(True, f"{mode}-{page}-result-page")
                    self.reply("<!doctype html><title>Restored saved search</title>", "text/html; charset=utf-8")
                    return
        if server.phase in (*LOCAL_FAVORITE_PHASES, "equipment-restore") and "/api/trade2/" in parts.path:
            self.market_assert(False, f"{page}-unexpected-api")
            self.send_error(400)
            return
        if server.phase == "equipment-restore" and page == "start" and realm in REALMS:
            self.market_assert(not self.realm_cookie(), realm)
            self.reply("<!doctype html><title>Equipment recovery fixture</title>", "text/html; charset=utf-8")
            return
        if server.phase in LOCAL_FAVORITE_PHASES and page == "start" and realm in REALMS:
            self.market_assert(True, realm)
            self.reply("<!doctype html><title>Local favorites fixture</title>", "text/html; charset=utf-8")
            return
        if server.phase in LIVE_FAULT_MODES and page in REALMS:
            if realm == f"api/trade2/live/poe2/{LEAGUE}/live-{page}":
                self.live_socket(page)
                return
            if realm.startswith("api/trade2/fetch/"):
                self.live_fetch_recovery(page, realm.removeprefix("api/trade2/fetch/"), parse_qs(parts.query))
                return
        if server.phase == "live" and page in REALMS:
            if realm == f"api/trade2/live/poe2/{LEAGUE}/live-{page}":
                self.live_socket(page)
                return
            if realm == f"api/trade2/fetch/{LATE_TOKEN}":
                self.market_assert(False, f"{page}-late-opportunity-fetch")
                self.send_error(400)
                return
            live_fetches = (LIVE_TOKEN, BACKGROUND_TOKEN) if page == "cn" else (LIVE_ID, BACKGROUND_ID)
            if realm in [f"api/trade2/fetch/{value}" for value in live_fetches]:
                background = realm.endswith("/" + live_fetches[1])
                kind = "background-fetch" if background else "fetch"
                with server.lock:
                    server.live_requests[f"{page}-{kind}"] += 1
                if not self.market_assert(self.realm_cookie() == page and parse_qs(parts.query) == {
                    "query": [f"live-{page}"], "realm": ["poe2"],
                }, f"{page}-live-{kind}"):
                    self.send_error(400)
                    return
                self.reply(json.dumps({"result": [
                    {"id": BACKGROUND_ID if background else LIVE_ID,
                     "item": {"name": f"Verified {page} {'background' if background else 'Live'} listing", "league": LIBRARY_LEAGUE},
                     "listing": {"price": {"amount": 17 if page == "global" else 23, "currency": "exalted"},
                                 "account": {"name": "Do not project Live seller"}}},
                    {"id": "wrong-league", "item": {"name": "Wrong realm Live listing", "league": "foreign"},
                     "listing": {"price": {"amount": 2, "currency": "exalted"}}},
                ]}))
                return
        from_library = self.library_price(page)
        price_league = LIBRARY_LEAGUE if from_library else self.price_league(page)
        reference_prefix = "library-price" if from_library else "price"
        if server.phase == PRICE_OPEN_PHASE and page in REALMS:
            reference_prefix = "open-" + self.price_open_step(page)
        if page in REALMS and realm == "api/trade2/data/leagues":
            if not self.market_assert(self.price_request_allowed(page) and self.realm_cookie() == page, f"{page}-{reference_prefix}-leagues"):
                self.send_error(400)
                return
            with server.lock:
                server.price_lookups[page] = server.price_lookups.get(page, 0) + 1
            self.reply(json.dumps({"result": [{"id": price_league, "realm": "poe2"}]}))
            return
        if page in REALMS and realm == "api/trade2/data/items":
            if not self.market_assert(self.price_request_allowed(page) and self.realm_cookie() == page, f"{page}-{reference_prefix}-items"):
                self.send_error(400)
                return
            self.reply(json.dumps({"result": [{"id": "accessory", "entries": [
                {"type": PRICE_BASES[page]}, {"type": LOCALIZED_PRICE_BASES[page]},
            ]}]}))
            return
        if page in REALMS and realm == "api/trade2/data/stats":
            if not self.market_assert(self.price_request_allowed(page) and not from_library and self.realm_cookie() == page, f"{page}-price-stats"):
                self.send_error(400)
                return
            localized_china = (server.root / "restart-cn-localized-affixes.enabled").exists()
            stat = MANA_STAT if page == "global" or localized_china else "explicit.stat_3299347043"
            reference = server.price_affix_reference.get(page)
            if reference and "queries" in reference:
                ids = [entry["id"] for entry in reference["queries"]["reviewed"]["query"]["stats"][0]["filters"]]
            else:
                ids = [stat] if not reference else ["explicit.stat_3299347043", *(entry["id"] for entry in reference["stats"][0]["filters"])]
            self.reply(json.dumps({"result": [{"id": "explicit", "entries": [{"id": value, "option": {}} for value in ids]}]}))
            return
        if page in REALMS and realm == "api/trade2/fetch/" + ",".join(self.price_ids()):
            filter_step = self.price_filter_step(page)
            with_affixes = filter_step == "reviewed" or parse_qs(parts.query).get("query") == [f"affix-{page}"]
            prefix = self.price_filter_prefix(filter_step) if filter_step else "affix" if with_affixes and not from_library else reference_prefix
            expected_id = f"{prefix}-{page}"
            if not self.market_assert(self.price_request_allowed(page) and self.realm_cookie() == page
                                      and parse_qs(parts.query) == {"query": [expected_id], "realm": ["poe2"]},
                                      f"{page}-{prefix}-fetch"):
                self.send_error(400)
                return
            first, second = ((23, 24) if from_library else (31, 32) if with_affixes and page == "cn" else (19, 21) if with_affixes else (11, 12) if page == "cn" else (7, 8))
            currency = "chaos" if page == "cn" else "exalted"

            verified_base = PRICE_BASES[page] if from_library or (with_affixes and page == "global") else LOCALIZED_PRICE_BASES[page]
            if page in server.price_affix_reference:
                verified_base = server.price_affix_reference[page]["base"]
                with server.lock:
                    server.price_affix_fetches[f"{page}:{filter_step}" if filter_step else page] += 1

            def quote(id, amount, base=verified_base, league=price_league):
                return {"id": id, "item": {"baseType": base, "league": league, "frameType": 2},
                        "listing": {"price": {"amount": amount, "currency": currency},
                                    "account": {"name": "fixture-seller-must-not-appear"}}}

            foreign = "global" if page == "cn" else "cn"
            rows = [quote("priced-second", second), quote("wrong-base", 401, base="Wrong base"),
                    quote("duplicate-price", 402), quote("duplicate-price", 403),
                    quote("wrong-league", 404, league=PRICE_LEAGUES[foreign]),
                    quote("unexpected-id", 405), quote("priced-first", first)]
            if server.phase in PRICE_LISTING_PHASES:
                rows.extend([dict(quote("wrong-realm", 406), realm=foreign), quote("wrong-item-realm", 407), quote("no-league", 408, league=None)])
                rows[-2]["item"]["realm"] = foreign
                for row in rows:
                    position = {"priced-first": 1, "priced-second": 2}.get(row["id"], 9)
                    row["item"].update({"name": f"{page} fixture item {position}", "ilvl": 70 + position,
                                        "properties": [{"name": "Fixture property %0", "values": [[position, 0]]}],
                                        "explicitMods": [f"<<fixture>> Verified modifier {page} {position}"]})
                    row["listing"]["whisper"] = "fixture-whisper-must-not-appear"
                    if server.phase == PRICE_VISIT_PHASE:
                        row["listing"]["hideout_token"] = "stale.quote.token"
                with server.lock:
                    kind = prefix + "-fetch" if server.phase == PRICE_OPEN_PHASE else "fetch"
                    server.price_detail_requests[page, kind] += 1
            self.reply(json.dumps({"result": rows}))
            return
        if page in REALMS and realm.startswith("api/trade2/fetch/"):
            if server.phase == PRICE_VISIT_PHASE:
                listing_id = realm.removeprefix("api/trade2/fetch/")
                step = {PRICE_IDS[0]: "wrong-realm", PRICE_IDS[1]: "verified"}.get(listing_id)
                approval = server.root / f"price-visit-{page}.ready"
                valid = (step is not None and approval.is_file() and approval.read_text(encoding="ascii") == step
                         and self.realm_cookie() == page
                         and parse_qs(parts.query) == {"query": [f"price-{page}"], "realm": ["poe2"]})
                if not self.market_assert(valid, f"{page}-visit-{step}"):
                    self.send_error(400)
                    return
                foreign = "global" if page == "cn" else "cn"
                with server.lock:
                    server.price_detail_requests[page, step] += 1
                self.reply(json.dumps({"result": [{"id": listing_id, "realm": foreign if step == "wrong-realm" else page,
                    "item": {"league": PRICE_LEAGUES[page]}, "listing": {"hideout_token": f"fresh.{page}.token"}}]}))
                return
            if server.phase == PRICE_FAVORITE_PHASE:
                approval = server.root / f"price-favorite-{page}.ready"
                step = approval.read_text(encoding="ascii") if approval.is_file() else None
                listing_id = PRICE_IDS[1]
                valid = step in ("wrong-league", "wrong-realm", "save") and realm == f"api/trade2/fetch/{listing_id}" \
                    and self.realm_cookie() == page and parse_qs(parts.query) == {"query": [f"price-{page}"], "realm": ["poe2"]}
                if not self.market_assert(valid, f"{page}-favorite-{step}"):
                    self.send_error(400)
                    return
                foreign = "cn" if page == "global" else "global"
                with server.lock:
                    server.price_detail_requests[page, step] += 1
                self.reply(json.dumps({"result": [{"id": listing_id, "realm": foreign if step == "wrong-realm" else page,
                    "item": {"name": f"{page} fixture item 2", "baseType": LOCALIZED_PRICE_BASES[page], "frameType": 2,
                             "league": PRICE_LEAGUES[foreign if step == "wrong-league" else page], "ilvl": 72,
                             "explicitMods": ["+21 to maximum Mana" if page == "global" else "+22最大魔力"]},
                    "listing": {"price": {"amount": 8 if page == "global" else 12, "currency": "exalted" if page == "global" else "chaos"},
                                "account": {"name": "fixture-seller-must-not-be-saved"}, "whisper": "fixture-whisper-must-not-be-saved"}}]}))
                return
            if server.phase in (PRICE_DETAILS_PHASE, PRICE_OPEN_PHASE):
                self.market_assert(False, f"{page}-unexpected-detail-fetch")
                self.send_error(400)
                return
            listing = realm.removeprefix("api/trade2/fetch/")
            if listing in (FAVORITE_ID, "wrong-fetch-id"):
                valid = server.phase == "restart" and self.realm_cookie() == page and parse_qs(parts.query) == {
                    "query": [f"restored-{page}"], "realm": ["poe2"],
                }
                if not self.market_assert(valid, f"{page}-favorite-fetch-{listing}"):
                    self.send_error(400)
                    return
                with server.lock:
                    key = page, listing
                    server.favorite_fetches[key] = server.favorite_fetches.get(key, 0) + 1
                self.reply(json.dumps({"result": [{
                    "id": FAVORITE_ID if listing == FAVORITE_ID else "different-id",
                    "item": {"name": f"Verified {page} item", "baseType": "Amethyst Ring", "rarity": "Rare",
                             "league": "Fixture + 赛季", "ilvl": 75, "explicitMods": [favorite_mod(page)],
                             "whisper": "fixture-must-not-be-saved"},
                    "listing": {"price": {"amount": 3, "currency": "exalted"},
                                "account": {"name": "fixture-must-not-be-saved"}},
                }]}))
                return
            if listing != f"listing-{page}":
                self.market_assert(False, f"{page}-unexpected-listing-fetch")
                self.send_error(400)
                return
        if page in REALMS and realm == f"api/trade2/fetch/listing-{page}":
            if not self.market_assert(server.phase == "restart" and self.realm_cookie() == page
                                      and parse_qs(parts.query) == {"query": [f"restored-{page}"], "realm": ["poe2"]},
                                      f"{page}-fetch"):
                self.send_error(400)
                return
            self.reply(json.dumps({"result": [{"id": f"listing-{page}", "item": {}, "listing": {}}]}))
            return
        if page in REALMS and realm == f"trade2/search/poe2/{LEAGUE}/restored-{page}":
            self.market_assert(server.phase == "restart" and self.realm_cookie() == page, f"{page}-result-page")
            with server.lock:
                server.result_pages[page] = server.result_pages.get(page, 0) + 1
                heading = "Restored" if server.result_pages[page] == 1 else "Reloaded"
            foreign = "cn" if page == "global" else "global"
            self.reply(f"""<!doctype html><title>Restored results</title>
                <base href="http://127.0.0.1:{server.server_port}/">
                <h1>{heading} results: {page}</h1>
                <div class="resultset">
                  <div class="row" role="group" aria-label="Valid listing card" data-id="{FAVORITE_ID}" data-realm="{page}">Forged DOM title and price</div>
                  <div class="row" role="group" aria-label="Foreign listing card" data-id="foreign-row-id" data-realm="{foreign}">Foreign realm</div>
                  <div class="row" role="group" aria-label="Expired query card" data-id="other-query-id" data-query-id="foreign-query">Stale query</div>
                </div><script>
                  history.replaceState(null, '', location.origin + location.pathname + '?fixture-must-not-be-saved=1');
                  const observer = new MutationObserver(() => {{
                    const button = document.querySelector('[data-superpoe-market-favorite]');
                    if (!button) return;
                    observer.disconnect();
                    button.dispatchEvent(new MouseEvent('click', {{ bubbles: true }}));
                    const isolated = typeof window.superpoeMarketCard === 'undefined' && typeof window.superpoeMarketCardStatus === 'undefined';
                    fetch(new URL('/card-isolation/{page}?isolated=' + isolated, location.origin));
                    const row = document.createElement('div');
                    row.className = 'row'; row.dataset.id = 'wrong-fetch-id'; row.setAttribute('role', 'group');
                    row.setAttribute('aria-label', 'Failed listing card'); row.textContent = 'Mismatched Fetch result';
                    document.querySelector('.resultset').append(row);
                  }});
                  observer.observe(document.querySelector('.resultset'), {{ childList: true, subtree: true }});
                </script>
                """, "text/html; charset=utf-8")
            return
        if page == "card-isolation" and realm in REALMS:
            self.market_assert(server.phase == "restart" and self.realm_cookie() == realm
                               and parse_qs(parts.query) == {"isolated": ["true"]}, f"{realm}-card-isolation")
            self.reply("{}")
            return
        if page == "blocked":
            with server.lock:
                server.errors.append("Out-of-origin popup reached the server")
        if realm not in ("cn", "global") or page not in ("start", "popup", "seen"):
            self.send_error(404)
            return

        with server.lock:
            phase = server.phase
            clearing = phase == "clear" and (server.root / "clear-requested").exists()
            step = realm + ("-cleared" if realm == "cn" and clearing else "-after-clear" if clearing else "")
            expected = "" if phase == SEARCH_FOLDER_BACKUP_PHASE or (realm == "cn" and (clearing or phase == "after-clear")) else realm
        expected_cookie = "" if phase == "seed" and page == "start" else expected
        valid = self.realm_cookie() == expected_cookie
        self.send_response(200)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "text/html; charset=utf-8")
        if page == "start" and phase == "seed":
            self.send_header("Set-Cookie", f"{COOKIE}={realm}; Max-Age=3600; HttpOnly; Secure; Path=/")
        self.end_headers()

        if page == "start":
            seed = f"localStorage.setItem({json.dumps(COOKIE)}, {json.dumps(realm)});" if phase == "seed" else ""
            blocked = f"http://127.0.0.1:{server.server_port}/blocked/{realm}"
            base = f'<base href="http://127.0.0.1:{server.server_port}/">' if phase == "restart" else ""
            body = f"""<!doctype html><title>Fixture {realm}</title>{base}<h1>Fixture {realm}</h1><script>
                {seed} window.open({json.dumps(blocked)}, '_blank');
                window.open(new URL('/popup/{realm}', location.origin), '_blank');
                {self.search_page(realm) if phase == 'seed' else ''}
                </script>"""
        elif page == "popup":
            body = f"""<!doctype html><title>Fixture popup {realm}</title><script>
                const evidence = new URLSearchParams({{
                    opener: String(window.opener !== null),
                    storage: localStorage.getItem({json.dumps(COOKIE)}) ?? '',
                    httponly: String(!document.cookie.includes({json.dumps(COOKIE + '=')})),
                }});
                fetch('/seen/{realm}?' + evidence).finally(() => window.close());
                </script>"""
        else:
            valid &= parse_qs(parts.query, keep_blank_values=True) == {
                "opener": ["true"], "storage": [expected], "httponly": ["true"],
            }
            body = ""
        with server.lock:
            if valid:
                seen = server.seen.setdefault(step, set())
                seen.add(page)
                if seen == {"start", "popup", "seen"}:
                    (server.root / f"{phase}-{step}.ok").touch()
            else:
                server.errors.append(f"{phase}/{step}: unexpected browser state at {page}")
        self.wfile.write(body.encode("utf-8"))


def favorite_file_state(equipment, *extra):
    return {path: (sha256(path.read_bytes()).hexdigest(), path.stat().st_mtime_ns)
            for path in [*extra, *equipment.glob("*/listing-*.json")] if path.is_file()}


def seed_foil_favorites(equipment, samples):
    manifest = json.loads((ROOT.parent.parent / "public/pob-lua/manifest.json").read_bytes())
    for sample in samples.values():
        realm, league = sample["realm"], sample["league"]
        directory = equipment / realm
        directory.mkdir(parents=True)
        item = sample["itemFields"]
        raw = sample["canonicalRaw"].replace("Rarity: RELIC", "Rarity: UNIQUE", 1)
        ordinary = "ordinary-first"
        snapshot = {"id": ordinary, "itemLeague": league, "name": sample["name"], "baseType": sample["base"],
                    "rarity": "Unique", "itemLevel": item["ilvl"], "implicitMods": item["implicitMods"], "explicitMods": item["explicitMods"],
                    "price": {"amount": 19 if realm == "cn" else 17, "currency": sample["currency"]}}
        source = {"schemaVersion": 1, "kind": "market-favorite", "resolution": "normalized", "realm": realm,
                  "listingId": ordinary, "queryId": f"ordinary-{realm}", "leagueId": league, "sourceUrl": "",
                  "capturedAtMs": 1, "snapshot": snapshot, "item": {"format": "pob2-item", "raw": raw,
                  "fingerprint": sha256(raw.encode()).hexdigest(), "pobVersion": manifest["pob"]["version"],
                  "gameDataVersion": manifest["version"]}}
        (directory / f"listing-{sha256(ordinary.encode()).hexdigest()}.json").write_text(json.dumps(source, ensure_ascii=False), encoding="utf-8")
        if realm == "cn":
            foil = "foil-first"
            legacy = {**source, "listingId": foil, "queryId": "legacy-foil", "resolution": "unresolved",
                      "snapshot": {**snapshot, "id": foil, "rarity": "Foil Unique", "evidence": {
                          "quality": None, "corrupted": item["corrupted"], "identified": True, "complete": False}}}
            legacy.pop("item")
            (directory / f"listing-{sha256(foil.encode()).hexdigest()}.json").write_text(json.dumps(legacy, ensure_ascii=False), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("exe", nargs="?", type=Path, default=ROOT / "target/debug/superpoe-nsh-preview.exe")
    phases = parser.add_mutually_exclusive_group()
    phases.add_argument("--live-fetch-recovery", dest="phase", action="store_const", const=LIVE_FETCH_PHASE,
                        help="run only seed and in-flight Live Fetch recovery")
    phases.add_argument("--live-rate-status", dest="phase", action="store_const", const=LIVE_RATE_STATUS_PHASE,
                        help="run only seed and the three Live rate-limit status cases")
    phases.add_argument("--electron-live-restore", dest="phase", action="store_const", const=ELECTRON_LIVE_RESTORE_PHASE,
                        help="restore Electron v1/v2 Live targets in both realms and verify cold paused status")
    phases.add_argument("--electron-search-restore", dest="phase", action="store_const", const=ELECTRON_SEARCH_RESTORE_PHASE,
                        help="restore Electron v3 saved searches and folders in both realms and verify cold replay")
    phases.add_argument("--saved-search-legacy-backup", dest="phase", action="store_const", const="nsh-search-backup",
                        help="verify native export and cold restore of legacy v1 saved searches")
    phases.add_argument("--saved-searches", dest="phase", action="store_const", const="multi-search",
                        help="run legacy seed, save a second search per realm, and verify cold restore")
    phases.add_argument("--saved-search-folders", dest="phase", action="store_const", const="search-folders",
                        help="create and move search folders in each realm and verify cold persistence")
    phases.add_argument("--saved-search-folder-rename", dest="phase", action="store_const", const="search-folder-rename",
                        help="rename one realm's existing search folder and verify cold persistence without changing searches")
    phases.add_argument("--saved-search-folder-delete", dest="phase", action="store_const", const="search-folder-delete",
                        help="delete one realm's folder and verify unfiled membership and search order after cold start")
    phases.add_argument("--saved-search-nested-folders", dest="phase", action="store_const", const="search-folder-nest",
                        help="create nested Global folders and verify parent links, membership and realm isolation after cold start")
    phases.add_argument("--saved-search-folder-move", dest="phase", action="store_const", const="search-folder-move",
                        help="move a subtree, check blocked cyclic destinations and verify cold grouping and realm isolation")
    phases.add_argument("--saved-search-folder-order", dest="phase", action="store_const", const="search-folder-order",
                        help="reorder root folders and immediate children, verifying cold order and realm isolation")
    phases.add_argument("--saved-search-card-order", dest="phase", action="store_const", const=SEARCH_CARD_ORDER_PHASES[0],
                        help="reorder cards in one directory and verify conditions, membership and cold order")
    phases.add_argument("--saved-search-folder-backup", dest="phase", action="store_const", const=SEARCH_FOLDER_BACKUP_PHASE,
                        help="round-trip both saved search folder trees through native backup dialogs and a cold start")
    phases.add_argument("--saved-search-manage", dest="phase", action="store_const", const=SEARCH_MANAGE_PHASES[0],
                        help="edit, replace and delete one saved search through the native window, including cold readback")
    phases.add_argument("--saved-search-code-refresh", dest="phase", action="store_const", const=SEARCH_CODE_PHASES[0],
                        help="explicitly renew stale search codes in each realm and check code-only guidance and cold persistence")
    phases.add_argument("--multi-live", dest="phase", action="store_const", const="multi-live",
                        help="verify independent Live targets in both realms and cold compatibility")
    phases.add_argument("--live-priority", dest="phase", action="store_const", const=LIVE_PRIORITY_PHASES[0],
                        help="edit priorities independently and verify paused cold state and opposite-realm isolation")
    phases.add_argument("--live-overlay-priority", dest="phase", action="store_const", const=LIVE_OVERLAY_PRIORITY_PHASE,
                        help="verify opportunity overlay ranking, fair slots and retained shared listing matches")
    phases.add_argument("--live-batches", dest="phase", action="store_const", const=LIVE_BATCH_PHASES[0],
                        help="verify same-realm targets keep separate batches and retain them after stopping and a cold start")
    phases.add_argument("--live-complete", dest="phase", action="store_const", const=LIVE_COMPLETE_PHASES[0],
                        help="complete one running target, create its successor and verify both after a cold start")
    phases.add_argument("--live-delete", dest="phase", action="store_const", const=LIVE_DELETE_PHASES[0],
                        help="confirm removal of one running target and verify its saved search and read-only history")
    phases.add_argument("--live-sync", dest="phase", action="store_const", const=LIVE_SYNC_PHASES[0],
                        help="replace a saved search and verify explicit Live sync, connection rollback and cold history")
    phases.add_argument("--live-opportunity-history", dest="phase", action="store_const", const=LIVE_HISTORY_PHASES[0],
                        help="verify historical Fetch summaries, grouped multi-target hits and disconnected cold browsing")
    phases.add_argument("--live-alert-sound", dest="phase", action="store_const", const=LIVE_SOUND_PHASES[0],
                        help="capture native Live alert audio and verify silence for failed Fetch and cold history")
    phases.add_argument("--live-visit-hideout", dest="phase", action="store_const", const=LIVE_VISIT_PHASES[0],
                        help="verify explicit original-realm Fetch and one freshly verified hideout POST per selection")
    phases.add_argument("--price-affix-bounds", dest="phase", action="store_const", const="price-affix-bounds",
                        help="verify edited per-affix bounds against Electron in both realms")
    phases.add_argument("--price-multiline-affixes", dest="phase", action="store_const", const=PRICE_MULTILINE_PHASE,
                        help="verify one-roll two-line affixes match Electron and ambiguous compounds do not submit")
    phases.add_argument("--price-corrupted-blood", dest="phase", action="store_const", const=PRICE_CORRUPTED_BLOOD_PHASE,
                        help="verify default and edited Corrupted Blood duration bounds against Electron in both realms")
    phases.add_argument("--price-gemini-surge", dest="phase", action="store_const", const=PRICE_GEMINI_SURGE_PHASE,
                        help="verify Gemini Surge filters use the cold surge roll and match Electron in both realms")
    phases.add_argument("--price-attack-physical", dest="phase", action="store_const", const=PRICE_ATTACK_PHYSICAL_PHASE,
                        help="verify default and edited added attack physical damage bounds against Electron in both realms")
    phases.add_argument("--price-physical-thorns", dest="phase", action="store_const", const=PRICE_PHYSICAL_THORNS_PHASE,
                        help="verify default and edited physical Thorns damage bounds against Electron in both realms")
    phases.add_argument("--price-attack-chaos", dest="phase", action="store_const", const=PRICE_ATTACK_CHAOS_PHASE,
                        help="verify default and edited added attack chaos damage bounds against Electron in both realms")
    phases.add_argument("--price-attack-fire", dest="phase", action="store_const", const=PRICE_ATTACK_FIRE_PHASE,
                        help="verify added attack fire damage against Electron while excluding the same-text implicit in both realms")
    phases.add_argument("--price-attack-cold", dest="phase", action="store_const", const=PRICE_ATTACK_COLD_PHASE,
                        help="verify default and edited added attack cold damage bounds against Electron in both realms")
    phases.add_argument("--price-attack-lightning", dest="phase", action="store_const", const=PRICE_ATTACK_LIGHTNING_PHASE,
                        help="verify default and edited added attack lightning damage bounds against Electron in both realms")
    phases.add_argument("--price-local-lightning", dest="phase", action="store_const", const=PRICE_LOCAL_LIGHTNING_PHASE,
                        help="verify default and edited local weapon lightning damage bounds against Electron in both realms")
    phases.add_argument("--price-local-cold", dest="phase", action="store_const", const=PRICE_LOCAL_COLD_PHASE,
                        help="verify default and edited local weapon cold damage bounds against Electron in both realms")
    phases.add_argument("--price-local-fire", dest="phase", action="store_const", const=PRICE_LOCAL_FIRE_PHASE,
                        help="verify default and edited local weapon fire damage bounds against Electron in both realms")
    phases.add_argument("--price-local-physical", dest="phase", action="store_const", const=PRICE_LOCAL_PHYSICAL_PHASE,
                        help="verify default and edited local weapon physical damage bounds against Electron in both realms")
    phases.add_argument("--price-local-attack-speed", dest="phase", action="store_const", const=PRICE_LOCAL_ATTACK_SPEED_PHASE,
                        help="verify local weapon attack speed against Electron and distinguish the global roll in both realms")
    phases.add_argument("--price-local-accuracy", dest="phase", action="store_const", const=PRICE_LOCAL_ACCURACY_PHASE,
                        help="verify local weapon accuracy against Electron and distinguish the global roll in both realms")
    phases.add_argument("--price-local-evasion", dest="phase", action="store_const", const=PRICE_LOCAL_EVASION_PHASE,
                        help="verify local armour evasion against Electron and distinguish the global roll in both realms")
    phases.add_argument("--price-local-flat-evasion", dest="phase", action="store_const", const=PRICE_LOCAL_FLAT_EVASION_PHASE,
                        help="verify local flat evasion against Electron and distinguish the global roll in both realms")
    phases.add_argument("--price-local-armour", dest="phase", action="store_const", const=PRICE_LOCAL_ARMOUR_PHASE,
                        help="verify local increased armour against Electron and distinguish the global roll in both realms")
    phases.add_argument("--price-local-flat-armour", dest="phase", action="store_const", const=PRICE_LOCAL_FLAT_ARMOUR_PHASE,
                        help="verify local flat armour against Electron and distinguish the global roll in both realms")
    phases.add_argument("--price-local-energy-shield", dest="phase", action="store_const", const=PRICE_LOCAL_ENERGY_SHIELD_PHASE,
                        help="verify local increased energy shield against Electron and distinguish the global maximum in both realms")
    phases.add_argument("--price-local-flat-energy-shield", dest="phase", action="store_const", const=PRICE_LOCAL_FLAT_ENERGY_SHIELD_PHASE,
                        help="verify local flat energy shield against Electron and distinguish the global roll in both realms")
    phases.add_argument("--price-local-block", dest="phase", action="store_const", const=PRICE_LOCAL_BLOCK_PHASE,
                        help="verify local increased block chance against Electron and distinguish the global roll in both realms")
    phases.add_argument("--price-added-block", dest="phase", action="store_const", const=PRICE_ADDED_BLOCK_PHASE,
                        help="verify Rearguard's explicit added block chance against Electron in both realms")
    phases.add_argument("--price-maximum-block", dest="phase", action="store_const", const=PRICE_MAXIMUM_BLOCK_PHASE,
                        help="verify The Anvil's explicit maximum block chance against Electron in both realms")
    phases.add_argument("--price-negative-maximum-block", dest="phase", action="store_const", const=PRICE_NEGATIVE_MAXIMUM_BLOCK_PHASE,
                        help="verify legacy Svalinn's signed maximum block chance bounds against Electron in both realms")
    phases.add_argument("--price-local-poison", dest="phase", action="store_const", const=PRICE_LOCAL_POISON_PHASE,
                        help="verify Splinter of Lorrata's local Poison chance against Electron's numeric template in both realms")
    phases.add_argument("--price-global-poison", dest="phase", action="store_const", const=PRICE_GLOBAL_POISON_PHASE,
                        help="verify Snakebite's global Poison chance against Electron in both realms")
    phases.add_argument("--price-flask-duration", dest="phase", action="store_const", const=PRICE_FLASK_DURATION_PHASE,
                        help="verify Blood of the Warrior's flask duration against the archived Electron requests in both realms")
    phases.add_argument("--price-charm-duration", dest="phase", action="store_const", const=PRICE_CHARM_DURATION_PHASE,
                        help="verify Forsaken Bangle's charm duration against the archived Electron requests in both realms")
    phases.add_argument("--price-belt-charm-slots", dest="phase", action="store_const", const=PRICE_BELT_CHARM_SLOTS_PHASE,
                        help="verify Bijouborne's explicit extra charm slots separately from its intrinsic slots in both realms")
    phases.add_argument("--price-helmet-charm-slots", dest="phase", action="store_const", const=PRICE_HELMET_CHARM_SLOTS_PHASE,
                        help="verify Elevore's explicit global charm slots separately from the same-hash rune Stat in both realms")
    phases.add_argument("--price-experience-gain", dest="phase", action="store_const", const=PRICE_EXPERIENCE_GAIN_PHASE,
                        help="verify Cornathaum's explicit experience gain separately from the map and rune Stats in both realms")
    phases.add_argument("--price-shield-mana-loss", dest="phase", action="store_const", const=PRICE_SHIELD_MANA_LOSS_PHASE,
                        help="verify the signed Arvil's Wheel Search against the archived Electron requests in both realms")
    phases.add_argument("--price-jewel-mana-recovery", dest="phase", action="store_const", const=PRICE_JEWEL_MANA_RECOVERY_PHASE,
                        help="verify the Sapphire recovery suffix and category-only Search in both realms")
    phases.add_argument("--price-delirium-source-gate", dest="phase", action="store_const", const=PRICE_DELIRIUM_SOURCE_PHASE,
                        help="reject a copied Delirium duration line on unrelated equipment in both realms")
    phases.add_argument("--price-delirium-tablet", dest="phase", action="store_const", const=PRICE_DELIRIUM_TABLET_PHASE,
                        help="verify the current Delirium Tablet suffix and exact catalog gates in both realms")
    phases.add_argument("--price-fixed-option", dest="phase", action="store_const", const=PRICE_OPTION_PHASE,
                        help="verify a passive enchant option against Electron and reject ambiguous or unavailable options")
    phases.add_argument("--price-legacy-amethyst", dest="phase", action="store_const", const=PRICE_LEGACY_PHASE,
                        help="verify the Mageblood Amethyst Search and reject conflicting option labels in both realms")
    phases.add_argument("--price-item-states", dest="phase", action="store_const", const="price-item-states",
                        help="verify direct and reviewed item-state queries against Electron in both realms")
    phases.add_argument("--price-trade-filters", dest="phase", action="store_const", const="price-trade-filters",
                        help="verify budget, currency and listing time queries against Electron in both realms")
    phases.add_argument("--price-listing-details", dest="phase", action="store_const", const=PRICE_DETAILS_PHASE,
                        help="verify selected native listing details reuse the original Fetch in both realms")
    phases.add_argument("--price-listing-favorite", dest="phase", action="store_const", const=PRICE_FAVORITE_PHASE,
                        help="verify selected native price favorites and same-ID realm isolation")
    phases.add_argument("--price-listing-open", dest="phase", action="store_const", const=PRICE_OPEN_PHASE,
                        help="open the selected price listing's verified Search in its realm and reject a stale result after reload")
    phases.add_argument("--price-listing-visit", dest="phase", action="store_const", const=PRICE_VISIT_PHASE,
                        help="verify explicit hideout travel for an ordinary price listing in each realm")
    phases.add_argument("--price-unique-name", dest="phase", action="store_const", const=PRICE_UNIQUE_PHASE,
                        help="verify three-language unique identity, Fetch, favorites and hideout rechecks in both realms")
    phases.add_argument("--price-unique-foil", dest="phase", action="store_const", const=PRICE_FOIL_PHASE,
                        help="verify ordinary and foil quotes and selected actions cannot mix in either realm")
    phases.add_argument("--foil-favorite-pob", dest="phase", action="store_const", const=PRICE_FOIL_POB_PHASE,
                        help="save exact foil listings as PoB RELIC items and read them cold alongside ordinary favorites")
    phases.add_argument("--equipment-workbench-source", dest="phase", action="store_const", const=WORKBENCH_SOURCE_PHASE,
                        help="open the selected build and both saved marketplace sources from the equipment workbench")
    phases.add_argument("--equipment-workbench-similar", dest="phase", action="store_const", const=WORKBENCH_SIMILAR_PHASE,
                        help="review and search the selected equipment in the correct marketplace realm")
    phases.add_argument("--find-better", dest="phase", action="store_const", const=FIND_BETTER_PHASE,
                        help="verify read-only PoB2 weighted candidates from the current slot in both realms")
    phases.add_argument("--find-better-comparison", dest="phase", action="store_const", const=FIND_BETTER_COMPARISON_PHASE,
                        help="compare the fetched first batch against each realm's original slot snapshot; reject a delayed old revision")
    phases.add_argument("--find-better-pages", dest="phase", action="store_const", const=FIND_BETTER_PAGES_PHASE,
                        help="verify weighted candidate page Fetch, deduplication, scope, and PoB2 recomputation in both realms")
    phases.add_argument("--find-better-details", dest="phase", action="store_const", const=FIND_BETTER_DETAILS_PHASE,
                        help="open read-only equipment details from the fetched weighted page; clear the selection on page changes")
    phases.add_argument("--find-better-threshold", dest="phase", action="store_const", const=FIND_BETTER_THRESHOLD_PHASE,
                        help="verify bounded weighted threshold retries and per-batch Search IDs in both realms")
    phases.add_argument("--find-better-visit", dest="phase", action="store_const", const=FIND_BETTER_VISIT_PHASE,
                        help="verify explicit hideout travel from weighted candidates, including a carried-over Search batch")
    phases.add_argument("--find-better-open", dest="phase", action="store_const", const=FIND_BETTER_OPEN_PHASE,
                        help="open a selected weighted candidate's own realm, league and Search ID; reject an old selection after reload")
    phases.add_argument("--find-better-favorite", dest="phase", action="store_const", const=FIND_BETTER_FAVORITE_PHASES[0],
                        help="save only the selected weighted candidate in each realm and reopen both favorites cold")
    args = parser.parse_args()
    exe = args.exe.resolve(strict=True)
    root = Path(tempfile.mkdtemp(prefix="superpoe-nsh-market-"))
    if args.phase == LIVE_SOUND_PHASES[0]:
        audio = runpy.run_path(str(ROOT / "smoke-live-filter-audio.py"))
        recorder = audio["build_capture"](root)
        audio_metrics = {}
    with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
        server.root = root
        server.lock = Lock()
        http = Thread(target=server.serve_forever, daemon=True)
        http.start()
        try:
            for phase, summary in (
                ("seed", "profiles isolated cookies and site storage; native save matched the selected search ID in each realm"),
                ("multi-search-save", "each realm retains its older search after saving a second one"),
                ("multi-search-restart", "both searches per realm replayed explicitly after cold start"),
                ("search-folders", "local folders and memberships saved independently in both realms"),
                ("search-folders-restart", "both folder groups and unfiled searches verified after cold start"),
                ("search-folder-rename", "renamed the Global folder; member searches and China files were unchanged"),
                ("search-folder-rename-restart", "the renamed folder and its membership survived cold start without any writes"),
                ("search-folder-delete", "deleted the Global folder and returned its searches to unfiled without touching China"),
                ("search-folder-delete-restart", "unfiled and retained memberships survived cold start in original search order"),
                ("search-folder-nest", "created a child and grandchild in Global and moved a search into the grandchild"),
                ("search-folder-nest-restart", "parent links and membership survived cold start without writes in either realm"),
                ("search-folder-move", "blocked self and descendant moves and moved the Global subtree without changing memberships"),
                ("search-folder-move-restart", "the moved subtree survived cold start without writes in either realm"),
                ("search-folder-order", "independently reordered the Global root folders and a sibling group; parents and members were unchanged"),
                ("search-folder-order-restart", "both orders survived cold start without writes in either realm"),
                (SEARCH_CARD_ORDER_PHASES[0], "only ranks for one Global directory changed; same IDs in different leagues stayed distinct"),
                (SEARCH_CARD_ORDER_PHASES[1], "card order survived cold start without writes or marketplace requests"),
                (SEARCH_FOLDER_BACKUP_PHASE, "both trees, sibling orders, and search memberships survived native export, restore and cold re-export"),
                (SEARCH_MANAGE_PHASES[0], "edited name and note, then replaced conditions from the current result while retaining ID, folder and order"),
                (SEARCH_MANAGE_PHASES[1], "reopened edited search cold, then deleted it without changing the independent Live targets"),
                (SEARCH_MANAGE_PHASES[2], "deletion survived another cold start without marketplace requests or writes"),
                (SEARCH_CODE_PHASES[0], "both saved conditions replayed in their original realm and league; failed and code-only attempts did not write"),
                (SEARCH_CODE_PHASES[1], "both new codes and their folder memberships survived cold start without requests or writes"),
                ("multi-live", "two independent targets per realm; stopping one China target left the other three fetching"),
                ("multi-live-restart", "all four cold targets paused, including both legacy single targets"),
                (LIVE_PRIORITY_PHASES[0], "edited Global target priorities independently; all China records stayed unchanged"),
                (LIVE_PRIORITY_PHASES[1], "priority settings survived cold start with all four targets paused and no requests or writes"),
                (LIVE_OVERLAY_PRIORITY_PHASE, "low arrived first but the six visible cards sorted high, normal, low with two retained shared-listing matches"),
                (LIVE_BATCH_PHASES[0], "the two Global targets kept separate batch records; the active target recorded a second batch after stopping its sibling"),
                (LIVE_BATCH_PHASES[1], "both stopped targets' batches survived cold start without any Search, Fetch, WebSocket or disk writes"),
                (LIVE_COMPLETE_PHASES[0], "completed only the selected running target; its sibling continued and the same saved search created a fresh paused target"),
                (LIVE_COMPLETE_PHASES[1], "completed status, original history and the separate paused successor survived cold start without API requests or writes"),
                (LIVE_DELETE_PHASES[0], "cancelling left the target active; confirmed deletion closed only its socket and preserved search and history"),
                (LIVE_DELETE_PHASES[1], "the deleted target stayed absent; its old opportunity and the new paused target remained separate without requests or writes"),
                (LIVE_SYNC_PHASES[0], "confirmed sync only after reviewing the saved change; a rejected replacement kept the old connection conditions"),
                (LIVE_SYNC_PHASES[1], "cold read kept the synced conditions and both original batch seasons without requests or writes"),
                (LIVE_HISTORY_PHASES[0], "verified opportunities point to the original target and batch; one shared listing keeps both target matches"),
                (LIVE_HISTORY_PHASES[1], "both matches and verified summaries are readable after cold start with no connection or record rewrite"),
                (LIVE_SOUND_PHASES[0], "one native chime for two Fetches in the same batch, silence on a failed Fetch, and explicit preview works"),
                (LIVE_SOUND_PHASES[1], "cold opportunity history was silent without a reconnect"),
                (LIVE_VISIT_PHASES[0], "both realms rechecked the chosen listing and sent one request only for an exact verified result"),
                (LIVE_VISIT_PHASES[1], "sent statuses stayed visible after cold restart without retrying either request"),
                ("restart", "reviewed Mana was searched and priced in both realms; China omitted unknown text and rejected a missing Stat ID before Search"),
                ("price-affix-bounds", "both native reviews sent the selected affixes and their edited bounds exactly as Electron"),
                (PRICE_MULTILINE_PHASE, "each realm matched the Electron Search for a two-line affix and kept ambiguous or unrecognized compounds out"),
                (PRICE_CORRUPTED_BLOOD_PHASE, "both realms matched Electron's default and edited duration Search bodies; ambiguous and unsupported affixes stayed out"),
                (PRICE_GEMINI_SURGE_PHASE, "both realms matched Electron's default and edited cold surge Search bodies; unrelated items and affix sources stayed out"),
                (PRICE_ATTACK_PHYSICAL_PHASE, "both realms matched Electron's full default and edited Search bodies and fetched with the same-realm Search ID"),
                (PRICE_PHYSICAL_THORNS_PHASE, "both realms matched Electron's full default and edited Thorns Search bodies and fetched with the same-realm Search ID"),
                (PRICE_ATTACK_CHAOS_PHASE, "both realms matched Electron's full default and edited added chaos Search bodies and fetched with the same-realm Search ID"),
                (PRICE_ATTACK_FIRE_PHASE, "both realms matched Electron's full default and edited fire Search bodies and same-realm Fetch; same-text implicits stayed out"),
                (PRICE_ATTACK_COLD_PHASE, "both realms matched Electron's full default and edited added cold Search bodies and fetched with the same-realm Search ID"),
                (PRICE_ATTACK_LIGHTNING_PHASE, "both realms matched Electron's full default and edited added lightning Search bodies and fetched with the same-realm Search ID"),
                (PRICE_LOCAL_LIGHTNING_PHASE, "both realms matched Electron's full default and edited local weapon lightning Search bodies and fetched with the same-realm Search ID"),
                (PRICE_LOCAL_COLD_PHASE, "both realms matched Electron's full default and edited local weapon cold Search bodies and fetched with the same-realm Search ID"),
                (PRICE_LOCAL_FIRE_PHASE, "both realms matched Electron's full default and edited local weapon fire Search bodies and fetched with the same-realm Search ID"),
                (PRICE_LOCAL_PHYSICAL_PHASE, "both realms matched Electron's full default and edited local weapon physical Search bodies and fetched with the same-realm Search ID"),
                (PRICE_LOCAL_ATTACK_SPEED_PHASE, "both realms matched Electron's full default and edited local attack speed Search bodies and fetched with the same-realm Search ID"),
                (PRICE_LOCAL_ACCURACY_PHASE, "both realms matched Electron's full default and edited local accuracy Search bodies and fetched with the same-realm Search ID"),
                (PRICE_LOCAL_EVASION_PHASE, "both realms matched Electron's full default and edited local evasion Search bodies and fetched with the same-realm Search ID"),
                (PRICE_LOCAL_FLAT_EVASION_PHASE, "both realms matched Electron's full default and edited local flat evasion Search bodies and fetched with the same-realm Search ID"),
                (PRICE_LOCAL_ARMOUR_PHASE, "both realms matched Electron's full default and edited local armour Search bodies and fetched with the same-realm Search ID"),
                (PRICE_LOCAL_FLAT_ARMOUR_PHASE, "both realms matched Electron's full default and edited local flat armour Search bodies and fetched with the same-realm Search ID"),
                (PRICE_LOCAL_ENERGY_SHIELD_PHASE, "both realms matched Electron's full default and edited local energy shield Search bodies and fetched with the same-realm Search ID"),
                (PRICE_LOCAL_FLAT_ENERGY_SHIELD_PHASE, "both realms matched Electron's full default and edited local flat energy shield Search bodies and fetched with the same-realm Search ID"),
                (PRICE_LOCAL_BLOCK_PHASE, "both realms matched Electron's full default and edited local block chance Search bodies and fetched with the same-realm Search ID"),
                (PRICE_ADDED_BLOCK_PHASE, "both realms matched Electron's full default and edited added block chance Search bodies and fetched with the same-realm Search ID"),
                (PRICE_MAXIMUM_BLOCK_PHASE, "both realms matched Electron's full default and edited maximum block chance Search bodies and fetched with the same-realm Search ID"),
                (PRICE_NEGATIVE_MAXIMUM_BLOCK_PHASE, "both realms matched Electron's full default and edited negative maximum block chance Search bodies and fetched with the same-realm Search ID"),
                (PRICE_LOCAL_POISON_PHASE, "both realms matched Electron's full numeric-template Search bodies for local Poison chance and fetched with the same-realm Search ID"),
                (PRICE_GLOBAL_POISON_PHASE, "both realms matched Electron's full default and edited global Poison chance Search bodies and fetched with the same-realm Search ID"),
                (PRICE_FLASK_DURATION_PHASE, "both realms matched the archived full flask duration Search bodies and fetched with the same-realm Search ID"),
                (PRICE_CHARM_DURATION_PHASE, "both realms matched the archived full charm duration Search bodies and fetched with the same-realm Search ID"),
                (PRICE_BELT_CHARM_SLOTS_PHASE, "both realms matched the archived full belt charm slot Search bodies and fetched with the same-realm Search ID"),
                (PRICE_HELMET_CHARM_SLOTS_PHASE, "both realms matched the archived full global charm slot Search bodies and fetched with the same-realm Search ID"),
                (PRICE_EXPERIENCE_GAIN_PHASE, "both realms matched the full default and edited equipment experience Search bodies and fetched with the same-realm Search ID"),
                (PRICE_SHIELD_MANA_LOSS_PHASE, "both realms matched the archived signed default and edited Search bodies and fetched with the same-realm Search ID"),
                (PRICE_JEWEL_MANA_RECOVERY_PHASE, "both jewel searches matched the archived full Electron bodies; same-realm Fetch kept only the verified base"),
                (PRICE_DELIRIUM_SOURCE_PHASE, "neither realm offered an unbound Delirium affix or sent a quote request"),
                (PRICE_DELIRIUM_TABLET_PHASE, "both tablet searches matched full Electron bodies; wrong sources and missing catalog rows sent no Search"),
                (PRICE_OPTION_PHASE, "both realms matched Electron's full fixed-option Search; ambiguous, unknown and unverified options sent no Search"),
                (PRICE_LEGACY_PHASE, "both realms matched Electron's Mageblood Amethyst Search; conflicting Stats labels and unverified options sent no Search"),
                ("price-item-states", "direct and reviewed Search and clearing sent the same item states as Electron in both realms"),
                ("price-trade-filters", "direct and reviewed Search, currency-only and clearing matched Electron trade filters in both realms"),
                (PRICE_DETAILS_PHASE, "selected details reused the same-realm, same-league Fetch; mismatched rows were rejected"),
                (PRICE_FAVORITE_PHASE, "only the selected, reverified listing was saved per realm, with same-ID sources isolated"),
                (PRICE_OPEN_PHASE, "both panes opened only the fresh price Search using the original realm, encoded league and Search ID"),
                (PRICE_VISIT_PHASE, "each realm reverified the selected price listing and submitted only one fresh hideout token"),
                (PRICE_UNIQUE_PHASE, "unique name and base matched the Electron queries; quotes and selected actions rejected same-base substitutes"),
                (PRICE_FOIL_PHASE, "both realms matched Electron unique/uniquefoil queries and rejected opposite versions in quotes and rechecks"),
                (PRICE_FOIL_POB_PHASE, "both verified foil variants round-tripped as PoB RELIC and reopened cold beside unchanged ordinary favorites"),
                (WORKBENCH_SOURCE_PHASE, "the selected build and both original marketplace routes opened; manual equipment had no source action"),
                (WORKBENCH_SIMILAR_PHASE, "three workbench sources preserved the selected base, rarity and modifiers in both isolated realms"),
                (FIND_BETTER_PHASE, "each realm used the weighted query from the active build revision, with same-league candidates and no writes"),
                (FIND_BETTER_COMPARISON_PHASE, "both first batches matched independent PoB2 metrics; delayed results and unsupported items did not affect the build"),
                (FIND_BETTER_PAGES_PHASE, "both realms paged within the original search, skipped duplicate and stale rows, and matched PoB2 metrics"),
                (FIND_BETTER_DETAILS_PHASE, "the chosen weighted listing's details matched each fetched page, vanished on page changes, and made no extra requests"),
                (FIND_BETTER_THRESHOLD_PHASE, "sparse and capped results adjusted the PoB2 threshold and paged by each batch's Search ID"),
                (FIND_BETTER_VISIT_PHASE, "rechecked each selected candidate by its original Search ID; rejected foreign realm, used one fresh token and blocked duplicate travel"),
                (FIND_BETTER_OPEN_PHASE, "only fresh candidates opened their original result pages; stale candidates were rejected after reload"),
                (FIND_BETTER_FAVORITE_PHASES[0], "rechecked and saved only the selected weighted candidate in each realm"),
                (FIND_BETTER_FAVORITE_PHASES[1], "both saved candidates reopened in the equipment workbench without marketplace requests or writes"),
                ("live", "both realms fetched listings in the background; transient failure backed off, and stop cancelled further attempts"),
                (LIVE_FETCH_PHASE, "an interrupted Fetch triggered backoff and reconnected; auth failures, rate limits, invalid JSON and redirects still stopped Live"),
                (LIVE_RATE_STATUS_PHASE, "the native recorder distinguished Search HTTP 429, Fetch HTTP 429 and WebSocket 1013; manual restart verified a listing"),
                ("clear", "confirmed China-only clearing through the native toolbar; Global cookie and storage unchanged"),
                ("after-clear", "normalized Global favorite loaded its saved league and PoB text and returned verified prices; unresolved China favorites stayed unselectable"),
                ("favorites-search", "native search and clear matched only the active realm and made no marketplace API requests or favorite writes"),
                ("equipment-export", "backup kept favorites and Live targets without exporting session material"),
                ("equipment-restore", "favorites and paused Live targets recovered after restart, preserved conflicts and rejected invalid backups"),
                (ELECTRON_SEARCH_RESTORE_PHASE, "restored both realm collections and folder trees; cold replay used only explicitly selected searches"),
                (ELECTRON_LIVE_RESTORE_PHASE, "restored multiple Electron Live targets per realm, retained local conflicts and reopened every target paused"),
                ("nsh-search-backup", "cold replay used both backed-up snapshots; a same-key local snapshot won and old backups left conditions unchanged"),
                ("favorites-folders", "each realm retained its own root and child folders after cold start; favorites were untouched"),
                ("favorites-move", "Global membership persisted in a nested folder and after return to root; China and listing records were untouched"),
                ("favorites-folder-backup", "v8 restored both realm trees and memberships into an empty profile; cross-realm references were rejected"),
                ("favorites-folder-rename", "Global folder name survived cold start; hierarchy, memberships and China data were unchanged"),
                ("favorites-folder-delete", "China direct content moved up one level per deletion; cold memberships and Global data were unchanged"),
                ("favorites-folder-move", "China subtree and both favorite memberships survived the move and cold start; Global was unchanged"),
                ("favorites-folder-order", "China root and nested orders survived cold start; hierarchy, favorites and Global were unchanged"),
                ("favorites-tags", "China tags and clearing survived cold start in the original folder; same-ID Global favorite was unchanged"),
                ("favorites-note", "two same-ID notes retained their own text and folder after cold start; clearing China left Global unchanged"),
                ("favorites-archive", "archived and unarchived states survived cold start without changing the directory or same-ID Global favorite"),
                ("favorites-archive-backup", "v9 cold recovery preserved the archived realm and folder while the same-ID Global favorite stayed unarchived"),
                ("favorites-tags-backup", "v10 cold recovery kept tags in their original folder and re-imports preserved the local tag"),
                ("favorites-note-backup", "v11 cold recovery kept each realm's note in its original folder and both re-imports preserved local notes"),
                ("favorites-delete", "legacy and restored favorites stayed deleted after cold start; folders, other-realm listings and unrelated data matched"),
            ):
                selected = {"multi-search": ("seed", *MULTI_SEARCH_PHASES),
                            "search-folders": SEARCH_FOLDER_PHASES,
                            "search-folder-rename": SEARCH_FOLDER_RENAME_PHASES,
                            "search-folder-delete": SEARCH_FOLDER_DELETE_PHASES,
                            "search-folder-nest": SEARCH_FOLDER_NEST_PHASES,
                            "search-folder-move": SEARCH_FOLDER_MOVE_PHASES,
                            "search-folder-order": SEARCH_FOLDER_ORDER_PHASES,
                            SEARCH_CARD_ORDER_PHASES[0]: SEARCH_CARD_ORDER_PHASES,
                            SEARCH_FOLDER_BACKUP_PHASE: (SEARCH_FOLDER_BACKUP_PHASE,),
                            SEARCH_MANAGE_PHASES[0]: SEARCH_MANAGE_PHASES,
                            SEARCH_CODE_PHASES[0]: SEARCH_CODE_PHASES,
                             "multi-live": ("seed", "multi-search-save", *MULTI_LIVE_PHASES),
                             ELECTRON_LIVE_RESTORE_PHASE: (ELECTRON_LIVE_RESTORE_PHASE,),
                             ELECTRON_SEARCH_RESTORE_PHASE: (ELECTRON_SEARCH_RESTORE_PHASE,),
                             "nsh-search-backup": ("nsh-search-backup",),
                            LIVE_PRIORITY_PHASES[0]: LIVE_PRIORITY_PHASES,
                            LIVE_OVERLAY_PRIORITY_PHASE: (LIVE_OVERLAY_PRIORITY_PHASE,),
                            LIVE_BATCH_PHASES[0]: LIVE_BATCH_PHASES,
                            LIVE_COMPLETE_PHASES[0]: LIVE_COMPLETE_PHASES,
                            LIVE_DELETE_PHASES[0]: LIVE_DELETE_PHASES,
                            LIVE_SYNC_PHASES[0]: LIVE_SYNC_PHASES,
                            LIVE_HISTORY_PHASES[0]: LIVE_HISTORY_PHASES,
                            LIVE_SOUND_PHASES[0]: LIVE_SOUND_PHASES,
                            LIVE_VISIT_PHASES[0]: LIVE_VISIT_PHASES,
                            WORKBENCH_SOURCE_PHASE: (WORKBENCH_SOURCE_PHASE,),
                            WORKBENCH_SIMILAR_PHASE: (WORKBENCH_SIMILAR_PHASE,),
                            PRICE_VISIT_PHASE: (PRICE_VISIT_PHASE,),
                            PRICE_UNIQUE_PHASE: (PRICE_UNIQUE_PHASE,),
                            PRICE_FOIL_PHASE: (PRICE_FOIL_PHASE,),
                            PRICE_FOIL_POB_PHASE: (PRICE_FOIL_POB_PHASE,),
                            **{p: (p,) for p in PRICE_REVIEW_STEPS},
                            FIND_BETTER_FAVORITE_PHASES[0]: ("seed", *FIND_BETTER_FAVORITE_PHASES),
                            "price-affix-bounds": ("seed", "restart", "price-affix-bounds")}.get(args.phase, ("seed", args.phase))
                if (args.phase and phase not in selected) or (not args.phase and phase in (
                     *MULTI_SEARCH_PHASES, *SEARCH_FOLDER_PHASES, *SEARCH_FOLDER_EDIT_PHASES, SEARCH_FOLDER_BACKUP_PHASE, *SEARCH_CODE_PHASES, *SEARCH_MANAGE_PHASES, *MULTI_LIVE_PHASES,
                     *LIVE_PRIORITY_PHASES,
                     ELECTRON_LIVE_RESTORE_PHASE,
                    LIVE_OVERLAY_PRIORITY_PHASE,
                    *LIVE_BATCH_FIXTURE_PHASES,
                    *LIVE_SYNC_PHASES,
                    *LIVE_VISIT_PHASES,
                    WORKBENCH_SOURCE_PHASE, WORKBENCH_SIMILAR_PHASE, PRICE_VISIT_PHASE, *PRICE_NAMED_PHASES,
                    FIND_BETTER_VISIT_PHASE, FIND_BETTER_OPEN_PHASE,
                    FIND_BETTER_DETAILS_PHASE, *FIND_BETTER_FAVORITE_PHASES,
                )):
                    continue
                server.phase = phase
                server.errors = []
                server.seen = {}
                server.favorite_fetches = {}
                server.result_pages = {}
                server.price_lookups = {}
                server.price_affix_reference = {}
                server.price_affix_queries = {}
                server.price_affix_fetches = Counter()
                server.price_detail_requests = Counter()
                server.listing_open_routes = {}
                server.workbench_source_opens = Counter()
                server.workbench_similar_requests = Counter()
                server.workbench_similar_searches = {}
                server.find_better_requests = Counter()
                server.find_better_queries = {}
                server.find_better_page_fetches = []
                server.find_better_thresholds = []
                if phase == FIND_BETTER_DETAILS_PHASE:
                    server.find_better_details = json.loads((ROOT / "fixtures/find-better-details-replay.json").read_bytes())
                if phase == "price-affix-bounds" or phase in PRICE_FILTER_PHASES:
                    reference = root / ("electron-price-affix-reference.json" if phase == "price-affix-bounds" else f"electron-{phase}.json")
                    subprocess.run(["node", "--import", "tsx", str(ROOT / "smoke-price-affixes.ts"), str(reference),
                                    phase.removeprefix("price-")],
                                   cwd=ROOT.parent.parent, check=True, timeout=20)
                    server.price_affix_reference = json.loads(reference.read_bytes())
                server.search_replays = Counter()
                server.localized_affix_query = None
                server.live_requests = Counter()
                server.live_rate_status = []
                server.search_code_requests = Counter()
                snapshots = root / 'SuperPoE2 NSH Preview' / f'market-search-smoke-{server.server_port}'
                equipment = snapshots.parent / f"equipment-library-smoke-{server.server_port}"
                profile = snapshots.parent / "build-library.v1.json"
                if phase in PRICE_NAMED_PHASES:
                    reference = root / f"electron-{phase}.json"
                    mode = {PRICE_FOIL_PHASE: ["foil"], PRICE_FOIL_POB_PHASE: ["foil-favorite-pob"],
                            PRICE_CORRUPTED_BLOOD_PHASE: ["corrupted-blood"], PRICE_GEMINI_SURGE_PHASE: ["gemini-surge"],
                            PRICE_ATTACK_PHYSICAL_PHASE: ["attack-physical"],
                            PRICE_PHYSICAL_THORNS_PHASE: ["physical-thorns"],
                            PRICE_ATTACK_CHAOS_PHASE: ["attack-chaos"],
                            PRICE_ATTACK_FIRE_PHASE: ["attack-fire"],
                            PRICE_ATTACK_COLD_PHASE: ["attack-cold"],
                            PRICE_ATTACK_LIGHTNING_PHASE: ["attack-lightning"],
                            PRICE_LOCAL_LIGHTNING_PHASE: ["local-lightning"],
                            PRICE_LOCAL_COLD_PHASE: ["local-cold"],
                            PRICE_LOCAL_FIRE_PHASE: ["local-fire"],
                            PRICE_LOCAL_PHYSICAL_PHASE: ["local-physical"],
                            PRICE_LOCAL_ATTACK_SPEED_PHASE: ["local-attack-speed"],
                            PRICE_LOCAL_ACCURACY_PHASE: ["local-accuracy"],
                            PRICE_LOCAL_EVASION_PHASE: ["local-evasion"],
                            PRICE_LOCAL_FLAT_EVASION_PHASE: ["local-flat-evasion"],
                            PRICE_LOCAL_ARMOUR_PHASE: ["local-armour"],
                            PRICE_LOCAL_FLAT_ARMOUR_PHASE: ["local-flat-armour"],
                            PRICE_LOCAL_ENERGY_SHIELD_PHASE: ["local-energy-shield"],
                            PRICE_LOCAL_FLAT_ENERGY_SHIELD_PHASE: ["local-flat-energy-shield"],
                            PRICE_LOCAL_BLOCK_PHASE: ["local-block"],
                            PRICE_ADDED_BLOCK_PHASE: ["added-block"],
                            PRICE_MAXIMUM_BLOCK_PHASE: ["maximum-block"],
                            PRICE_NEGATIVE_MAXIMUM_BLOCK_PHASE: ["negative-maximum-block"],
                            PRICE_LOCAL_POISON_PHASE: ["local-poison"],
                            PRICE_GLOBAL_POISON_PHASE: ["global-poison"],
                            PRICE_FLASK_DURATION_PHASE: ["flask-duration"],
                            PRICE_CHARM_DURATION_PHASE: ["charm-duration"],
                            PRICE_BELT_CHARM_SLOTS_PHASE: ["belt-charm-slots"],
                            PRICE_HELMET_CHARM_SLOTS_PHASE: ["helmet-charm-slots"],
                            PRICE_EXPERIENCE_GAIN_PHASE: ["experience-gain"],
                            PRICE_SHIELD_MANA_LOSS_PHASE: ["shield-mana-loss"],
                            PRICE_JEWEL_MANA_RECOVERY_PHASE: ["jewel-mana-recovery"],
                            PRICE_DELIRIUM_SOURCE_PHASE: ["delirium-source-gate"],
                            PRICE_DELIRIUM_TABLET_PHASE: ["delirium-tablet"],
                            PRICE_LEGACY_PHASE: ["legacy-amethyst"]}.get(phase, [])
                    script = ("smoke-price-fixed-option.ts" if phase in PRICE_OPTION_PHASES else
                              "smoke-price-multiline.ts" if phase in PRICE_REVIEW_STEPS else "smoke-price-unique.ts")
                    subprocess.run(["node", "--import", "tsx", str(ROOT / script), str(reference), *mode],
                                   cwd=ROOT.parent.parent, check=True, timeout=20)
                    if phase in PRICE_REVIEW_STEPS:
                        server.price_affix_reference = json.loads(reference.read_bytes())
                        if phase == PRICE_LEGACY_PHASE:
                            server.legacy_option_stats = {}
                        if phase == PRICE_DELIRIUM_TABLET_PHASE:
                            server.delirium_tablet_fetches = {}
                    else:
                        server.unique_price_reference = json.loads(reference.read_bytes())
                        server.unique_price_queries = {}
                        server.unique_price_requests = Counter()
                    profile.parent.mkdir(parents=True)
                    profile.write_text(json.dumps({"schemaVersion": 1, "builds": [], "settings": {
                        "language": "en", "defaultRealm": "global", "confirmUnsavedExit": True,
                    }}, separators=(",", ":")), encoding="utf-8")
                    if phase == PRICE_FOIL_POB_PHASE:
                        seed_foil_favorites(equipment, server.unique_price_reference)
                    price_profile_before = favorite_file_state(equipment, profile)
                if phase == LIVE_SYNC_PHASES[0]:
                    snapshots.mkdir(parents=True)
                    sync_sources = [snapshots / f"{realm}.json" for realm in REALMS]
                    sync_paused_body = {"query": {"name": "New paused target"}}
                    active = {"realm": "global", "league": LIBRARY_LEAGUE, "body": search_body("global"), "priority": "high"}
                    paused = {"realm": "global", "league": "Prior League", "body": {"query": {"name": "Paused target"}}, "priority": "low"}
                    china = {"realm": "cn", "league": LIBRARY_LEAGUE, "body": search_body("cn")}
                    sync_ids = [sha256(json.dumps({key: target[key] for key in ("realm", "league", "body")}, ensure_ascii=False,
                                                  separators=(",", ":")).encode()).hexdigest() for target in (active, paused, china)]
                    paused["source"] = {"state": "saved", "league": "Later League", "id": "sync-paused"}
                    china["source"] = {"state": "saved", "league": LIBRARY_LEAGUE, "id": "sync-origin"}
                    sync_seed = {"schemaVersion": 1, "builds": [], "settings": {
                        "language": "en", "defaultRealm": "global", "confirmUnsavedExit": True,
                    }, "liveTargets": [active, paused, china]}
                    profile.write_text(json.dumps(sync_seed, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
                    cn_search = {"schemaVersion": 1, "realm": "cn", "league": LIBRARY_LEAGUE, "id": "sync-origin", "body": None}
                    gl_searches = {"schemaVersion": 2, "searches": [
                        {**cn_search, "realm": "global", "body": search_body("global")},
                        {**cn_search, "realm": "global", "league": "Later League", "id": "sync-paused", "body": sync_paused_body},
                    ]}
                    for path, data in zip(sync_sources, (cn_search, gl_searches)):
                        path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
                    sync_source_stamps = favorite_file_state(snapshots, *sync_sources)
                if phase == LIVE_OVERLAY_PRIORITY_PHASE:
                    snapshots.mkdir(parents=True)
                    targets = [{"realm": "global", "league": LIBRARY_LEAGUE, "body": overlay_priority_body(priority), "priority": priority}
                               for priority in ("low", "normal", "high")]
                    targets[1].pop("priority")  # Native profiles omit the default Normal priority.
                    profile.write_text(json.dumps({"schemaVersion": 1, "builds": [], "settings": {
                        "language": "en", "defaultRealm": "global", "confirmUnsavedExit": True,
                    }, "liveTargets": targets}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
                    sound = profile.parent / "market-live-sound.v1.json"
                    sound.write_text('{"schemaVersion":1,"volume":0}', encoding="utf-8")
                    overlay_before = favorite_file_state(snapshots, profile, sound)
                    overlay_ids = {sha256(json.dumps({key: value for key, value in entry.items() if key != "priority"}, ensure_ascii=False,
                                                    separators=(",", ":")).encode()).hexdigest(): entry.get("priority", "normal") for entry in targets}
                if phase == LIVE_VISIT_PHASES[0]:
                    snapshots.mkdir(parents=True)
                    visit_seed = {"schemaVersion": 1, "builds": [], "settings": {
                        "language": "en", "defaultRealm": "global", "confirmUnsavedExit": True,
                    }, "liveTargets": [{"realm": realm, "league": VISIT_LEAGUES[realm], "body": search_body(realm)} for realm in REALMS]}
                    profile.write_text(json.dumps(visit_seed, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
                    original_visit_profile = favorite_file_state(snapshots, profile)
                    visit_paths = {}
                    now_ms = time_ns() // 1_000_000
                    for target in visit_seed["liveTargets"]:
                        realm = target["realm"]
                        target_id = sha256(json.dumps(target, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()
                        listings = VISIT_LISTINGS[realm]
                        batch = {"id": ("1" if realm == "cn" else "2") * 32 + "-1", "sequence": 1,
                                 "detectedAt": now_ms, "listingIds": listings, "queryId": f"original-{realm}",
                                 "opportunities": [{"verifiedAt": now_ms + index, "listing": {
                                     "id": listing, "name": f"Recorded {listing}", "amount": 5, "currency": "exalted"}}
                                     for index, listing in enumerate(listings)]}
                        path = snapshots / "live-batches" / realm / f"{target_id}.json"
                        path.parent.mkdir(parents=True)
                        path.write_text(json.dumps({"schemaVersion": 1, "realm": realm, "targetId": target_id, "batches": [batch]}), encoding="utf-8")
                        visit_paths[realm] = path
                if phase in LIVE_BATCH_ACTIVE_PHASES:
                    snapshots.mkdir(parents=True)
                    live_batch_seed = {"schemaVersion": 1, "builds": [], "settings": {
                        "language": "en", "defaultRealm": "global", "confirmUnsavedExit": True,
                    }, "liveTargets": [{"realm": "global", "league": LIBRARY_LEAGUE, "body": body("global")}
                                        for body in (search_body, second_search_body)]}
                    batch_targets = {sha256(json.dumps(target, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest(): key
                                     for target, key in zip(live_batch_seed["liveTargets"], LIVE_BATCH_IDS)}
                    if phase in (LIVE_COMPLETE_PHASES[0], LIVE_DELETE_PHASES[0]):
                        live_batch_seed["liveTargets"][0]["priority"] = "high"
                        live_batch_seed["liveTargets"].append({"realm": "cn", "league": LIBRARY_LEAGUE, "body": search_body("cn"), "priority": "low"})
                        live_source_paths = [snapshots / f"{realm}.json" for realm in REALMS]
                        for realm, path in zip(REALMS, live_source_paths):
                            saved = {"schemaVersion": 1, "realm": realm, "league": LIBRARY_LEAGUE, "id": "same-saved-code", "body": search_body(realm)}
                            path.write_text(json.dumps(saved, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
                        if phase == LIVE_DELETE_PHASES[0]:
                            legacy_target = snapshots / "live-targets/global.json"
                            legacy_target.parent.mkdir()
                            legacy_target.write_bytes((snapshots / "global.json").read_bytes())
                            live_source_paths.append(legacy_target)
                        live_source_stamps = favorite_file_state(snapshots, *live_source_paths)
                    profile.write_text(json.dumps(live_batch_seed, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
                    live_batch_profile = favorite_file_state(snapshots, profile)
                if phase == LIVE_PRIORITY_PHASES[0]:
                    snapshots.mkdir(parents=True)
                    live_priority_seed = {"schemaVersion": 1, "builds": [], "settings": {
                        "language": "en", "defaultRealm": "global", "confirmUnsavedExit": True,
                    }, "liveTargets": [
                        {"realm": realm, "league": LIBRARY_LEAGUE, "body": body(realm)}
                        for body in (search_body, second_search_body) for realm in ("global", "cn")
                    ]}
                    live_priority_seed["liveTargets"][1]["priority"] = "low"
                    profile.write_text(json.dumps(live_priority_seed, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
                    live_priority_expected = deepcopy(live_priority_seed)
                    live_priority_expected["liveTargets"][0]["priority"] = "high"
                    live_priority_expected["liveTargets"][2]["priority"] = "low"
                if phase == SEARCH_CODE_PHASES[0]:
                    snapshots.mkdir(parents=True)
                    profile.write_text('{"schemaVersion":1,"builds":[],"settings":{"language":"en","defaultRealm":"global","confirmUnsavedExit":true}}',
                                       encoding="utf-8")
                    search_code_expected = {}
                    for realm, digit in (("cn", "1"), ("global", "2")):
                        league = SEARCH_CODE_LEAGUES[realm]
                        first = {"schemaVersion": 1, "realm": realm, "league": league,
                                 "id": "untouched", "body": second_search_body(realm)}
                        old = {**first, "id": "old-code", "body": search_body(realm)}
                        parent_id, nested_id = digit * 32, digit * 31 + "a"
                        data = {"schemaVersion": 3, "realm": realm, "searches": [first, old], "grouping": {
                            "folders": [{"id": parent_id, "name": "Saved plans"}, {"id": nested_id, "name": "Nested", "parentId": parent_id}],
                            "memberships": [{"league": league, "searchId": "old-code", "folderId": nested_id}],
                        }}
                        (snapshots / f"{realm}.json").write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
                        old["searchCode"] = f"fresh-{realm}"
                        search_code_expected[realm] = data
                    search_code_expected["global"]["searches"].insert(0, {"schemaVersion": 1, "realm": "global", "league": CODE_ONLY_LEAGUE,
                                                                            "id": "code-only", "body": None})
                if phase == SEARCH_MANAGE_PHASES[0]:
                    snapshots.mkdir(parents=True)
                    managed_seed = {"schemaVersion": 1, "builds": [], "settings": {
                        "language": "en", "defaultRealm": "global", "confirmUnsavedExit": True,
                    }, "liveTargets": [{"realm": realm, "league": "Old League", "body": search_body(realm)} for realm in REALMS]}
                    profile.write_text(json.dumps(managed_seed, separators=(",", ":")), encoding="utf-8")
                    china = {"schemaVersion": 1, "realm": "cn", "league": "Old League", "id": "old-code", "body": search_body("cn")}
                    old = {**china, "realm": "global", "body": search_body("global")}
                    peer = {**old, "id": "peer-code", "body": {"query": {"name": "Managed peer"}}}
                    folder = "a" * 32
                    members = [{"league": item["league"], "searchId": item["id"], "folderId": folder} for item in (old, peer)]
                    order = [{"league": item["league"], "searchId": item["id"], "sortOrder": index} for index, item in enumerate((old, peer))]
                    global_searches = {"schemaVersion": 3, "realm": "global", "searches": [old, peer], "grouping": {
                        "folders": [{"id": folder, "name": "Managed plans"}], "memberships": members, "cardOrders": order,
                    }}
                    managed_paths = {realm: snapshots / f"{realm}.json" for realm in REALMS}
                    for realm, data in (("cn", china), ("global", global_searches)):
                        managed_paths[realm].write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
                    managed_source_stamps = favorite_file_state(snapshots, *managed_paths.values())
                    managed_expected = deepcopy(managed_seed)
                    managed_expected["liveTargets"][1]["source"] = {"state": "saved", "league": MANAGED_SEARCH_LEAGUE, "id": "old-code"}
                    managed_expected["marketSearchFiles"] = {"global": deepcopy(global_searches)}
                    updated = managed_expected["marketSearchFiles"]["global"]
                    updated["searches"][0].update(league=MANAGED_SEARCH_LEAGUE, searchCode="new-code", body=second_search_body("global"),
                                                   name="My saved search", note="First line\n  Keep indent")
                    updated["grouping"]["memberships"][0]["league"] = MANAGED_SEARCH_LEAGUE
                    updated["grouping"]["cardOrders"][0]["league"] = MANAGED_SEARCH_LEAGUE
                if (phase in SEARCH_FOLDER_EDIT_PHASES and not phase.endswith("-restart")) or phase == SEARCH_FOLDER_BACKUP_PHASE:
                    snapshots.mkdir(parents=True)
                    profile.write_text('{"schemaVersion":1,"builds":[],"settings":{"language":"en","defaultRealm":"global","confirmUnsavedExit":true}}',
                                       encoding="utf-8")
                    folder_edit_expected = {}
                    for realm, digit in (("cn", "1"), ("global", "2")):
                        first = {"schemaVersion": 1, "realm": realm, "league": LIBRARY_LEAGUE,
                                 "id": "second-shared-id", "body": second_search_body(realm)}
                        folder_id = digit * 32
                        data = {"schemaVersion": 3, "realm": realm, "searches": [
                            first, {**first, "id": f"chosen-{realm}", "body": search_body(realm)},
                        ], "grouping": {"folders": [
                            {"id": folder_id, "name": "Shared plans"},
                            {"id": ("a" if realm == "cn" else "b") * 32, "name": "Existing folder"},
                        ], "memberships": [{"league": LIBRARY_LEAGUE, "searchId": "second-shared-id", "folderId": folder_id}]}}
                        if phase == "search-folder-delete":
                            data["searches"].extend([
                                {**first, "id": "grouped-extra", "body": {"query": {"name": f"Grouped extra {realm}"}}},
                                {**first, "id": "already-unfiled", "body": {"query": {"name": f"Already unfiled {realm}"}}},
                            ])
                            data["grouping"]["memberships"].extend([
                                {"league": LIBRARY_LEAGUE, "searchId": f"chosen-{realm}", "folderId": data["grouping"]["folders"][1]["id"]},
                                {"league": LIBRARY_LEAGUE, "searchId": "grouped-extra", "folderId": folder_id},
                            ])
                        elif phase == "search-folder-move":
                            child_id = ("c" if realm == "cn" else "d") * 32
                            data["grouping"]["folders"].append({"id": child_id, "name": "Wishlist", "parentId": folder_id})
                            data["grouping"]["memberships"].append({"league": LIBRARY_LEAGUE, "searchId": f"chosen-{realm}", "folderId": child_id})
                        elif phase in ("search-folder-order", SEARCH_FOLDER_BACKUP_PHASE):
                            alpha = ("c" if realm == "cn" else "d") * 32
                            beta = ("e" if realm == "cn" else "f") * 32
                            branch = ("3" if realm == "cn" else "4") * 32
                            data["grouping"]["folders"][1:1] = [{"id": alpha, "name": "Alpha", "parentId": folder_id}]
                            data["grouping"]["folders"].extend([
                                {"id": beta, "name": "Beta", "parentId": folder_id},
                                {"id": branch, "name": "Deep branch", "parentId": alpha},
                            ])
                            data["grouping"]["memberships"].append({"league": LIBRARY_LEAGUE, "searchId": f"chosen-{realm}", "folderId": beta})
                            if phase == SEARCH_FOLDER_BACKUP_PHASE and realm == "global":
                                folders = data["grouping"]["folders"]
                                data["grouping"]["folders"] = [folders[index] for index in (2, 3, 0, 1, 4)]
                        elif phase == SEARCH_CARD_ORDER_PHASES[0]:
                            group = data["grouping"]
                            data["searches"].extend([
                                {**first, "league": "Earlier League", "body": {"query": {"name": f"parallel-{realm}"}}},
                                {**first, "id": "third-card", "body": {"query": {"name": f"third-{realm}"}}},
                                {**first, "id": "other-folder", "body": {"query": {"name": f"outside-{realm}"}}},
                            ])
                            group["memberships"].extend([
                                {"league": "Earlier League", "searchId": first["id"], "folderId": folder_id},
                                {"league": LIBRARY_LEAGUE, "searchId": "third-card", "folderId": folder_id},
                                {"league": LIBRARY_LEAGUE, "searchId": "other-folder", "folderId": group["folders"][1]["id"]},
                            ])
                            group["cardOrders"] = [{"league": LIBRARY_LEAGUE, "searchId": "other-folder", "sortOrder": 7}]
                        (snapshots / f"{realm}.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
                        folder_edit_expected[realm] = data
                    edited_search_paths = [snapshots / f"{realm}.json" for realm in ("cn", "global")]
                    before_folder_edit = favorite_file_state(snapshots, profile, *edited_search_paths)
                    grouping = folder_edit_expected["global"]["grouping"]
                    if phase == "search-folder-delete":
                        grouping["folders"] = grouping["folders"][1:]
                        grouping["memberships"] = [entry for entry in grouping["memberships"] if entry["folderId"] != "2" * 32]
                    elif phase == "search-folder-rename":
                        grouping["folders"][0]["name"] = "Global favorites"
                    elif phase == "search-folder-move":
                        grouping["folders"][0]["parentId"] = "b" * 32
                    elif phase == "search-folder-order":
                        folders = grouping["folders"]
                        grouping["folders"] = [folders[index] for index in (2, 3, 0, 1, 4)]
                    elif phase == SEARCH_CARD_ORDER_PHASES[0]:
                        grouping["cardOrders"].extend([
                            {"league": LIBRARY_LEAGUE, "searchId": "third-card", "sortOrder": 0},
                            {"league": LIBRARY_LEAGUE, "searchId": "second-shared-id", "sortOrder": 1},
                            {"league": "Earlier League", "searchId": "second-shared-id", "sortOrder": 2},
                        ])
                if phase == "search-folders":
                    snapshots.mkdir(parents=True)
                    profile.write_text('{"schemaVersion":1,"builds":[],"settings":{"language":"en","defaultRealm":"global","confirmUnsavedExit":true}}',
                                       encoding="utf-8")
                    search_folder_profile = favorite_file_state(snapshots, profile)
                    search_folder_seeds = {}
                    for realm in REALMS:
                        first = {"schemaVersion": 1, "realm": realm, "league": LIBRARY_LEAGUE,
                                 "id": "second-shared-id", "body": second_search_body(realm)}
                        search_folder_seeds[realm] = [first]
                        if realm == "global":
                            search_folder_seeds[realm].append({**first, "id": "chosen-global", "body": search_body(realm)})
                        data = first if realm == "cn" else {"schemaVersion": 2, "searches": search_folder_seeds[realm]}
                        (snapshots / f"{realm}.json").write_text(json.dumps(data), encoding="utf-8")
                legacy_live_path = snapshots / "live-targets/cn.json"
                if phase == "multi-live":
                    legacy_live_path.parent.mkdir()
                    legacy = json.loads((snapshots / "cn.json").read_bytes())["searches"][1]
                    legacy_live_path.write_text(json.dumps(legacy, ensure_ascii=False), encoding="utf-8")
                    legacy_live_bytes = legacy_live_path.read_bytes()
                    state = json.loads(profile.read_bytes())
                    state["liveTargets"] = [{"realm": "global", "league": LIBRARY_LEAGUE, "body": search_body("global")}]
                    profile.write_text(json.dumps(state, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
                if phase == "multi-live-restart":
                    live_before_restart = profile.read_bytes()
                if phase in MULTI_SEARCH_PHASES:
                    before_searches = favorite_file_state(snapshots, *(snapshots / f"{realm}.json" for realm in REALMS))
                if phase in ("favorites-search", "favorites-archive-backup", "favorites-tags-backup", "favorites-note-backup"):
                    favorite_before = favorite_file_state(equipment, profile)
                if phase in ("favorites-folders", "favorites-move", "favorites-folder-rename", "favorites-folder-delete", "favorites-folder-move", "favorites-folder-order", "favorites-tags", "favorites-note", "favorites-archive"):
                    favorite_before = favorite_file_state(equipment)
                    profile_before = json.loads(profile.read_bytes())
                if phase == "favorites-folder-backup":
                    favorite_before = favorite_file_state(equipment)
                if phase == "favorites-delete":
                    favorite_before = favorite_file_state(equipment)
                    profile_before = json.loads(profile.read_bytes())
                    restored_profile = root / "market-folders-recovery" / snapshots.parent.name / profile.name
                    restored_before = json.loads(restored_profile.read_bytes())
                if phase == "after-clear":
                    china_search = (snapshots / "cn.json").read_bytes()
                    (snapshots / "cn.json").write_bytes((snapshots / "global.json").read_bytes())
                    current_file = next((equipment / "cn").glob("listing-*.json"))
                    legacy = json.loads(current_file.read_bytes())
                    legacy_id = "fixture-legacy"
                    legacy["capturedAtMs"] = 1
                    legacy["listingId"] = legacy["snapshot"]["id"] = legacy_id
                    legacy["snapshot"]["name"] = "Legacy verified item"
                    del legacy["snapshot"]["evidence"]
                    (current_file.parent / f"listing-{sha256(legacy_id.encode()).hexdigest()}.json").write_text(
                        json.dumps(legacy), encoding="utf-8")
                if phase == "equipment-export":
                    legacy_path = equipment / "cn" / f"listing-{sha256(b'fixture-legacy').hexdigest()}.json"
                    legacy = json.loads(legacy_path.read_bytes())
                    legacy["sourceUrl"] += "?loginToken=fixture-secret"
                    legacy_path.write_text(json.dumps(legacy), encoding="utf-8")
                    session_file = snapshots.parent / "auth/session.bin"
                    session_file.parent.mkdir(exist_ok=True)
                    session_file.write_text("fixture-secret: POESESSID", encoding="utf-8")
                if phase == "equipment-restore":
                    name = f"listing-{sha256(FAVORITE_ID.encode()).hexdigest()}.json"
                    local = json.loads((equipment / "cn" / name).read_bytes())
                    local["snapshot"]["name"] = "Local China item"
                    local["snapshot"]["price"]["amount"] = 91
                    target = root / "equipment-recovery" / snapshots.parent.name / equipment.name / "cn"
                    target.mkdir(parents=True)
                    (target / name).write_text(json.dumps(local), encoding="utf-8")
                    local_folders = [
                        {"id": "local-cn-parent", "name": "Local China parent", "sortOrder": 0},
                        {"id": "electron-market-collection", "name": "Local China collection",
                         "parentId": "local-cn-parent", "sortOrder": 2},
                        {"id": "local-cn-rings", "name": "Local China rings", "sortOrder": 1},
                    ]
                    recovery_profile = target.parent.parent / "build-library.v1.json"
                    recovery_profile.write_text(json.dumps({
                        "schemaVersion": 1, "builds": [], "marketFolders": {"cn": local_folders},
                        "marketFolderMemberships": {"cn": {FAVORITE_ID: "local-cn-rings"}},
                    }), encoding="utf-8")
                    legacy_targets = target.parent.parent / snapshots.name / "live-targets"
                    legacy_targets.mkdir(parents=True)
                    (legacy_targets / "cn.json").write_text(json.dumps({
                        "schemaVersion": 1, "realm": "cn", "id": "local-cn-live",
                        "league": "Local China Live target",
                        "body": {"query": {"name": "local-cn-live"}, "sort": {"price": "asc"}},
                    }), encoding="utf-8")
                if phase == ELECTRON_SEARCH_RESTORE_PHASE:
                    subprocess.run(["node", "--import", "tsx", str(ROOT / "smoke-fixtures.ts"), "market-electron-search-fixture", str(root)],
                                   cwd=ROOT.parent.parent, check=True, timeout=20)
                    expected_searches = json.loads((root / "electron-search-expected.json").read_bytes())
                    server.electron_search_cases = {}
                    for search in expected_searches["searches"]:
                        name = search["body"]["query"]["name"]
                        if name in expected_searches["coldReplays"]:
                            realm, league = search["realm"], url_quote(search["league"], safe="")
                            server.electron_search_cases[name] = {"body": search["body"],
                                                                 "apiPath": f"/{realm}/api/trade2/search/poe2/{league}",
                                                                 "resultPath": f"/{realm}/trade2/search/poe2/{league}/replay-{name}"}
                    recovery = root / "electron-search-recovery" / snapshots.parent.name
                    local_path = recovery / snapshots.name / "cn.json"
                    local_path.parent.mkdir(parents=True)
                    local_path.write_bytes((root / "electron-search-local.json").read_bytes())
                    local_bytes = local_path.read_bytes()
                    local_mtime = local_path.stat().st_mtime_ns
                if phase == "nsh-search-backup":
                    prefix = "nsh-search"
                    local_realm = "global"
                    local_search = {"schemaVersion": 1, "realm": local_realm, "league": LIBRARY_LEAGUE, "id": "electron-shared-code",
                                     "body": restored_search_body(local_realm, "conflict")}
                    local_path = root / f"{prefix}-conflict" / snapshots.parent.name / snapshots.name / f"{local_realm}.json"
                    local_path.parent.mkdir(parents=True)
                    local_path.write_text(json.dumps(local_search), encoding="utf-8")
                    local_bytes = local_path.read_bytes()
                    local_mtime = local_path.stat().st_mtime_ns
                    source = root / "nsh-search-source" / snapshots.parent.name
                    source_searches = source / snapshots.name
                    source_searches.mkdir(parents=True)
                    snapshots_v1 = {realm: {"schemaVersion": 1, "realm": realm, "league": LIBRARY_LEAGUE, "id": "electron-shared-code",
                                            "body": restored_search_body(realm, "fresh")} for realm in REALMS}
                    (source_searches / "cn.json").write_text(json.dumps(snapshots_v1["cn"]), encoding="utf-8")
                    (source / profile.name).write_text(json.dumps({"schemaVersion": 1, "builds": [],
                                                                  "importedMarketSearches": {"global": snapshots_v1["global"]}}), encoding="utf-8")
                # Use the actual preview executable and the same native controls as normal use.
                command = ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(ROOT / "smoke.ps1"),
                           "-Exe", str(exe), "-MarketTestPort", str(server.server_port), "-MarketTestPhase", phase, "-MarketTestData", str(root)]
                if phase in LIVE_SOUND_PHASES:
                    names = ("market-failed", "market-success", "market-preview") if phase == LIVE_SOUND_PHASES[0] else ("market-history",)
                    samples, _ = audio["capture_marked"](root, recorder, command, f"{phase}.pid", names)
                    audio_metrics.update(audio["verify_market_alert"](root, samples))
                else:
                    result = subprocess.run(command, timeout=240 if phase in FIND_BETTER_PHASES else 150)
                    if result.returncode:
                        raise RuntimeError(f"{phase}: {server.errors}; evidence: {root}")
                if server.errors:
                    raise RuntimeError(f"{phase}: {server.errors}; evidence: {root}")
                if phase in LIVE_SYNC_PHASES:
                    batch_path = snapshots / "live-batches" / "global" / f"{sync_ids[0]}.json"
                    records = json.loads(batch_path.read_bytes())
                    batches = [(batch["queryId"], batch["league"], batch["listingIds"]) for batch in records["batches"]]
                    if batches != [("sync-old1", LIBRARY_LEAGUE, ["sync-old1-listing"]), ("sync-new", LIVE_SYNC_LEAGUE, ["sync-new-listing"])]:
                        raise RuntimeError(f"Wrong target archive or batch seasons; evidence: {root}")
                    if favorite_file_state(snapshots, *sync_sources) != sync_source_stamps:
                        raise RuntimeError(f"Source files changed; evidence: {root}")
                    stamps = favorite_file_state(snapshots, profile, batch_path)
                    if phase == LIVE_SYNC_PHASES[0]:
                        expected_requests = Counter({f"{kind}-{step}": 1 for kind in ("old1", "old2", "new") for step in ("search", "socket", "closed")})
                        expected_requests.update({"capture-search": 1, "reject-search": 1, "old1-fetch": 1, "new-fetch": 1})
                        if server.live_requests != expected_requests:
                            raise RuntimeError(f"Unexpected sync traffic {server.live_requests}; evidence: {root}")
                        captured = json.loads((root / "profile-after-source-replacement.json").read_bytes())
                        expected = deepcopy(sync_seed)
                        expected["liveTargets"][0]["source"] = {"state": "saved", "league": LIVE_SYNC_LEAGUE, "id": "sync-origin"}
                        if captured["liveTargets"] != expected["liveTargets"] or captured["marketSearchFiles"]["global"]["searches"][0]["id"] != "sync-origin":
                            raise RuntimeError(f"Replacing the source changed the Live snapshot instead of its link; evidence: {root}")
                        captured["liveTargets"][0].update(id=sync_ids[0], league=LIVE_SYNC_LEAGUE, historyLeague=LIBRARY_LEAGUE, body=second_search_body("global"))
                        captured["liveTargets"][1].update(id=sync_ids[1], league="Later League", historyLeague="Prior League", body=sync_paused_body)
                        if json.loads(profile.read_bytes()) != captured:
                            raise RuntimeError(f"Confirmed sync changed another target or lost identity; evidence: {root}")
                        active_sync_stamps, sync_requests = stamps, dict(server.live_requests)
                    else:
                        if server.live_requests or stamps != active_sync_stamps:
                            raise RuntimeError(f"Cold read fetched or rewrote Live state; evidence: {root}")
                        evidence = {"runtime": "Windows native UI", "service": "loopback HTTP and WebSocket", "targetIds": sync_ids,
                                    "batches": records["batches"], "requests": sync_requests, "coldApiRequests": 0,
                                    "cancelAndRejectedSyncDidNotWrite": True, "confirmedSyncWaitedForAuthentication": True,
                                    "firstNewFetchAfterCommit": True,
                                    "pausedSyncMadeNoRequests": True, "sameRealmSourceFollowedAcrossLeague": True,
                                    "otherRealmCodeOnlyPreserved": True, "coldFilesUnchanged": True}
                        (root / "market-live-sync-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase == ELECTRON_LIVE_RESTORE_PHASE:
                    expected = json.loads((root / "electron-live-expected.json").read_bytes())
                    recovered = json.loads(profile.read_bytes())
                    if recovered["liveTargets"] != expected["v2"] or any((snapshots / "live-batches").rglob("*.json")):
                        raise RuntimeError(f"Wrong restored Live targets or unexpected batch history; evidence: {root}")
                    if not all((root / f"{phase}-{realm}.ok").is_file() for realm in REALMS):
                        raise RuntimeError(f"Missing isolated realm panels; evidence: {root}")
                    (root / "electron-live-import-verification.json").write_text(json.dumps({
                        "runtime": "Windows native UI", "service": "loopback marketplace fixture", "sourceSchemas": [1, 2],
                        "v1Restored": 3, "v1KeptLocal": 1, "v2Restored": 2, "v2KeptExisting": 4,
                        "skippedPerBackup": expected["skipped"], "repeatAndUnsupportedVersionDidNotWrite": True,
                        "pausedBeforeAndAfterRestart": True, "apiRequestsDuringRestoreAndColdRead": 0,
                        "localConflictKeptPriority": "high", "importedTargets": recovered["liveTargets"],
                        "profileSha256": sha256(profile.read_bytes()).hexdigest(),
                        "coldBackupSha256": sha256((root / "electron-live-recovered.spoe-backup").read_bytes()).hexdigest(),
                    }, indent=2, ensure_ascii=False), encoding="utf-8")
                if phase == ELECTRON_SEARCH_RESTORE_PHASE:
                    if server.search_replays != Counter({name: 1 for name in expected_searches["coldReplays"]}):
                        raise RuntimeError(f"Unexpected Electron search replays: {dict(server.search_replays)}; evidence: {root}")
                    if local_path.read_bytes() != local_bytes or local_path.stat().st_mtime_ns != local_mtime:
                        raise RuntimeError(f"The original China search file was changed; evidence: {root}")
                    (root / "electron-search-import-verification.json").write_text(json.dumps({
                        "runtime": "Windows native UI", "service": "loopback marketplace fixture", "sourceSchema": 3,
                        "restoredSearches": 6, "keptLocalSearches": 1, "skippedSearches": expected_searches["skippedSearches"],
                        "restoredFolderCopies": 5, "skippedFolderCopies": expected_searches["folderCopies"] - 5,
                        "coldBackupSchema": 3, "coldBackupMatchesConditionsAndFolderPaths": True,
                        "localFolderMembershipAndRankPreserved": True, "localSearchFileUnchanged": True,
                        "repeatRestoreAndColdReadDidNotWrite": True, "apiRequestsDuringImportAndColdRead": 0,
                        "explicitColdReplays": dict(server.search_replays),
                        "folderPaths": expected_searches["paths"], "savedSearches": expected_searches["searches"],
                        "localSearchFileSha256": sha256(local_bytes).hexdigest(),
                        "originalBackupSha256": sha256((root / "electron-searches.spoe-backup").read_bytes()).hexdigest(),
                        "profileSha256": sha256((recovery / profile.name).read_bytes()).hexdigest(),
                        "coldBackupSha256": sha256((root / "electron-searches-recovered.spoe-backup").read_bytes()).hexdigest(),
                    }, indent=2, ensure_ascii=False), encoding="utf-8")
                if phase == WORKBENCH_SOURCE_PHASE and server.workbench_source_opens != Counter({realm: 1 for realm in REALMS}):
                    raise RuntimeError(f"Unexpected workbench source opens: {server.workbench_source_opens}; evidence: {root}")
                if phase == WORKBENCH_SIMILAR_PHASE:
                    expected = Counter({(step, kind): 1 for step in WORKBENCH_SIMILAR_CASES
                                        for kind in ("leagues", "items", "stats", "search", "fetch")})
                    if server.workbench_similar_requests != expected:
                        raise RuntimeError(f"Unexpected workbench search requests: {server.workbench_similar_requests}; evidence: {root}")
                    path = root / f"{WORKBENCH_SIMILAR_PHASE}-verification.json"
                    evidence = json.loads(path.read_text(encoding="utf-8-sig"))
                    evidence["searches"] = server.workbench_similar_searches
                    evidence["requests"] = {f"{step}/{kind}": count for (step, kind), count in expected.items()}
                    path.write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
                if phase == LIVE_OVERLAY_PRIORITY_PHASE:
                    matches = {}
                    for path in (snapshots / "live-batches/global").glob("*.json"):
                        data = json.loads(path.read_bytes())
                        tier = overlay_ids[data["targetId"]]
                        batch, = data["batches"]
                        if tuple(batch["listingIds"]) != OVERLAY_PRIORITY_IDS[tier] or batch["queryId"] != f"overlay-{tier}":
                            raise RuntimeError(f"Overlay batch did not retain its original target and listings: {path}")
                        if "rank-shared" in batch["listingIds"]:
                            matches[tier] = {"targetId": data["targetId"], "batchId": batch["id"]}
                    expected_requests = Counter({f"{tier}-{kind}": 1 for tier in OVERLAY_PRIORITY_IDS for kind in ("search", "socket", "fetch", "stopped")})
                    if set(matches) != {"high", "low"} or server.live_requests != expected_requests \
                            or favorite_file_state(snapshots, profile, sound) != overlay_before:
                        raise RuntimeError(f"Unexpected overlay requests, profile writes or shared matches; evidence: {root}")
                    native = json.loads((root / "overlay-priority-ui.json").read_text(encoding="utf-8-sig"))
                    evidence = {"runtime": "Windows native UI", "service": "loopback HTTP and WebSocket",
                                "nativeOverlay": native, "arrivalOrder": ["low", "normal", "high"],
                                "sharedListing": "rank-shared", "sharedListingMatches": matches,
                                "requests": dict(server.live_requests), "targetProfileUnchanged": True}
                    (root / "market-live-overlay-priority-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase in LIVE_VISIT_PHASES:
                    states = {}
                    stamps = favorite_file_state(snapshots, *visit_paths.values())
                    for realm, path in visit_paths.items():
                        raw = path.read_bytes()
                        batch, = json.loads(raw)["batches"]
                        states[realm] = {entry["listing"]["id"]: entry.get("visit") for entry in batch["opportunities"]}
                        expected = {listing: "sent" if listing == "same-listing" else "unavailable" for listing in VISIT_LISTINGS[realm]}
                        if states[realm] != expected or batch["queryId"] != f"original-{realm}" or b".token" in raw:
                            raise RuntimeError(f"Wrong visit outcome or data in {path}")
                    if favorite_file_state(snapshots, profile) != original_visit_profile:
                        raise RuntimeError(f"Visiting rewrote the target profile; evidence: {root}")
                    if phase == LIVE_VISIT_PHASES[0]:
                        expected = Counter({f"{realm}-{listing}-fetch": 1 for realm in REALMS for listing in VISIT_LISTINGS[realm]})
                        expected.update({f"{realm}-hideout": 1 for realm in REALMS})
                        if server.live_requests != expected:
                            raise RuntimeError(f"Unexpected explicit visit requests {server.live_requests}; evidence: {root}")
                        visit_stamps = stamps
                        visit_requests = dict(server.live_requests)
                    else:
                        if stamps != visit_stamps or server.live_requests:
                            raise RuntimeError(f"Cold history retried a visit or rewrote the history; evidence: {root}")
                        evidence = {"runtime": "Windows native UI", "service": "loopback trade fixture", "requests": visit_requests,
                                    "outcomes": states, "originalLeagues": VISIT_LEAGUES, "usesOriginalQuery": True,
                                    "freshTokenOnly": True, "tokenPersisted": False, "coldRequests": 0, "coldFilesUnchanged": True}
                        (root / "market-live-visit-hideout-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase in LIVE_SOUND_PHASES:
                    batch_root = snapshots / "live-batches"
                    paths = list(batch_root.glob("*/*.json"))
                    if len(paths) != 1:
                        raise RuntimeError(f"Expected only one verified target batch file; evidence: {root}")
                    data = json.loads(paths[0].read_bytes())
                    batches = data["batches"]
                    if batch_targets.get(data["targetId"]) != "global-new" or len(batches) != 1 or tuple(batches[0]["listingIds"]) != LIVE_BATCH_IDS["global-new"]:
                        raise RuntimeError(f"Both Fetches must belong to one verified batch; evidence: {root}")
                    stamps = favorite_file_state(batch_root, *paths)
                    if phase == LIVE_SOUND_PHASES[0]:
                        sound_batch_stamps = stamps
                        sound_live_requests = dict(server.live_requests)
                        expected_requests = Counter({f"{key}-{kind}": 1 for key in LIVE_BATCH_IDS for kind in ("search", "socket", "closed", "first-fetch")})
                        expected_requests["global-new-remainder-fetch"] = 1
                        if server.live_requests != expected_requests:
                            raise RuntimeError(f"Unexpected Live sound requests {server.live_requests}; evidence: {root}")
                    else:
                        if server.live_requests or stamps != sound_batch_stamps:
                            raise RuntimeError(f"Cold history made requests or rewrote the batch; evidence: {root}")
                        evidence = {"runtime": "Windows native UI", "capture": "WASAPI process loopback", "sampleRate": audio["RATE"],
                                    "samples": audio_metrics, "batchId": batches[0]["id"], "verifiedListings": 12,
                                    "twoFetchesInOneBatch": True, "lateChunkOpenedNewPanel": True,
                                    "coldRequests": 0, "requests": sound_live_requests, "coldFilesUnchanged": True}
                        (root / "market-live-alert-sound-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase in (*LIVE_BATCH_PHASES, *LIVE_COMPLETE_PHASES, *LIVE_DELETE_PHASES, *LIVE_HISTORY_PHASES):
                    batch_root = snapshots / "live-batches"
                    files = sorted(batch_root.glob("*/*.json"))
                    records = {}
                    for path in files:
                        data = json.loads(path.read_bytes())
                        key = batch_targets.get(path.stem)
                        if not key or path.parent.name != "global" or data["realm"] != "global" or data["targetId"] != path.stem or data["schemaVersion"] != 1:
                            raise RuntimeError(f"Live batch was saved under an unexpected target or realm: {path}")
                        expected = [LIVE_BATCH_IDS[key]] + ([LIVE_BATCH_LATER] if key == "global-new" else [])
                        if [tuple(batch["listingIds"]) for batch in data["batches"]] != expected \
                                or [batch["sequence"] for batch in data["batches"]] != list(range(1, len(expected) + 1)) \
                                or any(batch["queryId"] != f"multi-{key}" for batch in data["batches"]):
                            raise RuntimeError(f"Incorrect batch membership or sequence: {path}")
                        if phase in (*LIVE_HISTORY_PHASES, *LIVE_DELETE_PHASES):
                            for batch, ids in zip(data["batches"], expected):
                                entries = batch["opportunities"]
                                expected_rows = [{"id": id, "name": f"Verified {key} {id}", "amount": 17, "currency": "exalted"} for id in ids]
                                if [entry["listing"] for entry in entries] != expected_rows or any(
                                        set(entry) != {"listing", "verifiedAt"} or entry["verifiedAt"] < batch["detectedAt"] for entry in entries):
                                    raise RuntimeError(f"Incorrect historical Fetch projection: {path}")
                            if b"never-persist-history" in path.read_bytes() or LIVE_BATCH_TOKEN.encode() in path.read_bytes():
                                raise RuntimeError(f"Private Fetch data reached history: {path}")
                        records[key] = data
                    if set(records) != set(LIVE_BATCH_IDS) or len({batch["id"] for data in records.values() for batch in data["batches"]}) != 3:
                        raise RuntimeError(f"Live batch records aren't isolated from each other; evidence: {root}")
                    if phase not in (*LIVE_COMPLETE_PHASES, *LIVE_DELETE_PHASES) and favorite_file_state(snapshots, profile) != live_batch_profile:
                        raise RuntimeError(f"Live batches unexpectedly changed the profile; evidence: {root}")
                    batch_stamps = favorite_file_state(batch_root, *files)
                    if phase in LIVE_BATCH_ACTIVE_PHASES:
                        expected_requests = Counter({f"{key}-{kind}": 1 for key in LIVE_BATCH_IDS for kind in ("search", "socket", "closed", "first-fetch")})
                        expected_requests.update({"global-new-remainder-fetch": 1, "global-new-token-fetch": 1})
                        if server.live_requests != expected_requests:
                            raise RuntimeError(f"Unexpected Live batch requests {server.live_requests}; evidence: {root}")
                        active_batch_stamps = batch_stamps
                        live_batch_requests = dict(server.live_requests)
                        if phase in (LIVE_COMPLETE_PHASES[0], LIVE_DELETE_PHASES[0]):
                            expected = deepcopy(live_batch_seed)
                            changed = json.loads((root / f"profile-after-{phase}.json").read_bytes())
                            if phase == LIVE_COMPLETE_PHASES[0]:
                                expected["liveTargets"][0]["completed"] = True
                            else:
                                deleted_id = records["global-old"]["targetId"]
                                deleted_at = changed["deletedLiveTargets"]["global"][deleted_id]["deletedAt"]
                                if not isinstance(deleted_at, int) or deleted_at <= 0:
                                    raise RuntimeError(f"Invalid deleted target timestamp; evidence: {root}")
                                expected["liveTargets"].pop(0)
                                expected["deletedLiveTargets"] = {"global": {deleted_id: {
                                    "label": "chosen-global", "league": LIBRARY_LEAGUE, "deletedAt": deleted_at,
                                }}}
                            if changed != expected:
                                raise RuntimeError(f"Live management changed other targets or unrelated profile data; evidence: {root}")
                            saved = json.loads(profile.read_bytes())
                            successor = saved["liveTargets"][-1]
                            successor_id = successor.get("id", "")
                            if len(successor_id) != 64 or any(char not in "0123456789abcdef" for char in successor_id) or successor_id in batch_targets:
                                raise RuntimeError(f"The successor did not get a separate target ID; evidence: {root}")
                            expected["liveTargets"].append({"realm": "global", "league": LIBRARY_LEAGUE, "body": search_body("global"), "id": successor_id,
                                                            "source": {"state": "saved", "league": LIBRARY_LEAGUE, "id": "same-saved-code"}})
                            if saved != expected or favorite_file_state(snapshots, *live_source_paths) != live_source_stamps:
                                raise RuntimeError(f"Creating a successor changed the original saved searches or added unexpected targets; evidence: {root}")
                            managed_profile_stamp = favorite_file_state(snapshots, profile)
                    else:
                        if server.live_requests or batch_stamps != active_batch_stamps:
                            raise RuntimeError(f"Cold Live batch read made requests or rewrote records; evidence: {root}")
                        evidence = {"runtime": "Windows native UI", "service": "loopback HTTP and WebSocket",
                                    "records": records, "requests": live_batch_requests, "coldApiRequests": 0,
                                    "stoppedTargetFileUnchanged": True, "coldFilesUnchanged": True}
                        name = "market-live-batches-verification.json"
                        if phase in LIVE_HISTORY_PHASES:
                            shared = [{"targetId": data["targetId"], "batchId": batch["id"], "listingId": "batch-shared"}
                                      for data in records.values() for batch in data["batches"] if "batch-shared" in batch["listingIds"]]
                            evidence.update({"sharedListingMatches": shared, "verifiedSummariesOnly": True, "coldWebSocketConnections": 0})
                            name = "market-live-opportunity-history-verification.json"
                        if phase in (LIVE_COMPLETE_PHASES[1], LIVE_DELETE_PHASES[1]):
                            if favorite_file_state(snapshots, profile) != managed_profile_stamp \
                                    or favorite_file_state(snapshots, *live_source_paths) != live_source_stamps:
                                raise RuntimeError(f"Cold Live target read changed the profile or searches; evidence: {root}")
                            evidence.update({"successorId": successor_id, "onlySelectedTargetChanged": True,
                                             "successorPaused": True, "bothSavedSearchFilesUnchanged": True,
                                             "coldProfileUnchanged": True})
                            if phase == LIVE_DELETE_PHASES[1]:
                                evidence.update({"deletedTargetId": deleted_id, "legacyTargetFileUnchanged": True,
                                                 "cancelAndSelectionChangeDidNotWrite": True, "deletedOpportunityIsReadOnly": True})
                                name = "market-live-delete-verification.json"
                            else:
                                evidence["completedTargetId"] = records["global-old"]["targetId"]
                                name = "market-live-complete-verification.json"
                        (root / name).write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase in LIVE_PRIORITY_PHASES:
                    restored = json.loads(profile.read_bytes())
                    if restored != live_priority_expected:
                        raise RuntimeError(f"Live priority edit changed unrelated profile data; evidence: {root}")
                    stamp = favorite_file_state(snapshots, profile)[profile]
                    if phase == LIVE_PRIORITY_PHASES[0]:
                        live_priority_stamp = stamp
                    else:
                        if stamp != live_priority_stamp:
                            raise RuntimeError(f"Cold Live priority read rewrote the profile; evidence: {root}")
                        priorities = {realm: {target["body"]["query"]["name"]: target.get("priority", "normal")
                                              for target in restored["liveTargets"] if target["realm"] == realm} for realm in REALMS}
                        china = [target for target in restored["liveTargets"] if target["realm"] == "cn"]
                        evidence = {"runtime": "Windows native UI", "service": "loopback marketplace fixture",
                                    "priorities": priorities, "chinaRecordsUnchanged": True,
                                    "chinaRecordsSha256": sha256(json.dumps(china, sort_keys=True).encode()).hexdigest(),
                                    "queriesAndOrderUnchanged": True, "coldPausedTargets": 4,
                                    "coldProfileSha256": stamp[0], "coldProfileMtimeNs": stamp[1],
                                    "coldProfileUnchanged": True, "marketplaceApiRequests": 0, "websocketConnections": 0}
                        (root / "market-live-priority-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase in SEARCH_MANAGE_PHASES:
                    restored = json.loads(profile.read_bytes())
                    if phase == SEARCH_MANAGE_PHASES[1]:
                        managed_expected["liveTargets"][1]["source"] = {"state": "removed"}
                        kept = managed_expected["marketSearchFiles"]["global"]
                        kept["searches"].pop(0)
                        kept["grouping"]["memberships"].pop(0)
                        kept["grouping"]["cardOrders"].pop(0)
                    if restored != managed_expected or favorite_file_state(snapshots, *managed_paths.values()) != managed_source_stamps:
                        raise RuntimeError(f"Saved search management changed unrelated or legacy data; evidence: {root}")
                    requests = Counter({"managed-capture": 1}) if phase == SEARCH_MANAGE_PHASES[0] else Counter()
                    if server.search_replays != requests:
                        raise RuntimeError(f"Unexpected saved search management requests: {server.search_replays}; evidence: {root}")
                    stamp = favorite_file_state(snapshots, profile)[profile]
                    if phase == SEARCH_MANAGE_PHASES[1]:
                        managed_deleted_stamp = stamp
                    elif phase == SEARCH_MANAGE_PHASES[2]:
                        if stamp != managed_deleted_stamp:
                            raise RuntimeError(f"Cold read rewrote saved searches; evidence: {root}")
                        evidence = {"runtime": "Windows native UI", "fixture": "loopback marketplace", "phases": SEARCH_MANAGE_PHASES,
                                    "sourceFiles": {realm: {"sha256": managed_source_stamps[path][0], "mtimeNs": managed_source_stamps[path][1]}
                                                    for realm, path in managed_paths.items()},
                                    "profileSha256": stamp[0], "profileMtimeNs": stamp[1], "onlyFixtureCaptureRequests": 1,
                                    "coldApiRequests": 0, "sameIdInOtherRealmKept": True, "liveConditionsUnchanged": True,
                                    "verifiedSearchId": "old-code", "replacementLeague": MANAGED_SEARCH_LEAGUE,
                                    "replacementCode": "new-code", "coldDeletedSearchAbsent": True}
                        (root / "market-saved-search-management-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase in SEARCH_CODE_PHASES:
                    paths = {realm: snapshots / f"{realm}.json" for realm in REALMS}
                    states = {realm: json.loads(path.read_bytes()) for realm, path in paths.items()}
                    fingerprints = favorite_file_state(snapshots, *paths.values())
                    if states != search_code_expected:
                        raise RuntimeError(f"Refresh changed search order, conditions or grouping; evidence: {root}")
                    if phase == SEARCH_CODE_PHASES[0]:
                        expected_requests = Counter({f"{realm}-renew-{kind}": 1 for realm in REALMS for kind in ("search", "fetch", "result")})
                        expected_requests["global-fail-search"] = 1
                        if server.search_code_requests != expected_requests:
                            raise RuntimeError(f"Unexpected search code requests {server.search_code_requests}; evidence: {root}")
                        search_code_after = fingerprints
                        refresh_requests = dict(server.search_code_requests)
                    else:
                        if fingerprints != search_code_after or server.search_code_requests:
                            raise RuntimeError(f"Cold restart rewrote files or made API requests; evidence: {root}")
                        evidence = {"runtime": "Windows native UI", "service": "loopback marketplace fixture",
                                    "realms": {realm: {"league": SEARCH_CODE_LEAGUES[realm], "oldCode": "old-code",
                                                       "newCode": f"fresh-{realm}", "grouping": states[realm]["grouping"],
                                                       "sha256": fingerprints[path][0], "mtimeNs": fingerprints[path][1]}
                                               for realm, path in paths.items()},
                                    "observedRequests": refresh_requests, "coldApiRequests": 0, "codeOnlyApiRequests": 0,
                                    "failedSearchDidNotWrite": True, "crossRealmFilesUnchanged": True, "coldFilesUnchanged": True}
                        (root / "market-search-code-refresh-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase == SEARCH_FOLDER_BACKUP_PHASE:
                    expected = {"format": "superpoe-nsh-market-searches", "schemaVersion": 3,
                                "collections": {realm: data["searches"] for realm, data in folder_edit_expected.items()},
                                "groupings": {realm: data["grouping"] for realm, data in folder_edit_expected.items()}}
                    for name in ("search-folders-source", "search-folders-recovered"):
                        backup = json.loads((root / f"{name}.spoe-backup").read_bytes())
                        if backup["schemaVersion"] != 1 or backup["data"]["main"]["marketSearches"] != expected:
                            raise RuntimeError(f"{name}: search backup did not preserve the original data; evidence: {root}")
                    if favorite_file_state(snapshots, profile, *edited_search_paths) != before_folder_edit:
                        raise RuntimeError(f"Backup rewrote source data; evidence: {root}")
                    evidence = {"runtime": "Windows native UI", "outerSchema": 1, "searchBackupSchema": 3,
                                "groupings": expected["groupings"], "coldReexportMatches": True,
                                "searchQueriesAndOrderUnchanged": True, "repeatAndColdReadDidNotWrite": True,
                                "sourceFilesUnchanged": True, "marketplaceApiRequests": 0}
                    (root / "market-search-folder-backup-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase == LIVE_FETCH_PHASE:
                    expected = Counter({"recover-search": 1, "recover-socket": 2, "recover-baseline-fetch": 1,
                                        "recover-interrupted-fetch": 1, "recover-recovered-fetch": 1})
                    for mode in LIVE_FETCH_STOPS:
                        expected.update({f"{mode}-search": 1, f"{mode}-socket": 1, f"{mode}-terminal-fetch": 1})
                    if server.live_requests != expected:
                        raise RuntimeError(f"Unexpected recovery or terminal retries: {dict(server.live_requests)}; evidence: {root}")
                    evidence = {"runtime": "Windows native UI", "service": "loopback HTTP and WebSocket",
                                "reconnectDelaySeconds": round(server.live_fetch_retry_delay, 3),
                                "terminalFetchResponses": list(LIVE_FETCH_STOPS), "requests": dict(server.live_requests)}
                    (root / "live-fetch-recovery-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase == LIVE_RATE_STATUS_PHASE:
                    expected = Counter({"search-429-search": 1, "429-search": 1, "429-socket": 1, "429-terminal-fetch": 1,
                                        "ws-1013-search": 1, "ws-1013-socket": 1, "rate-resume-search": 1,
                                        "rate-resume-socket": 1, "rate-resume-verified-fetch": 1})
                    statuses = [{"source": "search", "code": 429}, {"source": "fetch", "code": 429}, {"source": "websocket", "code": 1013}]
                    observed = json.loads((root / "live-rate-status-native.json").read_text(encoding="utf-8-sig"))
                    if server.live_requests != expected or server.live_rate_status != statuses or observed != statuses:
                        raise RuntimeError(f"Unexpected Live rate status or retry: {dict(server.live_requests)}; evidence: {root}")
                    evidence = {"runtime": "Windows native UI", "service": "loopback HTTP and WebSocket",
                                "fixtureStatuses": server.live_rate_status, "nativeStatuses": observed, "requests": dict(server.live_requests),
                                "noAutomaticRetry": True, "manualRestartVerifiedListing": True}
                    (root / "live-rate-status-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase == "after-clear":
                    (snapshots / "cn.json").write_bytes(china_search)
                if phase == "nsh-search-backup":
                    if set(server.search_replays) != {(mode, realm) for mode in ("fresh", "conflict") for realm in REALMS}:
                        raise RuntimeError(f"Unexpected explicit search replay counts: {dict(server.search_replays)}; evidence: {root}")
                    if local_path.read_bytes() != local_bytes or local_path.stat().st_mtime_ns != local_mtime:
                        raise RuntimeError(f"Import rewrote the existing local snapshot; evidence: {root}")
                    expected = {realm: {"schemaVersion": 1, "realm": realm, "league": LIBRARY_LEAGUE, "id": "electron-shared-code",
                                         "body": restored_search_body(realm, "fresh")} for realm in REALMS}
                    for mode, slots in (("fresh", expected), ("conflict", {key: value for key, value in expected.items() if key != local_realm})):
                        target = root / f"{prefix}-{mode}" / snapshots.parent.name / profile.name
                        saved = json.loads(target.read_bytes())
                        if saved["importedMarketSearches"] != slots or saved.get("liveTargets"):
                            raise RuntimeError(f"Unexpected {mode} restore profile; evidence: {root}")
                    evidence = {"runtime": "Windows native UI", "service": "loopback marketplace fixture",
                                "coldReplayedBothRealms": True, "localSnapshotWonSameKey": True, "localSnapshotUnchanged": True,
                                "repeatRestoreDidNotWrite": True,
                                "apiRequestsDuringImport": 0, "explicitReplayRequests": sum(server.search_replays.values()),
                                 "importedMarketSearches": expected, "searchBackupSchema": 1, "legacyBackupUnchanged": True,
                                 "invalidBackupsRejectedWithoutWrites": True, "coldReexportMatches": True,
                                 "exportedManualAndImportedSnapshots": True}
                    (root / "market-search-backup-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase == "equipment-restore":
                    recovered = json.loads(recovery_profile.read_bytes())
                    collection = {"id": "electron-market-collection", "name": "Electron collection", "sortOrder": 3}
                    rings = {"id": "electron-market-rings", "name": "Electron rings", "parentId": collection["id"], "sortOrder": 7}
                    empty = {"id": "electron-market-empty", "name": "Electron empty folder", "sortOrder": 9}
                    expected_folders = {"cn": local_folders + [rings, empty], "global": [collection, rings, empty]}
                    actual_folders = recovered["marketFolders"]
                    by_id = lambda folders: sorted(folders, key=lambda folder: folder["id"])
                    if set(actual_folders) != set(REALMS) or any(
                        by_id(actual_folders[realm]) != by_id(expected_folders[realm]) for realm in REALMS
                    ):
                        raise RuntimeError(f"Electron folders did not preserve the valid tree and local collision; evidence: {root}")
                    expected_memberships = {
                        "cn": {FAVORITE_ID: "local-cn-rings", "electron-shared-id": rings["id"], "electron-archived-listing": rings["id"]},
                        "global": {"electron-shared-id": rings["id"], "electron-archived-listing": rings["id"]},
                    }
                    if recovered["marketFolderMemberships"] != expected_memberships:
                        raise RuntimeError(f"Electron favorites have unexpected memberships; evidence: {root}")
                    archived = recovered["archivedMarketFavorites"]
                    if archived != {"cn": ["fixture-legacy"], "global": ["electron-archived-listing"]}:
                        raise RuntimeError(f"Electron favorites have unexpected archive flags; evidence: {root}")
                    tags = recovered["marketFavoriteTags"]
                    imported_tags = ["Imported market tag", "Mana, budget"]
                    if tags != {"cn": {FAVORITE_ID: ["Local market tag"], "electron-shared-id": imported_tags},
                                "global": {"electron-archived-listing": ["Archived source tag"], "electron-shared-id": imported_tags}}:
                        raise RuntimeError(f"Electron favorites have unexpected imported or local tags; evidence: {root}")
                    notes = recovered["marketFavoriteNotes"]
                    imported_note = "Imported Electron note.\n  Keep the mana roll."
                    expected_notes = {
                        "cn": {FAVORITE_ID: "Local market note.", "electron-shared-id": imported_note},
                        "global": {"electron-archived-listing": "Archived Electron note.", "electron-shared-id": imported_note},
                    }
                    if notes != expected_notes:
                        raise RuntimeError(f"Electron favorites have unexpected imported or local notes; evidence: {root}")
                    evidence_path = root / "electron-equipment-import-verification.json"
                    evidence = json.loads(evidence_path.read_bytes())
                    evidence.update({"marketFolders": actual_folders, "marketFolderMemberships": expected_memberships,
                                     "archivedMarketFavorites": archived,
                                     "marketFavoriteTags": tags,
                                     "marketFavoriteNotes": notes,
                                     "invalidMarketFoldersSkipped": 4, "invalidMembershipFellBackToRealmRoot": True,
                                     "marketplaceApiRequests": 0})
                    evidence_path.write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase == "favorites-search":
                    if favorite_file_state(equipment, profile) != favorite_before:
                        raise RuntimeError(f"Searching favorites changed stored data; evidence: {root}")
                    evidence = {"runtime": "Windows native UI", "service": "loopback marketplace fixture", "realms": REALMS,
                                "nameAndBaseSearch": True, "realmIsolation": True, "clearRestoredLists": True,
                                "favoriteFilesUnchanged": True, "marketplaceApiRequests": 0}
                    (root / "market-favorite-search-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase == "favorites-folders":
                    profile_after = json.loads(profile.read_bytes())
                    folders = profile_after.pop("marketFolders")
                    if profile_after != profile_before or favorite_file_state(equipment) != favorite_before or set(folders) != set(REALMS):
                        raise RuntimeError(f"Folder creation changed unrelated profile or favorite data; evidence: {root}")
                    for realm, label in (("cn", "China"), ("global", "Global")):
                        parent, child = folders[realm]
                        if (parent != {"id": parent["id"], "name": f"{label} collection", "sortOrder": 0}
                                or child != {"id": child["id"], "name": f"{label} rings", "parentId": parent["id"], "sortOrder": 0}
                                or parent["id"] == child["id"]):
                            raise RuntimeError(f"{realm}: wrong saved folder hierarchy; evidence: {root}")
                    evidence = {"runtime": "Windows native UI", "service": "loopback marketplace fixture", "marketFolders": folders,
                                "realmIsolation": True, "coldBrowseUnchanged": True, "cancelDidNotWrite": True,
                                "onlyFoldersAddedToProfile": True, "favoriteFilesUnchanged": True, "marketplaceApiRequests": 0}
                    (root / "market-favorite-folders-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase == "favorites-move":
                    nested = json.loads((root / "favorite-move-nested-profile.json").read_bytes())
                    child = next(folder for folder in profile_before["marketFolders"]["global"] if folder["name"] == "Global rings")
                    memberships = nested.pop("marketFolderMemberships")
                    if (nested != profile_before or memberships != {"global": {FAVORITE_ID: child["id"]}}
                            or json.loads(profile.read_bytes()) != profile_before or favorite_file_state(equipment) != favorite_before):
                        raise RuntimeError(f"Favorite move did not preserve the rest of the profile and favorite records; evidence: {root}")
                    evidence = {"runtime": "Windows native UI", "service": "loopback marketplace fixture", "movedListingId": FAVORITE_ID,
                                "nestedMemberships": memberships, "coldNestedAndRootVerified": True, "chinaSameListingIdStayedAtRoot": True,
                                "canceledMoveDidNotWrite": True, "rootProfileRestored": True, "favoriteFilesUnchanged": True,
                                "marketplaceApiRequests": 0}
                    (root / "market-favorite-move-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase == "favorites-folder-backup":
                    if favorite_file_state(equipment) != favorite_before:
                        raise RuntimeError(f"Folder backup changed original favorite records; evidence: {root}")
                    evidence_path = root / "market-favorite-folder-backup-verification.json"
                    evidence = json.loads(evidence_path.read_bytes())
                    evidence.update({"sourceFavoriteFilesUnchanged": True, "marketplaceApiRequests": 0})
                    evidence_path.write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase == "favorites-folder-rename":
                    folders = profile_before["marketFolders"]["global"]
                    folder = next(folder for folder in folders if folder["name"] == "Global collection")
                    child = next(folder for folder in folders if folder["name"] == "Global rings")
                    memberships = profile_before["marketFolderMemberships"]
                    if child.get("parentId") != folder["id"] or memberships["global"].get(FAVORITE_ID) != child["id"]:
                        raise RuntimeError(f"Rename fixture is missing its child favorite; evidence: {root}")
                    previous_name = folder["name"]
                    folder["name"] = "Renamed Global collection"
                    if json.loads(profile.read_bytes()) != profile_before or favorite_file_state(equipment) != favorite_before:
                        raise RuntimeError(f"Rename changed more than the selected folder name; evidence: {root}")
                    evidence = {"runtime": "Windows native UI", "service": "loopback marketplace fixture", "realm": "global",
                                "folderId": folder["id"], "beforeName": previous_name, "afterName": folder["name"],
                                "childFolderId": child["id"], "listingId": FAVORITE_ID, "coldPathVerified": True,
                                "cancelDidNotWrite": True, "sameNameDisabled": True, "onlyFolderNameChanged": True,
                                "membershipsAndChinaUnchanged": True, "favoriteFilesUnchanged": True, "marketplaceApiRequests": 0}
                    (root / "market-favorite-folder-rename-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase == "favorites-folder-delete":
                    def read_profile(file):
                        return json.loads(file.read_bytes())

                    expected = profile_before
                    folders = expected["marketFolders"]["cn"]
                    parent = next(folder for folder in folders if folder["name"] == "China collection")
                    deleted = next(folder for folder in folders if folder["name"] == "China rings")
                    prepared = read_profile(root / "favorite-folder-delete-before.json")
                    deep_id = next(folder["id"] for folder in prepared["marketFolders"]["cn"] if folder["name"] == "China deep rings")
                    deep = {"id": deep_id, "name": "China deep rings", "parentId": deleted["id"], "sortOrder": 0}
                    folders.append(deep)
                    memberships = expected["marketFolderMemberships"]["cn"]
                    memberships.update({FAVORITE_ID: deep_id, "fixture-legacy": deleted["id"]})
                    if prepared != expected:
                        raise RuntimeError(f"Unexpected change while preparing folder deletion; evidence: {root}")

                    folders.remove(deleted)
                    deep["parentId"] = parent["id"]
                    memberships["fixture-legacy"] = parent["id"]
                    if read_profile(root / "favorite-folder-delete-nested.json") != expected:
                        raise RuntimeError(f"Nested deletion did not just promote direct content; evidence: {root}")

                    folders.remove(parent)
                    del deep["parentId"]
                    del memberships["fixture-legacy"]
                    if read_profile(profile) != expected or favorite_file_state(equipment) != favorite_before:
                        raise RuntimeError(f"Root promotion changed unrelated folders or favorites; evidence: {root}")
                    evidence = {"runtime": "Windows native UI", "service": "loopback marketplace fixture", "realm": "cn",
                                "removedFolderIds": [deleted["id"], parent["id"]], "promotedFolderId": deep_id,
                                "directFavoriteAtRoot": "fixture-legacy", "nestedFavoriteKept": FAVORITE_ID,
                                "directContentPromotedOneLevelPerDeletion": True, "canceledDeleteDidNotWrite": True,
                                "coldHierarchyAndMembershipsVerified": True, "globalUnchanged": True,
                                "favoriteFilesUnchanged": True, "marketplaceApiRequests": 0}
                    (root / "market-favorite-folder-delete-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase == "favorites-folder-move":
                    prepared = json.loads((root / "favorite-folder-move-before.json").read_bytes())
                    prepared_folders = prepared["marketFolders"]["cn"]
                    expected_folders = profile_before["marketFolders"]["cn"]
                    moved = next(folder for folder in expected_folders if folder["name"] == "China deep rings")
                    target_id = next(folder["id"] for folder in prepared_folders if folder["name"] == "China transfer")
                    child_id = next(folder["id"] for folder in prepared_folders if folder["name"] == "China inner")
                    target = {"id": target_id, "name": "China transfer", "sortOrder": 1}
                    expected_folders.extend([target, {"id": child_id, "name": "China inner", "parentId": moved["id"], "sortOrder": 0}])
                    memberships = profile_before["marketFolderMemberships"]["cn"]
                    memberships["fixture-legacy"] = child_id
                    if prepared != profile_before or memberships[FAVORITE_ID] != moved["id"]:
                        raise RuntimeError(f"Move fixture changed unexpected data; evidence: {root}")

                    moved["parentId"] = target_id
                    target["sortOrder"] = 0
                    if json.loads(profile.read_bytes()) != profile_before or favorite_file_state(equipment) != favorite_before:
                        raise RuntimeError(f"Directory move changed more than the parent and affected sibling rank; evidence: {root}")
                    evidence = {"runtime": "Windows native UI", "service": "loopback marketplace fixture", "realm": "cn",
                                "movedFolderId": moved["id"], "newParentId": target_id, "childFolderId": child_id,
                                "directFavoriteId": FAVORITE_ID, "nestedFavoriteId": "fixture-legacy",
                                "currentParentSelfAndDescendantDisabled": True, "foreignDestinationNotOffered": True,
                                "canceledMoveDidNotWrite": True, "coldSubtreeAndMembershipsVerified": True,
                                "onlyParentAndAffectedSiblingOrderChanged": True, "globalUnchanged": True,
                                "favoriteFilesUnchanged": True, "marketplaceApiRequests": 0}
                    (root / "market-favorite-folder-move-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase == "favorites-folder-order":
                    prepared = json.loads((root / "favorite-folder-order-before.json").read_bytes())
                    prepared_folders = {folder["name"]: folder for folder in prepared["marketFolders"]["cn"]}
                    expected_folders = profile_before["marketFolders"]["cn"]
                    parent_id = prepared_folders["China transfer"]["id"]
                    expected_folders.extend([
                        {"id": prepared_folders["China spare"]["id"], "name": "China spare", "sortOrder": 1},
                        {"id": prepared_folders["China sibling"]["id"], "name": "China sibling", "parentId": parent_id, "sortOrder": 1},
                    ])
                    if prepared != profile_before:
                        raise RuntimeError(f"Order fixture added unexpected data; evidence: {root}")
                    ranks = {"China spare": 0, "China transfer": 1, "China sibling": 0, "China deep rings": 1}
                    for folder in expected_folders:
                        if folder["name"] in ranks:
                            rank = ranks[folder["name"]]
                            if folder["sortOrder"] != 1 - rank:
                                raise RuntimeError(f"Order fixture had an unexpected starting rank; evidence: {root}")
                            folder["sortOrder"] = rank
                    if json.loads(profile.read_bytes()) != profile_before or favorite_file_state(equipment) != favorite_before:
                        raise RuntimeError(f"Sibling reorder changed more than the four sort orders; evidence: {root}")
                    evidence = {"runtime": "Windows native UI", "service": "loopback marketplace fixture", "realm": "cn",
                                "rootOrder": ["China spare", "China transfer"], "nestedOrder": ["China sibling", "China deep rings"],
                                "draftAndCancelDidNotWrite": True, "invalidMovesAndNonSiblingsNotOffered": True,
                                "coldOrderVerified": True, "onlyFourSortOrdersChanged": True, "hierarchyAndMembershipsUnchanged": True,
                                "globalUnchanged": True, "favoriteFilesUnchanged": True, "marketplaceApiRequests": 0}
                    (root / "market-favorite-folder-order-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase == "favorites-tags":
                    tagged = json.loads((root / "favorite-tags-saved-profile.json").read_bytes())
                    tags = tagged.pop("marketFavoriteTags")
                    if tags != {"cn": {FAVORITE_ID: ["Mana, budget", "Spark"]}} or tagged != profile_before:
                        raise RuntimeError(f"Tag editing changed more than the selected favorite's tags; evidence: {root}")
                    if json.loads(profile.read_bytes()) != profile_before or favorite_file_state(equipment) != favorite_before:
                        raise RuntimeError(f"Tag clearing changed unrelated profile or favorite data; evidence: {root}")
                    evidence = {"runtime": "Windows native UI", "service": "loopback marketplace fixture", "realm": "cn", "listingId": FAVORITE_ID,
                                "folderId": profile_before["marketFolderMemberships"]["cn"][FAVORITE_ID], "marketFavoriteTags": tags,
                                "coldSaveAndClearVerified": True, "cancelInvalidAndUnchangedDidNotWrite": True,
                                "onlyTagsChanged": True, "sameIdGlobalUnchanged": True, "favoriteFilesUnchanged": True, "marketplaceApiRequests": 0}
                    (root / "market-favorite-tags-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase == "favorites-note":
                    saved = json.loads((root / "favorite-notes-saved-profile.json").read_bytes())
                    notes = saved.pop("marketFavoriteNotes")
                    expected_notes = {"cn": {FAVORITE_ID: "Use for Spark.\n  Keep the mana roll."},
                                      "global": {FAVORITE_ID: "Keep this Global ring."}}
                    if notes != expected_notes or saved != profile_before:
                        raise RuntimeError(f"Note editing changed more than the two intended notes; evidence: {root}")
                    if json.loads(profile.read_bytes()) != profile_before or favorite_file_state(equipment) != favorite_before:
                        raise RuntimeError(f"Clearing notes changed unrelated profile or favorite data; evidence: {root}")
                    evidence = {"runtime": "Windows native UI", "service": "loopback marketplace fixture", "listingId": FAVORITE_ID,
                                "marketFavoriteNotes": notes, "coldNotesInOriginalFolders": True, "chinaClearKeptGlobalNote": True,
                                "cancelInvalidAndUnchangedDidNotWrite": True, "onlyNotesChanged": True,
                                "favoriteFilesUnchanged": True, "marketplaceApiRequests": 0}
                    (root / "market-favorite-note-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase == "favorites-archive":
                    archived = json.loads((root / "favorite-archive-saved-profile.json").read_bytes())
                    archive_flags = archived.pop("archivedMarketFavorites")
                    if archive_flags != {"cn": [FAVORITE_ID]} or archived != profile_before:
                        raise RuntimeError(f"Archive changed more than the selected realm's archive flag; evidence: {root}")
                    if json.loads(profile.read_bytes()) != profile_before or favorite_file_state(equipment) != favorite_before:
                        raise RuntimeError(f"Unarchive changed unrelated profile or favorite data; evidence: {root}")
                    evidence = {"runtime": "Windows native UI", "service": "loopback marketplace fixture", "realm": "cn", "listingId": FAVORITE_ID,
                                "folderId": profile_before["marketFolderMemberships"]["cn"][FAVORITE_ID],
                                "archivedAndUnarchivedColdVerified": True, "hiddenByDefaultAndSearchRespected": True,
                                "visibilityToggleDidNotWrite": True, "onlyArchiveFlagChanged": True, "originalProfileRestored": True,
                                "sameIdGlobalUnchanged": True, "favoriteFilesUnchanged": True, "marketplaceApiRequests": 0}
                    (root / "market-favorite-archive-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase in ("favorites-archive-backup", "favorites-tags-backup", "favorites-note-backup"):
                    if favorite_file_state(equipment, profile) != favorite_before:
                        raise RuntimeError(f"Restoring the backup changed original data; evidence: {root}")
                    evidence_path = root / f"market-favorite-{phase.removeprefix('favorites-')}-verification.json"
                    evidence = json.loads(evidence_path.read_bytes())
                    evidence.update({"sourceProfileAndFavoriteFilesUnchanged": True, "marketplaceApiRequests": 0})
                    evidence_path.write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase == "favorites-delete":
                    legacy = equipment / "cn" / f"listing-{sha256(FAVORITE_ID.encode()).hexdigest()}.json"
                    del favorite_before[legacy]
                    del profile_before["marketFolderMemberships"]["cn"][FAVORITE_ID]
                    profile_before["deletedLegacyMarketFavorites"] = {"cn": [FAVORITE_ID]}
                    if json.loads(profile.read_bytes()) != profile_before or favorite_file_state(equipment) != favorite_before:
                        raise RuntimeError(f"Legacy deletion changed more than the selected listing and membership; evidence: {root}")
                    prior_favorites = restored_before["marketFavorites"]
                    kept_favorites = [item for item in prior_favorites if (item["realm"], item["listingId"]) != ("global", FAVORITE_ID)]
                    if len(kept_favorites) != len(prior_favorites) - 1 or set(restored_before["marketFolderMemberships"]["global"]) != {FAVORITE_ID}:
                        raise RuntimeError(f"Restored fixture did not contain exactly the expected listing and membership; evidence: {root}")
                    restored_before["marketFavorites"] = kept_favorites
                    del restored_before["marketFolderMemberships"]["global"]
                    if json.loads(restored_profile.read_bytes()) != restored_before:
                        raise RuntimeError(f"Restored deletion changed more than the selected listing and membership; evidence: {root}")
                    evidence = {"runtime": "Windows native UI", "service": "loopback marketplace fixture", "listingId": FAVORITE_ID,
                                "legacyDeletedRealm": "cn", "restoredDeletedRealm": "global", "legacyFileRemoved": True,
                                "bothColdDeletionsVerified": True, "foldersAndOtherRealmUnchanged": True, "cancelDidNotWrite": True,
                                "onlySelectedMembershipsRemoved": True, "v8BackupExcludesDeletedFavorite": True, "marketplaceApiRequests": 0}
                    (root / "market-favorite-delete-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase == "restart" and server.price_lookups != {"cn": 4, "global": 3}:
                    raise RuntimeError(f"Foreign or invalid input accessed a realm session; evidence: {root}")
                if phase == "live" and server.live_requests != {"cn-search": 1, "cn-socket": 1, "cn-fetch": 1, "cn-background-fetch": 1,
                                                                "global-search": 1, "global-socket": 3, "global-fetch": 1, "global-background-fetch": 1}:
                    raise RuntimeError(f"Unexpected Live request counts: {server.live_requests}; evidence: {root}")
                if phase == "seed":
                    for realm in REALMS:
                        stored = json.loads((snapshots / f"{realm}.json").read_bytes())
                        if stored != {"schemaVersion": 1, "realm": realm, "league": "Fixture + 赛季",
                                      "id": f"chosen-{realm}", "body": search_body(realm)}:
                            raise RuntimeError(f"{realm}: wrong snapshot contents; evidence: {root}")
                if phase == "multi-search-save":
                    if server.search_replays != Counter({f"{realm}-capture-search": 1 for realm in REALMS}):
                        raise RuntimeError(f"Unexpected search requests during save: {server.search_replays}; evidence: {root}")
                    for realm in REALMS:
                        record = {"schemaVersion": 1, "realm": realm, "league": LIBRARY_LEAGUE}
                        expected = {"schemaVersion": 2, "searches": [
                            {**record, "id": "second-shared-id", "body": second_search_body(realm)},
                            {**record, "id": f"chosen-{realm}", "body": search_body(realm)},
                        ]}
                        if json.loads((snapshots / f"{realm}.json").read_bytes()) != expected:
                            raise RuntimeError(f"{realm}: wrong search collection; evidence: {root}")
                if phase == "multi-search-restart":
                    expected = Counter({f"{realm}-{realm}-{kind}-{request}": 1 for realm in REALMS
                                        for kind in ("old", "new") for request in ("search", "fetch")})
                    if server.search_replays != expected or favorite_file_state(snapshots, *before_searches) != before_searches:
                        raise RuntimeError(f"Unexpected replay requests or disk writes: {server.search_replays}; evidence: {root}")
                    evidence = {"runtime": "Windows native UI", "service": "loopback marketplace fixture",
                                "legacyFilesUpgraded": list(REALMS), "searchesPerRealm": 2, "sameIdIsolated": True,
                                "explicitReplays": 4, "searchRequests": 4, "verifiedFetchRequests": 4,
                                "coldReplayFilesUnchanged": True}
                    (root / "market-multi-search-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase in SEARCH_FOLDER_PHASES:
                    paths = [snapshots / f"{realm}.json" for realm in REALMS]
                    states = {realm: json.loads(path.read_bytes()) for realm, path in zip(REALMS, paths)}
                    if server.search_replays or server.live_requests or favorite_file_state(snapshots, profile) != search_folder_profile:
                        raise RuntimeError(f"Grouping made a marketplace request or changed the profile; evidence: {root}")
                    for realm, state in states.items():
                        grouping = state["grouping"]
                        names = [folder["name"] for folder in grouping["folders"]]
                        if state["schemaVersion"] != 3 or state["realm"] != realm or state["searches"] != search_folder_seeds[realm] \
                                or names != ["Shared plans", f"{realm} only"] or grouping["memberships"] != [
                                    {"league": LIBRARY_LEAGUE, "searchId": "second-shared-id", "folderId": grouping["folders"][0]["id"]}]:
                            raise RuntimeError(f"Grouping changed a query, order or other membership in {realm}; evidence: {root}")
                    if states["cn"]["grouping"]["folders"][0]["id"] == states["global"]["grouping"]["folders"][0]["id"]:
                        raise RuntimeError(f"Same-named folders must have independent IDs; evidence: {root}")
                    fingerprints = favorite_file_state(snapshots, *paths)
                    if phase == "search-folders":
                        search_folders_before_restart = fingerprints
                    else:
                        if fingerprints != search_folders_before_restart:
                            raise RuntimeError(f"Opening saved groups rewrote storage; evidence: {root}")
                        evidence = {"runtime": "Windows native UI", "marketplaceApiRequests": 0,
                                    "sourceSchemas": {"cn": 1, "global": 2}, "sameSearchId": "second-shared-id",
                                    "realms": {realm: state["grouping"] for realm, state in states.items()},
                                    "queryBodiesAndOrderUnchanged": True, "coldFilesUnchanged": True,
                                    "fingerprints": {path.name: data for path, data in fingerprints.items()}}
                        (root / "market-search-folders-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase in SEARCH_FOLDER_EDIT_PHASES:
                    states = {path.stem: json.loads(path.read_bytes()) for path in edited_search_paths}
                    stamps = favorite_file_state(snapshots, profile, *edited_search_paths)
                    china_path = edited_search_paths[0]
                    if phase == "search-folder-nest":
                        folders = states["global"]["grouping"]["folders"]
                        if len(folders) != 4:
                            raise RuntimeError(f"Expected two new Global folders; evidence: {root}")
                        child_id, grandchild_id = folders[2]["id"], folders[3]["id"]
                        if len({folder["id"] for folder in folders}) != 4:
                            raise RuntimeError(f"Nested folders reused an ID; evidence: {root}")
                        grouping = folder_edit_expected["global"]["grouping"]
                        grouping["folders"].extend([
                            {"id": child_id, "name": "Wishlist", "parentId": "2" * 32},
                            {"id": grandchild_id, "name": "Existing folder", "parentId": child_id},
                        ])
                        grouping["memberships"].append({"league": LIBRARY_LEAGUE, "searchId": "chosen-global", "folderId": grandchild_id})
                    if states != folder_edit_expected or stamps[profile] != before_folder_edit[profile] \
                            or stamps[china_path] != before_folder_edit[china_path] or server.search_replays or server.live_requests:
                        raise RuntimeError(f"Unexpected folder edit, search writes or requests; evidence: {root}")
                    if not phase.endswith("-restart"):
                        after_folder_edit = stamps
                    else:
                        if stamps != after_folder_edit:
                            raise RuntimeError(f"Cold reopen rewrote a search file; evidence: {root}")
                        evidence = {"runtime": "Windows native UI", "folderId": "2" * 32,
                                    "memberships": states["global"]["grouping"]["memberships"],
                                    "marketplaceApiRequests": 0, "coldFilesUnchanged": True,
                                    "fingerprints": {path.name: {step: {"sha256": files[path][0], "mtimeNs": files[path][1]}
                                                                 for step, files in (("before", before_folder_edit), ("after", after_folder_edit), ("cold", stamps))}
                                                     for path in edited_search_paths}}
                        if phase in SEARCH_FOLDER_DELETE_PHASES:
                            evidence.update({"realmDeletedFrom": "global", "deletedName": "Shared plans", "queryBodiesAndOrderUnchanged": True,
                                             "movedToUnfiled": ["second-shared-id", "grouped-extra"]})
                            result = "market-search-folder-delete-verification.json"
                        elif phase in SEARCH_FOLDER_NEST_PHASES:
                            evidence.pop("folderId")
                            evidence.update({"realmNested": "global", "folders": states["global"]["grouping"]["folders"],
                                             "queryBodiesAndOrderUnchanged": True})
                            result = "market-search-nested-folders-verification.json"
                        elif phase in SEARCH_FOLDER_MOVE_PHASES:
                            evidence.update({"realmMoved": "global", "parentBefore": None, "parentAfter": "b" * 32,
                                             "folders": states["global"]["grouping"]["folders"], "cancelDidNotWrite": True,
                                             "blockedDestinations": ["self", "descendant"], "onlyParentIdChanged": True,
                                             "queryBodiesAndOrderUnchanged": True})
                            result = "market-search-folder-move-verification.json"
                        elif phase in SEARCH_FOLDER_ORDER_PHASES:
                            evidence.update({"realmReordered": "global", "order": {"root": ["Existing folder", "Shared plans"],
                                             "Shared plans": ["Beta", "Alpha"]}, "folders": states["global"]["grouping"]["folders"],
                                             "parentLinksAndMembershipsUnchanged": True, "queryBodiesAndOrderUnchanged": True,
                                             "cancelDidNotWrite": True})
                            result = "market-search-folder-order-verification.json"
                        elif phase in SEARCH_CARD_ORDER_PHASES:
                            evidence.update({"realmReordered": "global", "folder": "Shared plans",
                                             "cardOrders": states["global"]["grouping"]["cardOrders"],
                                             "folderMembershipsUnchanged": True, "queryBodiesAndSaveOrderUnchanged": True,
                                             "cancelDidNotWrite": True})
                            result = "market-search-card-order-verification.json"
                        else:
                            evidence.update({"realmRenamed": "global", "beforeName": "Shared plans", "afterName": "Global favorites", "onlyNameChanged": True})
                            result = "market-search-folder-rename-verification.json"
                        (root / result).write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase == "multi-live":
                    expected = Counter({f"{target}-{step}": 1 for target in MULTI_LIVE_KEYS
                                        for step in ("search", "socket", "multi-shared-fetch", "closed")})
                    expected.update({f"{target}-multi-after-stop-fetch": 1 for target in MULTI_LIVE_KEYS if target != "cn-old"})
                    if server.live_requests != expected or legacy_live_path.read_bytes() != legacy_live_bytes:
                        raise RuntimeError(f"Unexpected Live connections, Fetch or legacy write: {server.live_requests}; evidence: {root}")
                    targets = json.loads(profile.read_bytes())["liveTargets"]
                    records = [{"realm": realm, "league": LIBRARY_LEAGUE, "body": search_body(realm)} for realm in REALMS]
                    records.extend({"realm": realm, "league": LIBRARY_LEAGUE, "body": second_search_body(realm),
                                    "source": {"state": "saved", "league": LIBRARY_LEAGUE, "id": "second-shared-id"}} for realm in REALMS)
                    if len(targets) != 4 or any(entry not in targets for entry in records):
                        raise RuntimeError(f"Wrong persisted Live targets; evidence: {root}")
                if phase == "multi-live-restart":
                    if server.live_requests or profile.read_bytes() != live_before_restart:
                        raise RuntimeError(f"Cold Live targets made requests or changed storage; evidence: {root}")
                    evidence = {"runtime": "Windows native UI", "service": "loopback HTTP and WebSocket", "targetsPerRealm": 2,
                                "searchRequests": 4, "websocketConnections": 4, "sameRealmSameQueryFetches": 7,
                                "verifiedFetchesAfterStoppingOne": 3, "legacyFileUnchanged": True,
                                "legacyProfileTargetPreserved": True, "coldTargetsPaused": 4, "coldRequests": 0}
                    (root / "market-multi-live-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase in ("restart", "after-clear"):
                    for realm in REALMS:
                        if phase == "restart" and (server.favorite_fetches.get((realm, FAVORITE_ID)) != 2
                                                   or server.favorite_fetches.get((realm, "wrong-fetch-id")) != 1):
                            raise RuntimeError(f"{realm}: wrong Fetch count; evidence: {root}")
                        directory = equipment / realm
                        files = list(directory.glob("listing-*.json"))
                        expected_count = 2 if phase == "after-clear" and realm == "cn" else 1
                        if len(files) != expected_count:
                            raise RuntimeError(f"{realm}: unexpected favorite count; evidence: {root}")
                        raw = (directory / f"listing-{sha256(FAVORITE_ID.encode()).hexdigest()}.json").read_bytes()
                        source = json.loads(raw)
                        resolved = realm == "global"
                        expected = {"schemaVersion": 1, "kind": "market-favorite", "resolution": "normalized" if resolved else "unresolved",
                                    "realm": realm, "listingId": FAVORITE_ID, "queryId": f"restored-{realm}",
                                    "leagueId": "Fixture + 赛季", "sourceUrl": f"http://localhost:{server.server_port}/{realm}/trade2/search/poe2/{LEAGUE}/restored-{realm}",
                                    "snapshot": {"id": FAVORITE_ID, "itemLeague": "Fixture + 赛季", "name": f"Verified {realm} item",
                                                 "baseType": "Amethyst Ring", "rarity": "Rare", "itemLevel": 75, "implicitMods": [],
                                                 "explicitMods": [favorite_mod(realm)], "price": {"amount": 3, "currency": "exalted"},
                                                 "evidence": {"quality": None, "corrupted": False, "identified": True, "complete": True}}}
                        timestamp = source.pop("capturedAtMs")
                        if resolved:
                            canonical = source.pop("item")
                            want_raw = "Rarity: RARE\nVerified global item\nAmethyst Ring\nItem Level: 75\nLevelReq: 20\nImplicits: 0\n+20 to maximum Mana"
                            pob = json.loads((ROOT / "../../pob-runtime.lock.json").read_bytes())["pob"]["version"]
                            game = json.loads((ROOT / "../../public/pob-lua/manifest.json").read_bytes())["version"]
                            if canonical != {"format": "pob2-item", "raw": want_raw, "fingerprint": sha256(want_raw.encode()).hexdigest(),
                                             "pobVersion": pob, "gameDataVersion": game}:
                                raise RuntimeError(f"{realm}: invalid canonical PoB result; evidence: {root}")
                        if source != expected or timestamp <= 0:
                            raise RuntimeError(f"{realm}: unverified metadata or wrong favorite contents; evidence: {root}")
                if phase == "restart":
                    if server.localized_affix_query is None or not (root / "restart-cn-affix-fetch.ok").exists():
                        raise RuntimeError(f"Missing localized quote evidence; evidence: {root}")
                    evidence = {"runtime": "Windows native UI", "service": "loopback official market fixture",
                                "realm": "cn", "league": PRICE_LEAGUES["cn"], "search": server.localized_affix_query,
                                "reviewOmitted": 2, "unknownOnlyCannotSubmit": True, "foreignLeagueRejected": True,
                                "verifiedPrices": [31, 32], "currency": "chaos"}
                    (root / "localized-affix-verification.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
                if phase == "price-affix-bounds":
                    if set(server.price_affix_queries) != set(REALMS) or server.price_affix_fetches != Counter(dict.fromkeys(REALMS, 1)):
                        raise RuntimeError(f"Expected one Search and one Fetch per realm; evidence: {root}")
                    evidence = {realm: {"league": PRICE_LEAGUES[realm], "electronStats": server.price_affix_reference[realm]["stats"],
                                        "nativeSearch": server.price_affix_queries[realm], "fetches": server.price_affix_fetches[realm]}
                                for realm in REALMS}
                    (root / "price-affix-bounds-verification.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
                if phase == PRICE_DELIRIUM_SOURCE_PHASE:
                    if server.price_detail_requests or server.price_affix_queries or favorite_file_state(equipment, profile) != price_profile_before:
                        raise RuntimeError(f"An unbound Delirium review caused requests or writes; evidence: {root}")
                    evidence = {"runtime": "Windows native UI / WebView2", "source": "isolated localhost fixtures",
                                "profileAndEquipmentUnchanged": True, "searchRequests": 0, "fetchRequests": 0,
                                "realms": {realm: {**sample, "reviewOmitted": 1, "canSubmit": False}
                                           for realm, sample in server.price_affix_reference.items()}}
                    (root / f"{phase}-verification.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
                elif phase in PRICE_REVIEW_STEPS:
                    steps = PRICE_REVIEW_STEPS[phase]
                    catalogs = ("leagues", "items", "stats")
                    expected = Counter({(realm, step, kind): 1 for realm in REALMS for step in steps
                                        for kind in ((*catalogs, "search", "fetch") if step in ("default", "reviewed")
                                                     else catalogs[:2] if step == "missing-base" else catalogs)})
                    if server.price_detail_requests != expected or set(server.price_affix_queries) != {
                        (realm, step) for realm, step, kind in expected if kind == "search"
                    }:
                        raise RuntimeError(f"Unexpected {phase} traffic: {server.price_detail_requests}; evidence: {root}")
                    if favorite_file_state(equipment, profile) != price_profile_before:
                        raise RuntimeError(f"Reviewing affixes changed persisted equipment or settings; evidence: {root}")
                    evidence = {"runtime": "Windows native UI / WebView2", "source": "isolated localhost fixtures",
                                "ambiguousReviewRequests": 0, "unknownReviewRequests": 0, "profileAndEquipmentUnchanged": True,
                                "realms": {realm: {"league": sample["league"], "locale": sample["locale"],
                                                   "lines": sample["lines"],
                                                   "ambiguousStatIds": sample["ambiguousIds"], "price": sample["price"],
                                                   "electron": sample["query"], "nativeSearch": server.price_affix_queries[realm, "reviewed"],
                                                   "requests": {f"{step}/{kind}": count for (scope, step, kind), count in expected.items() if scope == realm}}
                                           for realm, sample in server.price_affix_reference.items()}}
                    for realm, sample in server.price_affix_reference.items():
                        details = evidence["realms"][realm]
                        if "sameTextAlternatives" in sample:
                            details["missingStatAlternatives"] = sample["sameTextAlternatives"]
                        if phase in PRICE_DURATION_PHASES:
                            details["missingStatAlternatives"] = [sample["oppositeStat"]]
                        if phase in (*PRICE_CHARM_SLOT_PHASES, *PRICE_MANA_ON_KILL_PHASES):
                            details["missingStatAlternatives"] = sample.get("alternateStats") or sample["otherSlotStats"]
                        if phase == PRICE_JEWEL_MANA_RECOVERY_PHASE:
                            details["rejectedFetchBase"] = sample["wrongFetchBase"]
                        if phase == PRICE_DELIRIUM_TABLET_PHASE:
                            details.update({"base": sample["base"], "raw": sample["raw"],
                                            "rejectedFetchBase": sample["wrongFetchBase"],
                                            "missingBaseContainsNamedUnique": sample["namedUnique"],
                                            "missingStatAlternatives": sample["alternateStats"] + sample["sameTextAlternatives"],
                                            "fetch": {step: server.delirium_tablet_fetches[realm, step]
                                                      for step in ("default", "reviewed")}})
                        if phase in PRICE_OPTION_PHASES:
                            details.update({key: sample[key] for key in ("baseStatId", "optionId", "statId", "ambiguousLine")})
                        else:
                            details["observed"] = sample["observed"]
                        if phase == PRICE_LEGACY_PHASE:
                            details["optionStats"] = {step: server.legacy_option_stats[realm, step] for step in steps}
                    if phase in (*PRICE_OPTION_PHASES, PRICE_GEMINI_SURGE_PHASE, *PRICE_ONE_LINE_ROLL_PHASES):
                        evidence["wrongSourceReviewRequests"] = 0
                    if phase == PRICE_CORRUPTED_BLOOD_PHASE:
                        evidence["unsupportedReviewRequests"] = 0
                    if phase in (PRICE_GEMINI_SURGE_PHASE, *PRICE_LOCAL_WEAPON_DAMAGE_PHASES, *PRICE_POISON_PHASES,
                                  *PRICE_DURATION_PHASES, *PRICE_CHARM_SLOT_PHASES, PRICE_EXPERIENCE_GAIN_PHASE,
                                  *PRICE_MANA_ON_KILL_PHASES, PRICE_DELIRIUM_TABLET_PHASE):
                        evidence["wrongItemReviewRequests"] = 0
                    if phase == PRICE_GEMINI_SURGE_PHASE:
                        for realm, sample in server.price_affix_reference.items():
                            evidence["realms"][realm].update({"statId": sample["statId"], "statText": sample["statText"]})
                    if phase in PRICE_ONE_LINE_ROLL_PHASES:
                        evidence["duplicateReviewRequests"] = 0
                        for realm, sample in server.price_affix_reference.items():
                            evidence["realms"][realm].update({"statId": sample["statId"], "statText": sample["statText"]})
                    if phase in PRICE_SAME_TEXT_IMPLICIT_PHASES:
                        evidence.update({"implicitOnlyReviewRequests": 0, "implicitStillInStatsWhenExplicitMissing": True})
                        if phase == PRICE_ATTACK_FIRE_PHASE:
                            evidence["implicitOmittedInMixedReview"] = True
                        for realm, sample in server.price_affix_reference.items():
                            evidence["realms"][realm].update({"implicitStatId": sample["implicitId"], "implicitLine": sample["implicitLine"]})
                    if phase == PRICE_BELT_CHARM_SLOTS_PHASE:
                        evidence.update({"implicitOnlyReviewRequests": 0, "implicitOmittedInMixedReview": True})
                    if phase in PRICE_SCOPED_ROLL_PHASES:
                        for realm, sample in server.price_affix_reference.items():
                            same_text = sample.get("fracturedStat") or sample["runeStat"]
                            evidence["realms"][realm]["missingStatAlternatives"] = [sample["attackStat"], same_text]
                    if phase in PRICE_LOCAL_SINGLE_ROLL_PHASES:
                        for realm, sample in server.price_affix_reference.items():
                            evidence["realms"][realm]["globalControlReviewed"] = sample["globalControl"]
                    if phase in (PRICE_CORRUPTED_BLOOD_PHASE, PRICE_GEMINI_SURGE_PHASE, *PRICE_ONE_LINE_ROLL_PHASES):
                        for realm, sample in server.price_affix_reference.items():
                            evidence["realms"][realm].update({"observedValues": sample["currentValues"], "rangeUnit": sample["unit"],
                                                             "electronDefault": sample["defaultQuery"],
                                                             "nativeDefault": server.price_affix_queries[realm, "default"]})
                    (root / f"{phase}-verification.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
                if phase in PRICE_FILTER_PHASES:
                    steps = PRICE_FILTER_PHASES[phase]
                    expected = Counter({f"{realm}:{step}": 1 for realm in REALMS for step in steps})
                    if set(server.price_affix_queries) != set(expected) or server.price_affix_fetches != expected:
                        raise RuntimeError(f"Expected one Search and Fetch per realm and filter step; evidence: {root}")
                    evidence = {realm: {"league": PRICE_LEAGUES[realm], "steps": {
                        step: {"electron": server.price_affix_reference[realm]["queries"][step],
                               "nativeSearch": server.price_affix_queries[f"{realm}:{step}"],
                               "fetches": server.price_affix_fetches[f"{realm}:{step}"]}
                        for step in steps}} for realm in REALMS}
                    (root / f"{phase}-verification.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
                if phase == PRICE_DETAILS_PHASE:
                    expected = Counter({(realm, request): 1 for realm in REALMS for request in ("search", "fetch")})
                    if server.price_detail_requests != expected:
                        raise RuntimeError(f"Expected one Search and one Fetch per realm, including all detail selections; evidence: {root}")
                    evidence = {realm: {"league": PRICE_LEAGUES[realm], "base": LOCALIZED_PRICE_BASES[realm],
                                        "selectedIds": list(PRICE_IDS[:2]),
                                        "rejectedIds": [*PRICE_DETAIL_IDS[2:-1], "unexpected-id"], "quoteOnlyId": "no-league",
                                        "requests": {kind: server.price_detail_requests[realm, kind] for kind in ("search", "fetch")}}
                                for realm in REALMS}
                    (root / f"{phase}-verification.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
                if phase == PRICE_FAVORITE_PHASE:
                    kinds = ("search", "fetch", "wrong-league", "wrong-realm", "save")
                    expected = Counter({(realm, kind): 1 for realm in REALMS for kind in kinds})
                    if server.price_detail_requests != expected:
                        raise RuntimeError(f"Unexpected price or favorite requests: {server.price_detail_requests}; evidence: {root}")
                    listing_id = PRICE_IDS[1]
                    name = f"listing-{sha256(listing_id.encode()).hexdigest()}.json"
                    files = {realm: equipment / realm / name for realm in REALMS}
                    if set(equipment.glob("*/listing-*.json")) != set(files.values()):
                        raise RuntimeError(f"Expected exactly the selected ID in each realm; evidence: {root}")
                    evidence = {}
                    for realm, path in files.items():
                        raw = path.read_bytes()
                        source = json.loads(raw)
                        snapshot = source["snapshot"]
                        league = PRICE_LEAGUES[realm]
                        query = f"price-{realm}"
                        expected_url = f"http://localhost:{server.server_port}/{realm}/trade2/search/poe2/{league.replace(' ', '%20')}/{query}"
                        price = {"amount": 8, "currency": "exalted"} if realm == "global" else {"amount": 12, "currency": "chaos"}
                        if (source["kind"], source["realm"], source["listingId"], source["queryId"], source["leagueId"], source["sourceUrl"]) != (
                            "market-favorite", realm, listing_id, query, league, expected_url
                        ) or (snapshot["id"], snapshot["itemLeague"], snapshot["name"], snapshot["baseType"], snapshot["price"]) != (
                            listing_id, league, f"{realm} fixture item 2", LOCALIZED_PRICE_BASES[realm], price
                        ) or b"fixture-seller" in raw or b"fixture-whisper" in raw:
                            raise RuntimeError(f"{realm}: wrong or unverified saved source; evidence: {root}")
                        evidence[realm] = {"listingId": listing_id, "league": league, "query": query, "price": price,
                                           "file": str(path.relative_to(root)), "sha256": sha256(raw).hexdigest(),
                                           "resolution": source["resolution"],
                                           "requests": {kind: server.price_detail_requests[realm, kind] for kind in kinds}}
                    (root / f"{phase}-verification.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
                if phase == PRICE_OPEN_PHASE:
                    kinds = {"start": 2, "open-stale-search": 1, "open-stale-fetch": 1,
                             "open-fresh-search": 1, "open-fresh-fetch": 1, "navigate": 1}
                    expected = Counter({(realm, kind): count for realm in REALMS for kind, count in kinds.items()})
                    if server.price_detail_requests != expected or set(server.listing_open_routes) != set(REALMS):
                        raise RuntimeError(f"Unexpected native price navigation: {server.price_detail_requests}; evidence: {root}")
                    evidence = {realm: {"listingId": PRICE_IDS[1], "league": PRICE_OPEN_LEAGUES[realm],
                                        "rejectedSearchId": f"open-stale-{realm}", "openedSearchId": f"open-fresh-{realm}",
                                        "requestedPath": server.listing_open_routes[realm],
                                        "requests": {kind: server.price_detail_requests[realm, kind] for kind in kinds}}
                                for realm in REALMS}
                    (root / f"{phase}-verification.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
                if phase == PRICE_VISIT_PHASE:
                    kinds = ("search", "fetch", "wrong-realm", "verified", "hideout")
                    expected = Counter({(realm, kind): 1 for realm in REALMS for kind in kinds})
                    if server.price_detail_requests != expected:
                        raise RuntimeError(f"Unexpected price visit requests: {server.price_detail_requests}; evidence: {root}")
                    evidence = {"runtime": "Windows native UI", "source": "loopback marketplace fixture",
                                "sameListingIdInBothRealms": PRICE_IDS[1], "wrongRealmRejected": True,
                                "duplicateVisitBlocked": True, "usedFreshTokenOnly": True, "buildAndEquipmentUnchanged": True,
                                "requests": {realm: {kind: server.price_detail_requests[realm, kind] for kind in kinds} for realm in REALMS}}
                    (root / f"{phase}-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                if phase == PRICE_UNIQUE_PHASE:
                    cases = server.unique_price_reference
                    expected = Counter({(key, "quote", kind): 1 for key in cases for kind in ("leagues", "items", "search", "fetch")})
                    expected["global-en", "quote", "stats"] = 1
                    expected["global-en", "quote-fresh", "stats"] = 1
                    for key in ("global-en", "cn-zh"):
                        expected.update({(key, "quote-fresh", kind): 1 for kind in ("leagues", "items", "search", "fetch")})
                        expected.update({(key, "catalog-mismatch", kind): 1 for kind in ("leagues", "items")})
                        expected.update({(key, step, "recheck"): 1 for step in ("favorite-wrong-name", "favorite", "visit-wrong-name", "visit")})
                        expected[key, "visit", "hideout"] = 1
                    if server.unique_price_requests != expected or set(server.unique_price_queries) != {
                        (key, step) for key, step, kind in expected if kind == "search"
                    }:
                        raise RuntimeError(f"Unexpected unique query or recheck counts: {server.unique_price_requests}; evidence: {root}")
                    filename = f"listing-{sha256(PRICE_UNIQUE_ID.encode()).hexdigest()}.json"
                    files = {realm: equipment / realm / filename for realm in REALMS}
                    fingerprints = favorite_file_state(equipment, profile)
                    if set(fingerprints) != {profile, *files.values()}:
                        raise RuntimeError(f"Only two verified favorites should be written; evidence: {root}")
                    if fingerprints[profile] != price_profile_before[profile]:
                        raise RuntimeError(f"The build library fingerprint changed during price checks; evidence: {root}")
                    saved = {}
                    for key in ("global-en", "cn-zh"):
                        sample = cases[key]
                        realm = sample["realm"]
                        raw = files[realm].read_bytes()
                        source = json.loads(raw)
                        snapshot = source["snapshot"]
                        identity = (sample["name"], sample["base"], sample["league"], {"amount": sample["amount"], "currency": sample["currency"]})
                        if (source["realm"], source["queryId"], source["listingId"]) != (realm, f"unique-{key}", PRICE_UNIQUE_ID) \
                                or (snapshot["name"], snapshot["baseType"], snapshot["itemLeague"], snapshot["price"]) != identity \
                                or snapshot["rarity"] != "Unique" or b"hideout_token" in raw:
                            raise RuntimeError(f"Wrong saved unique identity or scope; evidence: {root}")
                        saved[realm] = {"name": snapshot["name"], "base": snapshot["baseType"], "league": snapshot["itemLeague"],
                                        "queryId": source["queryId"], "listingId": PRICE_UNIQUE_ID, "price": snapshot["price"],
                                        "resolution": source["resolution"], "sha256": fingerprints[files[realm]][0]}
                    evidence = {"runtime": "Windows native UI with isolated WebView2 sessions", "source": "localhost fixture",
                                "acceptedListingId": PRICE_UNIQUE_ID, "rejectedFetchRowsPerCase": PRICE_UNIQUE_FAULTS,
                                "buildLibraryUnchanged": True, "savedFavorites": saved, "queries": {
                                    key: {"locale": sample["locale"], "realm": sample["realm"], "league": sample["league"],
                                          "electron": sample["query"], "nativeSearches": {
                                              step: body for (case, step), body in server.unique_price_queries.items() if case == key},
                                          "requests": {f"{step}/{kind}": count for (case, step, kind), count in expected.items() if case == key}}
                                    for key, sample in cases.items()}}
                    (root / f"{phase}-verification.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
                if phase in (PRICE_FOIL_PHASE, PRICE_FOIL_POB_PHASE):
                    cases = server.unique_price_reference
                    cold = phase == PRICE_FOIL_POB_PHASE
                    rechecks = ("reject-favorite", "favorite") if cold else PRICE_FOIL_RECHECKS
                    expected = Counter({(key, "quote", kind): 1 for key in cases for kind in ("leagues", "items", "search", "fetch")})
                    expected.update({(key, step, "recheck"): 1 for key in cases for step in rechecks})
                    if not cold:
                        expected.update({(key, "visit", "hideout"): 1 for key in cases})
                    expected.update({(key, "quote", "stats"): 1 for key, sample in cases.items() if sample["review"]})
                    if server.unique_price_requests != expected or set(server.unique_price_queries) != set(cases):
                        raise RuntimeError(f"Unexpected foil quote/recheck requests: {server.unique_price_requests}; evidence: {root}")
                    fingerprints = favorite_file_state(equipment, profile)
                    written = set()
                    evidence = {"runtime": "Windows native UI / WebView2", "source": "isolated localhost fixtures",
                                "rejectedRows": ["same-name/base opposite rarity", "malformed foil metadata"], "cases": {}}
                    for key, sample in cases.items():
                        foil = sample["rarity"] == "uniquefoil"
                        label = "Foil Unique" if foil else "Unique"
                        version = "foil" if foil else "ordinary"
                        ids = [f"{version}-first", f"{version}-second"]
                        realm = sample["realm"]
                        path = equipment / realm / f"listing-{sha256(ids[0].encode()).hexdigest()}.json"
                        raw = path.read_bytes()
                        source = json.loads(raw)
                        snapshot = source["snapshot"]
                        identity = (sample["name"], sample["base"], sample["league"], label)
                        price = {"amount": sample["amount"], "currency": sample["currency"]}
                        scope = (realm, f"price-{key}", ids[0])
                        if (source["realm"], source["queryId"], source["listingId"]) != scope \
                                or (snapshot["name"], snapshot["baseType"], snapshot["itemLeague"], snapshot["rarity"]) != identity \
                                or snapshot["price"] != price \
                                or (foil and (source["resolution"] != "normalized" or not source["item"]["raw"].startswith("Rarity: RELIC\n"))) \
                                or b"hideout_token" in raw or b"fixture." in raw:
                            raise RuntimeError(f"Favorite lost or mixed the {key} listing version; evidence: {root}")
                        written.add(path)
                        evidence["cases"][key] = {"locale": sample["locale"], "realm": realm, "league": sample["league"],
                                                  "electron": sample["query"], "nativeSearch": server.unique_price_queries[key],
                                                  "acceptedListingIds": ids, "savedListingId": source["listingId"],
                                                  "savedRarity": snapshot["rarity"], "savedResolution": source["resolution"],
                                                  "savedPrice": price, "savedSha256": fingerprints[path][0],
                                                  "requests": {f"{step}/{kind}": count for (case, step, kind), count in expected.items() if case == key}}
                        if cold:
                            item, expected_item = source["item"], sample["itemFields"]
                            variant = {"foilVariation": 0, "frameTypeId": "Unique"} if realm == "global" else {"frameType": 3, "isRelic": True}
                            if item["raw"] != sample["canonicalRaw"] or item["fingerprint"] != sha256(item["raw"].encode()).hexdigest() \
                                    or snapshot["foil"] != variant or snapshot["itemLevel"] != expected_item["ilvl"] \
                                    or snapshot["implicitMods"] != expected_item["implicitMods"] or snapshot["explicitMods"] != expected_item["explicitMods"] \
                                    or snapshot["evidence"]["corrupted"] != expected_item["corrupted"]:
                                raise RuntimeError(f"Foil PoB conversion did not preserve the {realm} listing; evidence: {root}")
                            evidence["cases"][key].update({"pobItem": item, "snapshot": snapshot})
                        else:
                            evidence["cases"][key]["visitedListingId"] = ids[1]
                    unchanged = set(price_profile_before) - written
                    if set(fingerprints) != set(price_profile_before) | written or any(fingerprints[p] != price_profile_before[p] for p in unchanged):
                        raise RuntimeError(f"Unexpected storage changes outside the selected favorites; evidence: {root}")
                    if cold:
                        if not (root / f"{phase}.cold").is_file():
                            raise RuntimeError(f"Missing foil favorite cold-start evidence: {root}")
                        evidence.update({"legacyChinaFoilUpgraded": True, "ordinaryFavoritesUnchanged": 2,
                                         "coldBrowserInstances": 0, "coldMarketRequests": 0, "coldFilesUnchanged": True})
                    evidence["buildLibraryUnchanged"] = True
                    (root / f"{phase}-verification.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
                if phase in FIND_BETTER_PHASES:
                    expected = Counter({(realm, request): 1 for realm in REALMS for request in ("search-leagues", "search", "fetch")})
                    expected["global", "reject-leagues"] = 1
                    if phase == FIND_BETTER_COMPARISON_PHASE:
                        expected.update({("global", request): 1 for request in ("late-leagues", "late-search", "late-fetch")})
                    if phase == FIND_BETTER_PAGES_PHASE:
                        expected.update({(realm, "page-two"): 1 for realm in REALMS})
                        expected.update({("global", request): 1 for request in ("page-fault", "fresh-leagues", "fresh-search", "fresh-fetch", "fresh-page-two")})
                    if phase == FIND_BETTER_DETAILS_PHASE:
                        expected.update({(realm, "page-two"): 1 for realm in REALMS})
                    if phase in FIND_BETTER_THRESHOLD_PHASES:
                        for realm, attempts in (("global", 2), ("cn", 5)):
                            del expected[realm, "search"]
                            expected[realm, "threshold-search"] = attempts
                            expected[realm, "page-two"] = 1
                        expected.update({("cn", kind): 1 for kind in ("weight-probe", "page-two-fallback")})
                    if phase == FIND_BETTER_VISIT_PHASE:
                        expected.update({(realm, kind): 1 for realm in REALMS for kind in ("wrong-realm", "verified", "hideout")})
                    if phase == FIND_BETTER_OPEN_PHASE:
                        expected.update({(realm, kind): 1 for realm in REALMS for kind in ("reload", "fresh-leagues", "fresh-search", "fresh-fetch", "navigate")})
                    if phase == FIND_BETTER_FAVORITE_PHASES[0]:
                        expected.update({(realm, f"favorite-{step}"): 1 for realm in REALMS for step in FIND_BETTER_FAVORITE_STEPS})
                    if (server.find_better_requests != expected
                        or ordered_weighted_query(server.find_better_queries["cn"]) == ordered_weighted_query(server.find_better_queries["global"])):
                        raise RuntimeError(f"Wrong weighted queries or request counts: {server.find_better_requests}; evidence: {root}")
                    evidence = {realm: {"league": PRICE_LEAGUES[realm],
                                        "reference": json.loads((root / f"find-better-{realm}-reference.json").read_bytes()),
                                        "observedSearch": server.find_better_queries[realm],
                                        "requests": {kind: count for (key, kind), count in expected.items() if key == realm}}
                                for realm in REALMS}
                    if phase in (FIND_BETTER_PAGES_PHASE, FIND_BETTER_THRESHOLD_PHASE):
                        for realm in REALMS:
                            evidence[realm]["pageFetches"] = [record for record in server.find_better_page_fetches if record["realm"] == realm]
                    if phase == FIND_BETTER_DETAILS_PHASE:
                        evidence = {"runtime": "Windows native UI", "source": "loopback marketplace fixture",
                                    "selectedCandidateDetailsVerified": True, "oldDetailsClosedOnPageChange": True,
                                    "cachedPageDetailsVerified": True, "extraDetailRequests": 0, "buildAndEquipmentUnchanged": True,
                                    "realms": {realm: {"league": PRICE_LEAGUES[realm], "requests": evidence[realm]["requests"],
                                        "selectedDetails": [{"page": 1, "id": FIND_BETTER_PAGE_ONE[1], "name": f"{realm} weighted alternate"},
                                                            {"page": 2, "id": FIND_BETTER_PAGE_TWO[0], "name": f"{realm} weighted later"},
                                                            {"page": 1, "id": FIND_BETTER_PAGE_ONE[0], "name": f"{realm} weighted first"}]}
                                               for realm in REALMS}}
                    if phase == FIND_BETTER_THRESHOLD_PHASE:
                        for realm in REALMS:
                            evidence[realm]["thresholds"] = [record for record in server.find_better_thresholds if record["realm"] == realm]
                    if phase == FIND_BETTER_VISIT_PHASE:
                        realms = {realm: {"league": PRICE_LEAGUES[realm], "requests": evidence[realm]["requests"],
                                          "rechecks": [record for record in server.find_better_page_fetches
                                                       if record["realm"] == realm and record["step"] in ("wrong-realm", "verified")]}
                                  for realm in REALMS}
                        evidence = {"runtime": "Windows native UI", "source": "loopback marketplace fixture",
                                    "wrongRealmRejected": True, "duplicateVisitBlocked": True,
                                    "usedFreshTokenOnly": True, "buildXmlAndProfileUnchanged": True, "realms": realms}
                    if phase == FIND_BETTER_OPEN_PHASE:
                        if set(server.listing_open_routes) != set(REALMS):
                            raise RuntimeError(f"Missing original result navigation: {root}")
                        evidence = {"runtime": "Windows native UI", "source": "loopback marketplace fixture",
                                    "staleCandidateRejectedAfterReload": True, "nativePanelClosedAfterNavigation": True,
                                    "buildAndEquipmentUnchanged": True, "realms": {
                                        realm: {"listingId": "candidate-second", "league": PRICE_OPEN_LEAGUES[realm],
                                                "rejectedSearchId": f"weighted-{realm}", "openedSearchId": f"weighted-{realm}-fresh",
                                                "resultPath": server.listing_open_routes[realm], "requests": evidence[realm]["requests"]}
                                        for realm in REALMS}}
                    if phase == FIND_BETTER_FAVORITE_PHASES[0]:
                        listing_id = "candidate-second"
                        filename = f"listing-{sha256(listing_id.encode()).hexdigest()}.json"
                        weighted_favorite_state = favorite_file_state(equipment, profile)
                        paths = {realm: equipment / realm / filename for realm in REALMS}
                        if set(weighted_favorite_state) != {profile, *paths.values()}:
                            raise RuntimeError(f"Unexpected favorites saved to the isolated library: {root}")
                        saved = {}
                        for realm, path in paths.items():
                            record = json.loads(path.read_bytes())
                            route = f"/{realm}/trade2/search/poe2/{url_quote(PRICE_LEAGUES[realm], safe='')}/weighted-{realm}"
                            snapshot = record["snapshot"]
                            if (record["listingId"], record["realm"], record["queryId"], record["leagueId"], record["resolution"],
                                    urlsplit(record["sourceUrl"]).path, snapshot["id"], snapshot["name"], snapshot["price"]) != (
                                    listing_id, realm, f"weighted-{realm}", PRICE_LEAGUES[realm], "normalized", route,
                                    listing_id, f"Saved {realm} second candidate",
                                    {"amount": 31 if realm == "cn" else 22, "currency": "chaos" if realm == "cn" else "exalted"}):
                                raise RuntimeError(f"Unexpected saved favorite for {realm}: {root}")
                            if f"+{83 if realm == 'cn' else 71} to maximum Mana" not in record["item"]["raw"]:
                                raise RuntimeError(f"Favorite did not preserve verified PoB text for {realm}: {root}")
                            saved[realm] = {"listingId": listing_id, "league": record["leagueId"], "queryId": record["queryId"],
                                            "sourceRoute": route, "resolution": record["resolution"], "name": snapshot["name"],
                                            "price": snapshot["price"], "fileSha256": weighted_favorite_state[path][0],
                                            "requests": evidence[realm]["requests"]}
                    else:
                        (root / f"{phase}-verification.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
                if phase == FIND_BETTER_FAVORITE_PHASES[1]:
                    if favorite_file_state(equipment, profile) != weighted_favorite_state:
                        raise RuntimeError(f"Cold favorite reads changed files: {root}")
                    evidence = {"runtime": "Windows native UI", "source": "loopback marketplace fixture",
                                "onlySelectedCandidateSaved": True, "sameListingIdIsolatedByRealm": True,
                                "invalidRechecksRejectedWithoutWrite": list(FIND_BETTER_FAVORITE_STEPS[:-1]),
                                "buildXmlAndProfileUnchanged": True, "coldWorkbenchRead": True, "coldLibraryUnchanged": True,
                                "coldMarketplaceRequests": 0, "realms": saved}
                    (root / f"{FIND_BETTER_FAVORITE_PHASES[0]}-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
                print(f"PASS {phase}: {summary}", flush=True)
        finally:
            server.shutdown()
    print(f"Market smoke evidence: {root}", flush=True)


if __name__ == "__main__":
    main()
