#!/usr/bin/env python3
"""Exercise macOS model storage and SSE across two cold native processes (no AppKit UI)."""
import argparse
import json
import os
from pathlib import Path
import platform
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[3]
APP = ROOT / "native" / "nsh-preview"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evidence", type=Path)
    args = parser.parse_args()
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        parser.error("requires Apple Silicon macOS")
    with tempfile.TemporaryDirectory(prefix="nsh-model-fixture-") as folder:
        root = Path(folder)
        keychain = root / "fixture.keychain-db"
        subprocess.run(["/usr/bin/security", "create-keychain", "-p", "superpoe-ci-keychain-fixture", str(keychain)], check=True)
        try:
            with subprocess.Popen(["node", str(APP / "tests/agent-model-fixture.mjs"), str(root)], cwd=ROOT) as server:
                try:
                    port_file = root / "model-port.txt"
                    deadline = time.monotonic() + 10
                    port = ""
                    while time.monotonic() < deadline and server.poll() is None:
                        if port_file.exists():
                            port = port_file.read_text().strip()
                            if port.isdigit():
                                break
                        time.sleep(0.05)
                    if not port.isdigit():
                        raise RuntimeError("loopback model did not start")
                    command = ["cargo", "+stable", "test", "--release", "--locked", "--target", "aarch64-apple-darwin",
                               "--no-default-features", "--features", "tree,market", "--manifest-path", str(APP / "Cargo.toml"),
                               "--", "--exact", "agent_model_settings::tests::keychain_loopback_process", "--ignored", "--nocapture"]
                    env = {**os.environ, "MACOSX_DEPLOYMENT_TARGET": "14.0", "SUPERPOE_MODEL_FIXTURE_PORT": port,
                           "SUPERPOE_MODEL_FIXTURE_ROOT": str(root / "profile"), "SUPERPOE_MODEL_FIXTURE_KEYCHAIN": str(keychain)}
                    for phase, marker in [("seed", "MODEL_FIXTURE_SEEDED"), ("verify", "MODEL_FIXTURE_VERIFIED")]:
                        completed = subprocess.run(command, cwd=ROOT, env={**env, "SUPERPOE_MODEL_FIXTURE_PHASE": phase},
                                                   text=True, stdout=subprocess.PIPE, check=False)
                        print(completed.stdout, end="", flush=True)
                        if completed.returncode or marker not in completed.stdout or (root / "fixture-error.txt").exists():
                            raise RuntimeError(f"model/Keychain phase failed: {phase}")
                finally:
                    server.terminate()
        finally:
            subprocess.run(["/usr/bin/security", "delete-keychain", str(keychain)], check=True)
    evidence = {"platform": "macOS arm64", "ui": "not exercised", "transport": "loopback OpenAI-compatible SSE",
                "keychain": "isolated temporary Keychain", "coldProcessReusedKey": True, "endpointReceivedNoForeignKey": True,
                "metadataTamperRejected": True, "keychainItemRemoved": True, "authenticationRejectedAfterRemoval": True,
                "settingsContainedNoKey": True}
    if args.evidence:
        args.evidence.write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(evidence))


if __name__ == "__main__":
    main()
