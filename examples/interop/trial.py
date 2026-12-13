"""Exercise the offline reader on the official CLI's disposable registry files."""

import argparse
import json
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

from cryptography.hazmat.primitives import serialization
from verify import fingerprint, require

HERE = Path(__file__).resolve().parent


def trial(source, mirror=False):
    cli = source.resolve() / "bin/orgkit.js"
    checked, rejected = [], []
    with TemporaryDirectory(prefix="orgkit-interop-") as work:
        base = Path(work)

        def run(*args):
            return subprocess.check_output(["node", str(cli), *args], cwd=base, timeout=60)

        run("demo")
        indexes = base / "indexes.json"
        indexes.write_text(json.dumps({
            "apiVersion": "orgkit/indexes-v1", "indexes": {"demo": {"file": "listing.json"}},
        }), encoding="utf-8")
        for ns in ("atlas", "relay", "north"):
            public = base / ".orgkit/keys" / (ns + ".pub")
            pin = fingerprint(serialization.load_pem_public_key(public.read_bytes()))
            registry = base / ".orgkit/registries" / ns
            listing = base / "listing.json"
            settings = base / "settings.json"
            settings.write_text(json.dumps({
                "namespace": ns, "owner": "Example · Übung", "license": "MIT",
                "source": "https://example.org/source", "location": "https://example.org/" + ns,
                "expires": (datetime.now(timezone.utc) + timedelta(days=1)).isoformat(timespec="seconds"),
                "compatibility": "Controlled reader trial",
            }), encoding="utf-8")
            signed = run("profile", str(settings), "--policy", ".orgkit/policy.json", "--key",
                         ".orgkit/keys/" + ns + ".key", "--detailed")
            listing.write_bytes(signed)
            matches = json.loads(run("search", str(indexes), ns + "/"))["matches"]
            require(matches and len(matches) == len(json.loads(signed)["data"]["packages"]),
                    "expected an exact result from the CLI")
            expected = matches[0]["listing"]
            known = {item["name"] + "@" + item["version"]: item["sha256"] for item in matches}
            if mirror:
                registry = base / ("mirror-" + ns)
                command = ("mirror", str(listing), str(registry), "--policy", ".orgkit/policy.json")
                preview = json.loads(run(*command))
                require(preview["listing"] == expected, "mirror ID differs from search")
                exported = json.loads(run(*command, "--review", preview["review"]))
                require(exported["exported"] and exported["listing"] == expected, "unexpected export")
                listing = registry / "listing.json"

            def check(negative=None, key=pin, digest=expected):
                result = subprocess.run([sys.executable, "-B", str(HERE / "verify.py"), str(registry),
                                         str(listing), ns, key, "--listing-digest", digest],
                                        capture_output=True, timeout=30)
                if negative:
                    require(result.returncode == 1 and result.stderr.startswith(b"Snapshot rejected")
                            and not result.stdout, "expected rejection for " + negative)
                    rejected.append(negative)
                else:
                    require(result.returncode == 0, "valid snapshot rejected " + str(result.stderr))
                    report = json.loads(result.stdout)
                    require(report["executed"] is False and report["releases"] == known and
                            report["listing"] == expected, "mismatch with CLI search results")

            check()
            checked.extend(sorted(known))
            # The signed listing has a defined field order independent of the envelope on disk.
            listing.write_text(json.dumps(json.loads(signed), sort_keys=True), encoding="utf-8")
            check()
            if ns != "atlas":
                continue
            check("wrong-key", key="0" * 64)
            check("wrong-listing-pin", digest="0" * 64)
            changed = json.loads(signed)
            changed["data"]["owner"] = "Changed"
            listing.write_text(json.dumps(changed), encoding="utf-8")
            check("changed-listing")
            listing.write_bytes(signed)
            index = registry / "index.json"
            original = index.read_bytes()
            entries = json.loads(original)
            entry = entries["packages"][0]
            target = registry / (entry["sha256"] + ".json")
            package = target.read_bytes()
            target.write_bytes(package + b" ")
            check("changed-manifest")
            target.write_bytes(package)
            entries["packages"][1] = entry
            index.write_text(json.dumps(entries), encoding="utf-8")
            check("duplicate-release")
            entries = json.loads(original)
            entries["packages"].pop()
            index.write_text(json.dumps(entries), encoding="utf-8")
            check("missing-release")
            entries = json.loads(original)
            entries["packages"][0]["signature"] = entries["packages"][1]["signature"]
            index.write_text(json.dumps(entries), encoding="utf-8")
            check("wrong-release-signature")
            index.write_bytes(b'{"packages":[],' + original[1:])
            check("duplicate-json-key")
            index.write_bytes(original)
            check()
    return {"controlled": True, "namespaces": 3, "mirror": mirror,
            "verified": checked, "rejected": rejected}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--mirror", action="store_true", help="Exercise CLI mirror export after 1.2.0")
    args = parser.parse_args()
    print(json.dumps(trial(args.source, args.mirror), indent=2))
