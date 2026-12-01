"""Run the native NSH currency workspace against separate loopback providers."""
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


def scout_pair(price, traded):
    return {
        "CurrencyOne": {"ApiId": "fixture-rune", "Text": "Fixture Global Rune", "CategoryApiId": "runes"},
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


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        self.server.requests[self.path] += 1
        if self.path not in PAYLOADS or any(self.headers.get(name) for name in ("Cookie", "Authorization")):
            self.server.rejected.append(self.path)
            self.send_error(400)
            return
        if (self.server.root / "providers-offline").exists():
            self.send_error(503)
            return
        body = json.dumps(PAYLOADS[self.path]).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        # A later request must not carry this cookie.
        self.send_header("Set-Cookie", "currency_fixture=do-not-send; Path=/")
        self.end_headers()
        self.wfile.write(body)


def main():
    root = Path(tempfile.mkdtemp(prefix="superpoe-nsh-currency-"))
    with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
        server.root = root
        server.requests = Counter()
        server.rejected = []
        listener = Thread(target=server.serve_forever, daemon=True)
        listener.start()
        try:
            subprocess.run([
                "powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(ROOT / "smoke.ps1"),
                "-CurrencyTestPort", str(server.server_port), "-CurrencyTestData", str(root),
            ], check=True, timeout=150)
        finally:
            server.shutdown()
            listener.join()
            (root / "requests.json").write_text(json.dumps(dict(server.requests), indent=2), encoding="utf-8")
            print(f"Currency fixture evidence: {root}", flush=True)
        expected = Counter({CN: 2, LEAGUES: 2, REFERENCE: 1, PAIRS: 1})
        if server.requests != expected or server.rejected:
            raise RuntimeError(f"Unexpected currency requests: {dict(server.requests)} / {server.rejected}")
        print("PASS fixture requests: no hard-core route, cross-provider request, or credentials; cache avoided an extra launch fetch.")


if __name__ == "__main__":
    main()
