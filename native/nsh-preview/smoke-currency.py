"""Run the native NSH currency workspace against separate loopback providers."""
from argparse import ArgumentParser
from collections import Counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import json
import subprocess
import tempfile
from threading import Thread

ROOT = Path(__file__).resolve().parent
CN = "/cn/api/summary?version=2"
LEAGUES = "/global/poe2/Leagues"
REFERENCE = LEAGUES + "/fixture/ReferenceCurrencies"
PAIRS = LEAGUES + "/fixture/SnapshotPairs"
HISTORY_REFERENCE = LEAGUES + "/historical/ReferenceCurrencies"
HISTORY_PAIRS = LEAGUES + "/historical/SnapshotPairs"
UNCACHED_REFERENCE = LEAGUES + "/uncached/ReferenceCurrencies"
UNCACHED_PAIRS = LEAGUES + "/uncached/SnapshotPairs"


def scout_pair(price, traded, key="fixture-rune", name="Fixture Global Rune", category="runes"):
    return {
        "CurrencyOne": {"ApiId": key, "Text": name, "CategoryApiId": category},
        "CurrencyTwo": {"ApiId": "exalted", "Text": "Exalted Orb"},
        "CurrencyOneData": {"RelativePrice": price, "ValueTraded": traded},
        "CurrencyTwoData": {"RelativePrice": 1, "ValueTraded": traded},
    }


PAYLOADS = {
    CN: [{"category_label": "Currency", "items": [
        {"item_name": "Fixture China Divine", "engname": "Divine Orb", "buy_avg": 20, "currency_unit": "e"},
        {"item_name": "Fixture China Rune", "engname": "Fixture China Rune", "buy_avg": 0.5, "currency_unit": "d"},
    ]}],
    LEAGUES: [
        {"Value": "HC Fixture League", "ShortName": "fixturehc", "IsCurrent": True},
        {"Value": "Invalid route", "ShortName": "../outside", "IsCurrent": True},
        {"Value": "Fixture Standard League", "ShortName": "fixture", "IsCurrent": True,
         "BaseCurrencyApiId": "exalted", "DivinePrice": 14},
    ],
    REFERENCE: [{"ApiId": "exalted", "Text": "Exalted Orb", "RelativePrice": 1}],
    PAIRS: [scout_pair(2, 10), scout_pair(7, 50)],
}

