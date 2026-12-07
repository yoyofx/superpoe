"""Exercise installed-filter quote pulls through a Windows NSH window and loopback providers."""
import argparse
from collections import Counter
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from time import monotonic, sleep, time_ns
import json
import re
import subprocess
import tempfile
from threading import Thread
from urllib.parse import parse_qsl, urlencode, urlsplit

ROOT = Path(__file__).resolve().parent
CHINA_DIRECTORY = "/cn/api/season_list?version=poe2"
CHINA_SUMMARY = "/cn/api/summary?version=2&season=Fixture+League"
GLOBAL_DIRECTORY = "/global/poe2/Leagues"


def pair(key, name, price):
    return {
        "CurrencyOne": {"ApiId": key, "Text": name, "CategoryApiId": "currency"},
        "CurrencyTwo": {"ApiId": "exalted", "Text": "Exalted Orb"},
        "CurrencyOneData": {"RelativePrice": price, "ValueTraded": 100},
        "CurrencyTwoData": {"RelativePrice": 1, "ValueTraded": 100},
    }


PAYLOADS = {
    CHINA_DIRECTORY: ["Current China Fixture", "Fixture League"],
    CHINA_SUMMARY: [{"category_label": "Currency", "items": [
        {"engname": name, "buy_avg": price, "currency_unit": "e"}
        for name, price in [("Divine Orb", 30), ("Chaos Orb", 3), ("Orb of Alchemy", 6), ("Orb of Transmutation", 5)]
    ]}],
    GLOBAL_DIRECTORY: [
        {"Value": "Fixture League", "ShortName": "fixture", "DivinePrice": 30},
        {"Value": "Other Fixture", "ShortName": "other-fixture", "DivinePrice": 30},
        {"Value": "Wrong Fixture", "ShortName": "wrong", "IsCurrent": True, "DivinePrice": 90},
    ],
}
EXPECTED_SUCCESS = Counter({CHINA_DIRECTORY: 2, CHINA_SUMMARY: 1, GLOBAL_DIRECTORY: 2})
for slug, league, alchemy, gem in [("fixture", "Fixture League", 7, 1), ("other-fixture", "Other Fixture", 8, 12)]:
    base = f"{GLOBAL_DIRECTORY}/{slug}"
    references = base + "/ReferenceCurrencies"
    pairs = base + "/SnapshotPairs"
    gems = "/ninja/poe2/api/economy/exchange/current/overview?" + urlencode({"league": league, "type": "UncutGems"})
    PAYLOADS[references] = [{"ApiId": "exalted", "Text": "Exalted Orb", "RelativePrice": 1}]
    PAYLOADS[pairs] = [pair("chaos", "Chaos Orb", 4), pair("alchemy", "Orb of Alchemy", alchemy)]
    PAYLOADS[gems] = {
        "core": {"primary": "divine"},
        "items": [{"id": "fixture-skill", "name": "Uncut Skill Gem (Level 14)"}],
        "lines": [{"id": "fixture-skill", "maxVolumeCurrency": "exalted", "maxVolumeRate": 1 / gem}],
    }
    EXPECTED_SUCCESS.update([references, pairs, gems])

GLOBAL_ROUND = Counter({GLOBAL_DIRECTORY: 1, GLOBAL_DIRECTORY + "/fixture/ReferenceCurrencies": 1,
                        GLOBAL_DIRECTORY + "/fixture/SnapshotPairs": 1,
                        "/ninja/poe2/api/economy/exchange/current/overview?league=Fixture+League&type=UncutGems": 1})
CHINA_ROUND = Counter({CHINA_DIRECTORY: 2, CHINA_SUMMARY: 1})
EXPECTED_PAUSE = {"cn-paused": GLOBAL_ROUND, "global-paused": CHINA_ROUND,
                  "cn-in-flight": GLOBAL_ROUND + Counter({CHINA_DIRECTORY: 1})}
