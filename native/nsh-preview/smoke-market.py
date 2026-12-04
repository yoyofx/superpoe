"""Exercise the integrated NSH marketplace via native UI Automation and loopback only."""

import argparse
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from collections import Counter
from hashlib import sha1, sha256
from base64 import b64encode, urlsafe_b64encode
from gzip import compress
import json
from pathlib import Path
from socket import SHUT_RDWR
import subprocess
import struct
import tempfile
from threading import Lock, Thread
from time import monotonic, sleep
from urllib.parse import parse_qs, urlsplit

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


def favorite_mod(realm):
    return "+20 to maximum Mana" if realm == "global" else "Fixture modifier PoB must not treat as supported"


def search_body(realm):
    return {"query": {"name": f"chosen-{realm}"}, "sort": {"price": "asc"}}


SEARCH_RESTORE_PHASES = ("electron-search-restore", "nsh-search-backup")


def restored_search_body(phase, realm, mode):
    local_realm = "cn" if phase == "electron-search-restore" else "global"
    use_local = (mode == "conflict" and realm == local_realm) or (phase == "nsh-search-backup" and realm == "cn")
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

    def library_price(self, realm):
        return self.server.phase == "after-clear" and realm == "global"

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

    def do_POST(self):
        realm = self.path.split("/")[1]
        if self.server.phase in SEARCH_RESTORE_PHASES:
            marker = self.server.root / "search-replay-mode.txt"
            mode = marker.read_text(encoding="ascii").strip() if marker.exists() else ""
            if not self.market_assert(mode in ("fresh", "conflict") and realm in REALMS
                                      and self.path == f"/{realm}/api/trade2/search/poe2/{LEAGUE}",
                                      f"{realm}-explicit-replay"):
                self.send_error(400)
                return
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            if not self.market_assert(body == restored_search_body(self.server.phase, realm, mode) and not self.realm_cookie(), f"{mode}-{realm}-search"):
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
        if realm in REALMS and self.path == f"/{realm}/api/trade2/search/poe2/{LEAGUE if from_library else PRICE_LEAGUES[realm].replace(' ', '%20')}":
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            with_affixes = bool(body.get("query", {}).get("stats"))
            base = PRICE_BASES[realm] if from_library or (with_affixes and realm == "global") else LOCALIZED_PRICE_BASES[realm]
            expected = {"query": {"status": {"option": "securable"}, "type": base, "stats": [],
                                  "filters": {"type_filters": {"disabled": False, "filters": {"rarity": {"option": "rare"}}},
                                              "trade_filters": {"disabled": False, "filters": {"sale_type": {"option": "priced"}}}}},
                        "sort": {"price": "asc"}}
            if with_affixes:
                expected["query"]["stats"] = [{"type": "and", "filters": [{"id": MANA_STAT, "value": {"min": 176 if realm == "cn" else 20}}]}]
            prefix = "library-price" if from_library else "affix" if with_affixes else "price"
            valid = (from_library or self.server.phase == "restart") and self.realm_cookie() == realm and body == expected
            if not self.market_assert(valid and (not with_affixes or not from_library),
                                      f"{realm}-{prefix}-search"):
                self.send_error(400)
                return
            if realm == "cn" and with_affixes:
                self.server.localized_affix_query = body
            self.reply(json.dumps({"id": f"{prefix}-{realm}", "total": 5, "result": PRICE_IDS}))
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
        accept = b64encode(sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
        self.protocol_version = "HTTP/1.1"
        self.close_connection = True
        self.send_response(101)
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", accept)
        self.end_headers()
        def send(*payloads):
            for payload in payloads:
                data = json.dumps(payload).encode()
                self.wfile.write(bytes((0x81, len(data))) + data)
            self.wfile.flush()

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
        if server.phase in SEARCH_RESTORE_PHASES:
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
        price_league = LIBRARY_LEAGUE if from_library else PRICE_LEAGUES.get(page)
        reference_prefix = "library-price" if from_library else "price"
        if page in REALMS and realm == "api/trade2/data/leagues":
            if not self.market_assert((from_library or server.phase == "restart") and self.realm_cookie() == page, f"{page}-{reference_prefix}-leagues"):
                self.send_error(400)
                return
            with server.lock:
                server.price_lookups[page] = server.price_lookups.get(page, 0) + 1
            self.reply(json.dumps({"result": [{"id": price_league, "realm": "poe2"}]}))
            return
        if page in REALMS and realm == "api/trade2/data/items":
            if not self.market_assert((from_library or server.phase == "restart") and self.realm_cookie() == page, f"{page}-{reference_prefix}-items"):
                self.send_error(400)
                return
            self.reply(json.dumps({"result": [{"id": "accessory", "entries": [
                {"type": PRICE_BASES[page]}, {"type": LOCALIZED_PRICE_BASES[page]},
            ]}]}))
            return
        if page in REALMS and realm == "api/trade2/data/stats":
            if not self.market_assert(server.phase == "restart" and self.realm_cookie() == page, f"{page}-price-stats"):
                self.send_error(400)
                return
            localized_china = (server.root / "restart-cn-localized-affixes.enabled").exists()
            stat = MANA_STAT if page == "global" or localized_china else "explicit.stat_3299347043"
            self.reply(json.dumps({"result": [{"id": "explicit", "entries": [{"id": stat, "option": {}}]}]}))
            return
        if page in REALMS and realm == "api/trade2/fetch/" + ",".join(PRICE_IDS):
            with_affixes = parse_qs(parts.query).get("query") == [f"affix-{page}"]
            prefix = "affix" if with_affixes and not from_library else reference_prefix
            expected_id = f"{prefix}-{page}"
            if not self.market_assert((from_library or server.phase == "restart") and self.realm_cookie() == page
                                      and parse_qs(parts.query) == {"query": [expected_id], "realm": ["poe2"]},
                                      f"{page}-{prefix}-fetch"):
                self.send_error(400)
                return
            first, second = ((23, 24) if from_library else (31, 32) if with_affixes and page == "cn" else (19, 21) if with_affixes else (11, 12) if page == "cn" else (7, 8))
            currency = "chaos" if page == "cn" else "exalted"

            verified_base = PRICE_BASES[page] if from_library or (with_affixes and page == "global") else LOCALIZED_PRICE_BASES[page]

            def quote(id, amount, base=verified_base, league=price_league):
                return {"id": id, "item": {"baseType": base, "league": league, "frameType": 2},
                        "listing": {"price": {"amount": amount, "currency": currency},
                                    "account": {"name": "fixture-seller-must-not-appear"}}}

            self.reply(json.dumps({"result": [quote("priced-second", second), quote("wrong-base", 401, base="Wrong base"),
                                              quote("duplicate-price", 402), quote("duplicate-price", 403),
                                              quote("wrong-league", 404, league=PRICE_LEAGUES["global" if page == "cn" else "cn"]),
                                              quote("unexpected-id", 405), quote("priced-first", first)]}))
            return
        if page in REALMS and realm.startswith("api/trade2/fetch/"):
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
            expected = "" if realm == "cn" and (clearing or phase == "after-clear") else realm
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("exe", nargs="?", type=Path, default=ROOT / "target/debug/superpoe-nsh-preview.exe")
    phases = parser.add_mutually_exclusive_group()
    phases.add_argument("--live-fetch-recovery", dest="phase", action="store_const", const=LIVE_FETCH_PHASE,
                        help="run only seed and in-flight Live Fetch recovery")
    phases.add_argument("--live-rate-status", dest="phase", action="store_const", const=LIVE_RATE_STATUS_PHASE,
                        help="run only seed and the three Live rate-limit status cases")
    args = parser.parse_args()
    exe = args.exe.resolve(strict=True)
    root = Path(tempfile.mkdtemp(prefix="superpoe-nsh-market-"))
    with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
        server.root = root
        server.lock = Lock()
        http = Thread(target=server.serve_forever, daemon=True)
        http.start()
        try:
            for phase, summary in (
                ("seed", "profiles isolated cookies and site storage; native save matched the selected search ID in each realm"),
                ("restart", "reviewed Mana was searched and priced in both realms; China omitted unknown text and rejected a missing Stat ID before Search"),
                ("live", "both realms fetched listings in the background; transient failure backed off, and stop cancelled further attempts"),
                (LIVE_FETCH_PHASE, "an interrupted Fetch triggered backoff and reconnected; auth failures, rate limits, invalid JSON and redirects still stopped Live"),
                (LIVE_RATE_STATUS_PHASE, "the native recorder distinguished Search HTTP 429, Fetch HTTP 429 and WebSocket 1013; manual restart verified a listing"),
                ("clear", "confirmed China-only clearing through the native toolbar; Global cookie and storage unchanged"),
                ("after-clear", "normalized Global favorite loaded its saved league and PoB text and returned verified prices; unresolved China favorites stayed unselectable"),
                ("favorites-search", "native search and clear matched only the active realm and made no marketplace API requests or favorite writes"),
                ("equipment-export", "backup kept favorites and Live targets without exporting session material"),
                ("equipment-restore", "favorites and paused Live targets recovered after restart, preserved conflicts and rejected invalid backups"),
                ("electron-search-restore", "cold replay used each realm's imported condition; a same-key local snapshot won the conflict"),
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
                if args.phase and phase not in ("seed", args.phase):
                    continue
                server.phase = phase
                server.errors = []
                server.seen = {}
                server.favorite_fetches = {}
                server.result_pages = {}
                server.price_lookups = {}
                server.search_replays = Counter()
                server.localized_affix_query = None
                server.live_requests = Counter()
                server.live_rate_status = []
                snapshots = root / 'SuperPoE2 NSH Preview' / f'market-search-smoke-{server.server_port}'
                equipment = snapshots.parent / f"equipment-library-smoke-{server.server_port}"
                profile = snapshots.parent / "build-library.v1.json"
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
                if phase in SEARCH_RESTORE_PHASES:
                    prefix = "electron-search" if phase == "electron-search-restore" else "nsh-search"
                    local_realm = "cn" if phase == "electron-search-restore" else "global"
                    local_search = {"schemaVersion": 1, "realm": local_realm, "league": LIBRARY_LEAGUE, "id": "electron-shared-code",
                                    "body": restored_search_body(phase, local_realm, "conflict")}
                    local_path = root / f"{prefix}-conflict" / snapshots.parent.name / snapshots.name / f"{local_realm}.json"
                    local_path.parent.mkdir(parents=True)
                    local_path.write_text(json.dumps(local_search), encoding="utf-8")
                    local_bytes = local_path.read_bytes()
                    local_mtime = local_path.stat().st_mtime_ns
                # Use the actual preview executable and the same native controls as normal use.
                command = ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(ROOT / "smoke.ps1"),
                           "-Exe", str(exe), "-MarketTestPort", str(server.server_port), "-MarketTestPhase", phase, "-MarketTestData", str(root)]
                result = subprocess.run(command, timeout=150)
                if result.returncode or server.errors:
                    raise RuntimeError(f"{phase}: {server.errors}; evidence: {root}")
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
                if phase in SEARCH_RESTORE_PHASES:
                    if set(server.search_replays) != {(mode, realm) for mode in ("fresh", "conflict") for realm in REALMS}:
                        raise RuntimeError(f"Unexpected explicit search replay counts: {dict(server.search_replays)}; evidence: {root}")
                    if local_path.read_bytes() != local_bytes or local_path.stat().st_mtime_ns != local_mtime:
                        raise RuntimeError(f"Import rewrote the existing local snapshot; evidence: {root}")
                    expected = {realm: {"schemaVersion": 1, "realm": realm, "league": LIBRARY_LEAGUE, "id": "electron-shared-code",
                                        "body": restored_search_body(phase, realm, "fresh")} for realm in REALMS}
                    for mode, slots in (("fresh", expected), ("conflict", {key: value for key, value in expected.items() if key != local_realm})):
                        target = root / f"{prefix}-{mode}" / snapshots.parent.name / profile.name
                        saved = json.loads(target.read_bytes())
                        if saved["importedMarketSearches"] != slots or saved.get("liveTargets"):
                            raise RuntimeError(f"Unexpected {mode} restore profile; evidence: {root}")
                    evidence = {"runtime": "Windows native UI", "service": "loopback marketplace fixture",
                                "coldReplayedBothRealms": True, "localSnapshotWonSameKey": True, "localSnapshotUnchanged": True,
                                "repeatRestoreDidNotWrite": True,
                                "apiRequestsDuringImport": 0, "explicitReplayRequests": sum(server.search_replays.values()),
                                "importedMarketSearches": expected}
                    if phase == "electron-search-restore":
                        evidence.update({"sourceSchema": 3, "selectedLatestPerRealm": True, "skippedEntries": 5})
                        evidence_name = "electron-search-import-verification.json"
                    else:
                        evidence.update({"searchBackupSchema": 1, "legacyBackupUnchanged": True, "invalidBackupsRejectedWithoutWrites": True,
                                         "coldReexportMatches": True, "exportedManualAndImportedSnapshots": True})
                        evidence_name = "market-search-backup-verification.json"
                    (root / evidence_name).write_text(json.dumps(evidence, indent=2), encoding="utf-8")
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
                print(f"PASS {phase}: {summary}", flush=True)
        finally:
            server.shutdown()
    print(f"Market smoke evidence: {root}", flush=True)


if __name__ == "__main__":
    main()