DETAIL_PAIRS = [
    scout_pair(2, 10),
    scout_pair(7, 50),
]
DETAIL_PAIRS[0]["CurrencyTwo"]["Text"] = "Losing Pair Orb"
DETAIL_PAIRS[1]["CurrencyOneData"].update(VolumeTraded=12, StockValue=0, HighestStock=24)
DETAIL_CN = [{"category_label": "Currency", "items": [
    PAYLOADS[CN][0]["items"][0],
    {**PAYLOADS[CN][0]["items"][1], "latest_buy1": 0.5, "latest_datetime": "2026-12-06 10:00:00"},
]}]
PERIOD_AVERAGES_CN = [{"category_label": "Currency", "items": [
    PAYLOADS[CN][0]["items"][0],
    {**PAYLOADS[CN][0]["items"][1], "buy_avg_12h": 0.25, "sell_avg_12h": 0.75,
     "buy_avg_24h": 0.375, "sell_avg_24h": 0.875},
    {"item_name": "Fixture China Sparse", "currency_unit": "e", "buy_avg": 3,
     "sell_avg_12h": 2.75, "buy_avg_24h": None, "sell_avg_24h": 0},
]}]
CHANGES_CN = [{"category_label": "Currency", "items": [
    PAYLOADS[CN][0]["items"][0],
    {**PAYLOADS[CN][0]["items"][1], "buy_avg_ratio": 12.5, "sell_avg_ratio": -3.25},
    {"item_name": "Fixture China Reverse", "currency_unit": "e", "buy_avg": 4,
     "buy_avg_ratio": -4.75, "sell_avg_ratio": 0.125},
    {"item_name": "Fixture China Flat Buy", "currency_unit": "e", "buy_avg": 3,
     "buy_avg_ratio": 0, "sell_avg_ratio": None},
    {"item_name": "Fixture China Flat Sell", "currency_unit": "e", "buy_avg": 2,
     "buy_avg_ratio": "0", "sell_avg_ratio": 0},
]}]
PREVIOUS_BUY_CN = [{"category_label": "Currency", "items": [
    PAYLOADS[CN][0]["items"][0],
    {**PAYLOADS[CN][0]["items"][1], "prev_buy1": 0.375, "prev_buy1_datetime": "2026-12-06 09:40:04",
     "latest_datetime": "2026-12-06 10:03:27"},
    {"item_name": "Fixture China Previous Price", "currency_unit": "e", "buy_avg": 4,
     "prev_buy1": 1.75, "prev_buy1_datetime": "  ", "latest_datetime": "2026-12-06 10:03:27"},
    {"item_name": "Fixture China Previous Time", "currency_unit": "e", "buy_avg": 3,
     "prev_buy1": 0, "prev_buy1_datetime": "2026-12-06T09:12:30+08:00"},
]}]
ANOMALIES_CN = [{"category_label": "Currency", "items": [
    {**PAYLOADS[CN][0]["items"][0], "error": True},
    {**PAYLOADS[CN][0]["items"][1], "anomaly_count": 3, "error_info": "Crossed bid and ask", "error": False},
    {"item_name": "Fixture China Count Only", "currency_unit": "e", "buy_avg": 4,
     "anomaly_count": 2, "error_info": "  "},
    {"item_name": "Fixture China Reason Only", "currency_unit": "e", "buy_avg": 3,
     "anomaly_count": -1, "error_info": "Not enough observations", "error": False},
    {"item_name": "Fixture China Zero Count", "currency_unit": "e", "buy_avg": 2,
     "anomaly_count": 0.0, "error_info": None},
]}]
YESTERDAY_CN = [{"category_label": "Currency", "items": [
    {**PAYLOADS[CN][0]["items"][0], "buy_avg_24h": 19, "sell_avg_24h": 21},
    {**PAYLOADS[CN][0]["items"][1], "buy_avg_yesterday": 0.375, "sell_avg_yesterday": 0.625,
     "buy_avg_24h": 0.125, "sell_avg_24h": 0.875},
    {"item_name": "Fixture China Yesterday Buy", "currency_unit": "e", "buy_avg": 5,
     "buy_avg_yesterday": 3.25, "sell_avg_yesterday": 0, "sell_avg_24h": 6.5},
    {"item_name": "Fixture China Yesterday Sell", "currency_unit": "c", "buy_avg": 2,
     "sell_avg_yesterday": 2.75, "buy_avg_24h": 1.25},
    {"item_name": "Fixture China Chaos", "engname": "Chaos Orb", "currency_unit": "e", "buy_avg": 4},
]}]


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        self.server.requests[self.path] += 1
        payload = PAYLOADS.get(self.path)
        if self.server.seasons:
            if self.path == LEAGUES:
                payload = [*payload, {"Value": "Hardcore", "ShortName": "hardcore", "IsCurrent": False},
                           {"Value": "Historical Fixture", "ShortName": "historical", "IsCurrent": False, "DivinePrice": 42},
                           {"Value": "Uncached Fixture", "ShortName": "uncached", "IsCurrent": False}]
            elif self.path in (HISTORY_REFERENCE, UNCACHED_REFERENCE):
                payload = PAYLOADS[REFERENCE]
            elif self.path == HISTORY_PAIRS:
                payload = [scout_pair(21, 50, "fixture-history", "Fixture Historical Rune")]
            elif self.path == UNCACHED_PAIRS:
                payload = []
        if payload is None or any(self.headers.get(name) for name in ("Cookie", "Authorization")):
            self.server.rejected.append(self.path)
            self.send_error(400)
            return
        if ((self.server.root / "providers-offline").exists()
                or (self.server.seasons and self.path == UNCACHED_PAIRS)
                or (self.path == HISTORY_PAIRS and (self.server.root / "historical-offline").exists())):
            self.server.failures[self.path] += 1
            self.send_error(503)
            return
        if self.server.categories and self.path == PAIRS:
            payload = [*payload, scout_pair(11, 40, "fixture-fragment", "Fixture Global Fragment", "fragments")]
        if self.server.categories and self.path == CN:
            payload = [*payload, {"category_label": "runes", "items": [
                {"item_name": "Fixture China Runic Marker", "buy_avg": 13, "currency_unit": "e"}
            ]}]
        if self.server.price_sort and self.path == CN:
            payload = [
                {"category_label": "Currency", "items": [*payload[0]["items"], *[
                    {"item_name": f"Fixture China Rune {name}", "buy_avg": price, "currency_unit": "e"}
                    for name, price in (("Ash", 2), ("Frost", 25), ("Ember", 10), ("Unquoted", -1))
                ]]},
                {"category_label": "Fragments", "items": [
                    {"item_name": "Fixture China Rune Fragment", "buy_avg": 30, "currency_unit": "e"}
                ]},
            ]
        if self.server.source_details:
            payload = {CN: DETAIL_CN, PAIRS: DETAIL_PAIRS}.get(self.path, payload)
        if self.server.china_detail_payload is not None and self.path == CN:
            payload = self.server.china_detail_payload
        body = json.dumps(payload).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        # A later request must not carry this cookie.
        self.send_header("Set-Cookie", "currency_fixture=do-not-send; Path=/")
        self.end_headers()
        self.wfile.write(body)