EXPECTED_INTERVAL = {"cold": GLOBAL_ROUND + CHINA_ROUND, "changed": GLOBAL_ROUND}


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        url = urlsplit(self.path)
        route = url.path + ("?" + urlencode(parse_qsl(url.query)) if url.query else "")
        if route not in PAYLOADS or any(self.headers.get(key) for key in ("Authorization", "Cookie")):
            self.server.rejected.append(self.path)
            self.send_error(400)
            return
        if self.server.scan_countdown:
            self.server.events.append({"route": route, "receivedAtMs": time_ns() // 1_000_000})
            if route == GLOBAL_DIRECTORY:
                sleep(0.9)  # Keep the real scanner busy long enough for UI Automation to observe it.
        if (self.server.root / "providers-offline").exists():
            self.server.failed[route] += 1
            self.send_error(503)
            return
        payload = PAYLOADS[route]
        held = False
        if self.server.expected_stages:
            root = self.server.root
            phase = self.server.stage_file.read_text(encoding="ascii")
            requests = self.server.phases.setdefault(phase, Counter())
            requests[route] += 1
            self.server.events.append({"stage": phase, "route": route, "receivedAtMs": time_ns() // 1_000_000})
            if requests[route] > self.server.expected_stages.get(phase, {}).get(route, 0):
                self.server.rejected.append(f"{phase}: {route}")
                self.send_error(400)
                return
            held = phase == "cn-in-flight" and route == CHINA_DIRECTORY
            if held:
                (root / "cn-request-held").touch()
                deadline = monotonic() + 22
                while not (root / "release-cn-response").exists() and monotonic() < deadline:
                    sleep(0.05)
                if not (root / "release-cn-response").exists():
                    self.send_error(504)
                    return
            if phase in ("cn-in-flight", "changed") and route == GLOBAL_DIRECTORY + "/fixture/SnapshotPairs":
                payload = [pair("chaos", "Chaos Orb", 4), pair("alchemy", "Orb of Alchemy", 1)]
        self.server.success[route] += 1
        body = json.dumps(payload).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Set-Cookie", "filter_fixture=not-for-reuse; Path=/")
        self.end_headers()
        self.wfile.write(body)
        if held:
            (self.server.root / "cn-response-sent").touch()


def verify_intervals(root, events):
    path = root / "live-filter-interval-verification.json"
    evidence = json.loads(path.read_text(encoding="utf-8"))
    fixture_minute_ms = 100

    def applied_at(stage, realm):
        source = evidence[stage][realm]["record"]["source"]
        quote = round(1000 * datetime.fromisoformat(source["quotedAt"]).timestamp())
        return max(quote, source.get("appliedAtMs", 0))

    intervals = []
    for stage, baseline, realm, route in (("cold", "before", "cn", CHINA_DIRECTORY),
                                           ("cold", "before", "global", GLOBAL_DIRECTORY),
                                           ("changed", "cold", "global", GLOBAL_DIRECTORY)):
        request_at = min(event["receivedAtMs"] for event in events if event["stage"] == stage and event["route"] == route)
        quote_at = applied_at(baseline, realm)
        elapsed = request_at - quote_at
        expected = evidence[stage]["intervalMinutes"] * fixture_minute_ms
        if not expected <= elapsed <= expected + 4000:
            raise RuntimeError(f"{stage}/{realm} fetched after {elapsed} ms, expected {expected} ms plus scan delay")
        intervals.append({"stage": stage, "realm": realm, "expectedMs": expected, "observedMs": elapsed,
                          "previousRefreshBaseMs": quote_at, "firstRequestAtMs": request_at})
    observed_cn = evidence["changed"]["capturedAt"] - applied_at("cold", "cn")
    if observed_cn < evidence["changed"]["intervalMinutes"] * fixture_minute_ms + 500:
        raise RuntimeError("The paused realm was not observed past its shortened due time and a full scan tick")
    evidence.update(fixtureMinuteMs=fixture_minute_ms, requestTiming=intervals, pausedChinaObservedMs=observed_cn)
    path.write_text(json.dumps(evidence, indent=2), encoding="utf-8")
    print("PASS measured refresh intervals: " + "; ".join(
        f"{row['stage']}/{row['realm']} {row['observedMs']} ms (due {row['expectedMs']} ms)" for row in intervals
    ) + f"; paused CN 0 requests through {observed_cn} ms.")


def verify_scan_countdown(root, requests):
    ui = json.loads((root / "scan-countdown-ui.json").read_text(encoding="utf-8-sig"))
    log = (root / "live-filter-scan-countdown.log").read_text(encoding="utf-8")
    starts = {realm: [] for realm in ("cn", "global")}
    for realm, timestamp, paused in re.findall(r"^filter-scan-smoke (cn|global) (\d+) (true|false)$", log, re.MULTILINE):
        if paused == "true":
            raise RuntimeError(f"Pause did not stop the {realm} scan timer")
        starts[realm].append(int(timestamp))
    for scans in starts.values():
        scans.sort()

    begin, end = ui["pausedFromMs"], ui["pausedUntilMs"]
    in_pause = lambda at: begin <= at <= end
    paused_ui = [row for row in ui["samples"] if row["stage"] == "cn-paused" and row["realm"] == "cn"]
    if len(paused_ui) < 10 or any(row["labels"] != ["Automatic refresh paused for this realm."] for row in paused_ui):
        raise RuntimeError("The paused China settings still displayed scanning or a countdown")
    paused_scans = {realm: sum(map(in_pause, scans)) for realm, scans in starts.items()}
    if paused_scans["cn"] or paused_scans["global"] < 3:
        raise RuntimeError(f"Unexpected scan count while China was paused: {paused_scans}")
    pause_requests = [row["route"] for row in requests if in_pause(row["receivedAtMs"])]
    if any(route.startswith("/cn/") for route in pause_requests) or GLOBAL_DIRECTORY not in pause_requests:
        raise RuntimeError(f"Unexpected provider requests while China was paused: {pause_requests}")

    matches = []
    summary = {}
    tolerance_ms = 350  # UI Automation can read a rendered label across a tick boundary.
    for stage, realm in (("before-pause", "global"), ("before-pause", "cn"), ("cn-paused", "global")):
        observed = []
        busy = 0
        for row in ui["samples"]:
            if row["stage"] != stage or row["realm"] != realm or not row["labels"]:
                continue
            if row["labels"] == ["Scanning installed filters…"]:
                busy += 1
                continue
            label = re.fullmatch(r"Next scan in ([0-4])s", row["labels"][0])
            if not label or len(row["labels"]) != 1:
                raise RuntimeError(f"Unexpected scan display: {row}")
            seconds = int(label[1])
            timestamp = row["atMs"]
            if not any(at >= timestamp - tolerance_ms for at in starts[realm]):
                continue  # Closing the window or pausing canceled the final scheduled scan.
            earliest = max(0, seconds - 1) * 1000 - tolerance_ms
            latest = seconds * 1000 + tolerance_ms
            next_scan = next((at for at in starts[realm] if earliest <= at - timestamp <= latest), None)
            if next_scan is None:
                raise RuntimeError(f"Countdown did not match the actual scan: {row}, scan times {starts[realm]}")
            matches.append({"stage": stage, "realm": realm, "seconds": seconds, "sampledAtMs": timestamp,
                            "scanAtMs": next_scan, "actualRemainingMs": next_scan - timestamp})
            observed.append(seconds)
        if len(observed) < 8 or 1 not in observed or max(observed) < 2:
            raise RuntimeError(f"Too few countdown transitions for {stage}/{realm}: {observed}")
        summary[f"{stage}/{realm}"] = {"matched": len(observed), "seconds": sorted(set(observed)), "scanningSamples": busy}
    if not summary["cn-paused/global"]["scanningSamples"]:
        raise RuntimeError("Global did not display the active scan state during the held loopback response")
    evidence = {"scanPeriodMs": 3200, "uiToleranceMs": tolerance_ms, "summary": summary, "scanStartsMs": starts,
                "matchedSamples": matches, "pausedFromMs": begin, "pausedUntilMs": end,
                "scansDuringPause": paused_scans, "pausedUiSamples": len(paused_ui), "requestsDuringPause": pause_requests}
    (root / "live-filter-scan-countdown-verification.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
    print(f"PASS countdown matched {len(matches)} native UI samples to Rust scan starts; "
          f"during China pause: {len(paused_ui)} paused UI samples, 0 CN scans, {paused_scans['global']} Global scans.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--pause", action="store_true", help="verify realm pause, cold restore, and an in-flight response")
    mode.add_argument("--interval", action="store_true", help="verify global refresh interval on cold and live settings changes")
    mode.add_argument("--scan-countdown", action="store_true", help="compare the native countdown with actual scans in both realms")
    args = parser.parse_args()
    root = Path(tempfile.mkdtemp(prefix="superpoe-nsh-filter-quotes-"))
    with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
        server.root = root
        server.success = Counter()
        server.failed = Counter()
        server.rejected = []
        server.phases = {}
        server.events = []
        server.scan_countdown = args.scan_countdown
        server.expected_stages = EXPECTED_PAUSE if args.pause else EXPECTED_INTERVAL if args.interval else None
        server.stage_file = root / ("pause-stage.txt" if args.pause else "interval-stage.txt")
        listener = Thread(target=server.serve_forever, daemon=True)
        listener.start()
        try:
            subprocess.run([
                "powershell.exe", "-NoProfile", "-Sta", "-ExecutionPolicy", "Bypass", "-File", str(ROOT / "smoke.ps1"),
                "-LiveFilterProviderPort", str(server.server_port), "-LiveFilterProviderData", str(root),
                *(["-LiveFilterPauseTest"] if args.pause else ["-LiveFilterIntervalTest"] if args.interval else
                  ["-LiveFilterScanCountdownTest"] if args.scan_countdown else []),
            ], check=True, timeout=160)
        finally:
            server.shutdown()
            listener.join()
            evidence = {"success": dict(server.success), "failed": dict(server.failed), "rejected": server.rejected}
            if args.pause:
                evidence["pauseStages"] = server.phases
            if args.interval:
                evidence.update(intervalStages=server.phases, requests=server.events)
            if args.scan_countdown:
                evidence["requests"] = server.events
            (root / "provider-requests.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
            print(f"Filter quote fixture evidence: {root}", flush=True)
        if server.expected_stages:
            if server.phases != server.expected_stages or server.failed or server.rejected:
                raise RuntimeError(f"Unexpected provider requests: {evidence}")
        if args.interval:
            verify_intervals(root, server.events)
            return
        if args.scan_countdown:
            if server.failed or server.rejected:
                raise RuntimeError(f"Unexpected provider requests: {evidence}")
            verify_scan_countdown(root, server.events)
            return
        if args.pause:
            print("PASS realm pause: CN 0 / Global 4 while CN paused; CN 3 / Global 0 after switching; "
                  "held CN request made no follow-ups, and Global completed another 4 requests before it was released.")
            return
        expected_failure = Counter({CHINA_DIRECTORY: 1, GLOBAL_DIRECTORY: 2})
        if server.success != EXPECTED_SUCCESS or server.failed != expected_failure or server.rejected:
            raise RuntimeError(f"Unexpected provider requests: {evidence}")
        print(f"PASS provider counts: {sum(server.success.values())} successful HTTP requests for three scopes, "
              f"{sum(server.failed.values())} failed directory requests; same-scope installs shared one pull.")


if __name__ == "__main__":
    main()