def main():
    parser = ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--categories", action="store_true", help="verify local category and text filtering across both realms")
    mode.add_argument("--seasons", action="store_true", help="verify global season switch and scoped caches")
    mode.add_argument("--price-sort", action="store_true", help="verify native price order with missing quotes, search and category")
    mode.add_argument("--source-details", action="store_true", help="verify the selected quote's source, season, original price and conversion")
    mode.add_argument("--period-averages", action="store_true", help="verify China's 12h and 24h buy and sell averages and missing values")
    mode.add_argument("--changes", action="store_true", help="verify China's signed buy and sell changes, zero, and missing values")
    mode.add_argument("--previous-buy", action="store_true", help="verify China's previous buy and source timestamp with missing values")
    mode.add_argument("--anomalies", action="store_true", help="verify China's anomaly count and provider error details with missing values")
    mode.add_argument("--yesterday", action="store_true", help="verify China's yesterday buy and sell averages, original units, and missing values")
    options = parser.parse_args()
    china_detail = next(((name, payload) for enabled, name, payload in (
        (options.period_averages, "period-averages", PERIOD_AVERAGES_CN),
        (options.changes, "changes", CHANGES_CN),
        (options.previous_buy, "previous-buy", PREVIOUS_BUY_CN),
        (options.anomalies, "anomalies", ANOMALIES_CN),
        (options.yesterday, "yesterday", YESTERDAY_CN),
    ) if enabled), None)
    root = Path(tempfile.mkdtemp(prefix="superpoe-nsh-currency-"))
    with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
        server.root = root
        server.requests = Counter()
        server.failures = Counter()
        server.rejected = []
        server.categories = options.categories
        server.seasons = options.seasons
        server.price_sort = options.price_sort
        server.source_details = options.source_details
        server.china_detail_payload = china_detail[1] if china_detail else None
        listener = Thread(target=server.serve_forever, daemon=True)
        listener.start()
        try:
            subprocess.run([
                "powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(ROOT / "smoke.ps1"),
                "-CurrencyTestPort", str(server.server_port), "-CurrencyTestData", str(root),
                *(["-CurrencyCategoryTest"] if options.categories else []),
                *(["-CurrencySeasonTest"] if options.seasons else []),
                *(["-CurrencyPriceSortTest"] if options.price_sort else []),
                *(["-CurrencySourceDetailsTest"] if options.source_details else []),
                *(["-CurrencyPeriodAveragesTest"] if options.period_averages else []),
                *(["-CurrencyChangesTest"] if options.changes else []),
                *(["-CurrencyPreviousBuyTest"] if options.previous_buy else []),
                *(["-CurrencyAnomaliesTest"] if options.anomalies else []),
                *(["-CurrencyYesterdayTest"] if options.yesterday else []),
            ], check=True, timeout=150)
        finally:
            server.shutdown()
            listener.join()
            (root / "requests.json").write_text(json.dumps(dict(server.requests), indent=2), encoding="utf-8")
            print(f"Currency fixture evidence: {root}", flush=True)
        expected = Counter({CN: 1, LEAGUES: 1, REFERENCE: 1, PAIRS: 1})
        if options.price_sort or china_detail:
            expected = Counter({CN: 1})
        elif options.seasons:
            expected.update({HISTORY_REFERENCE: 3, HISTORY_PAIRS: 3, UNCACHED_REFERENCE: 1, UNCACHED_PAIRS: 1})
        elif not (options.categories or options.source_details):
            expected.update([CN, LEAGUES])
        if server.requests != expected or server.rejected:
            raise RuntimeError(f"Unexpected currency requests: {dict(server.requests)} / {server.rejected}")
        if china_detail:
            name, upstream = china_detail
            path = root / f"currency-{name}-verification.json"
            evidence = json.loads(path.read_text(encoding="utf-8-sig"))
            evidence.update(requests=dict(server.requests), upstream=upstream)
            path.write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")
            print("PASS one China summary request; viewing details and reopening the cache made no further requests.")
        elif options.source_details:
            path = root / "currency-source-details-verification.json"
            evidence = json.loads(path.read_text(encoding="utf-8-sig"))
            evidence.update(requests=dict(server.requests), upstream={
                "globalLeague": PAYLOADS[LEAGUES][-1], "globalPairs": DETAIL_PAIRS, "china": DETAIL_CN,
            })
            path.write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")
            print("PASS details used the loaded fixture snapshots without extra provider requests.")
        elif options.price_sort:
            path = root / "currency-price-sort-verification.json"
            evidence = json.loads(path.read_text(encoding="utf-8-sig"))
            evidence["requests"] = dict(server.requests)
            path.write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")
            print("PASS price sorting and filtering made no extra provider requests.")
        elif options.seasons:
            assert server.failures == Counter({HISTORY_PAIRS: 2, UNCACHED_PAIRS: 1}), server.failures
            path = root / "currency-season-verification.json"
            evidence = json.loads(path.read_text(encoding="utf-8-sig"))
            evidence.update(requests=dict(server.requests), upstream503=dict(server.failures))
            path.write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")
            print("PASS each request used its selected provider/season, including cold fallback and uncached HTTP 503.")
        elif options.categories:
            path = root / "currency-category-verification.json"
            evidence = json.loads(path.read_text(encoding="utf-8-sig"))
            evidence["requests"] = dict(server.requests)
            path.write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")
            print("PASS one fetch chain per realm; category filters, search, and cold reopening made no extra requests.")
        else:
            print("PASS fixture requests: no hard-core route, cross-provider request, or credentials; cache avoided an extra launch fetch.")


if __name__ == "__main__":
    main()
