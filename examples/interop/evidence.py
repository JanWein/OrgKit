"""Verify an Ed25519 endorsement against an independently reviewed release statement offline."""

import argparse
import base64
import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

from cryptography.exceptions import InvalidSignature, UnsupportedAlgorithm
from cryptography.hazmat.primitives import serialization

from handoff import document
from transfer import NAME, bounded
from verify import HEX, SLUG, SPKI, VERSION, Rejected, compact, fingerprint, ordered, require, sha

HEADER = b'{"alg":"Ed25519","typ":"application/vnd.in-toto+json"}'
STATEMENT = "https://in-toto.io/Statement/v1"
PROFILE = "https://github.com/JanWein/OrgKit/blob/main/docs/behavior.md#releases-v1"


def decode(value, limit):
    require(isinstance(value, str) and len(value) <= (4 * limit + 2) // 3
            and re.fullmatch(r"[a-zA-Z0-9_-]+", value), "invalid base64url")
    raw = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
    require(base64.urlsafe_b64encode(raw).rstrip(b"=") == value.encode("ascii"),
            "noncanonical base64url")
    return raw


def signed_payload(proof, public, reviewer):
    pem = bounded(public, 4096).replace(b"\r\n", b"\n")
    key = serialization.load_pem_public_key(pem)
    require(key.public_bytes(serialization.Encoding.PEM, SPKI) == pem,
            "expected one SPKI public key")
    require(fingerprint(key) == reviewer, "reviewer fingerprint mismatch")
    envelope = ordered(document(proof), ("protected", "payload", "signature"))
    require(decode(envelope["protected"], len(HEADER)) == HEADER, "unexpected protected header")
    payload = decode(envelope["payload"], 384 * 1024)
    signature = decode(envelope["signature"], 64)
    require(len(signature) == 64, "invalid signature length")
    key.verify(signature, (envelope["protected"] + "." + envelope["payload"]).encode("ascii"))
    return payload


def check_time(value):
    require(re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z",
                         value), "expected UTC completion time with milliseconds")
    completed = datetime.fromisoformat(value)
    now = datetime.now(timezone.utc)
    require(now - timedelta(days=30) <= completed <= now + timedelta(seconds=60),
            "evidence expired or dated in the future")


def check_cases(cases):
    require(isinstance(cases, list) and 1 <= len(cases) <= 16, "invalid case count")
    seen = set()
    for case in cases:
        ordered(case, ("id", "lock", "reads", "events"))
        name, reads, events = case["id"], case["reads"], case["events"]
        require(re.fullmatch(SLUG, name) and name not in seen and re.fullmatch(HEX, case["lock"]),
                "invalid or repeated case")
        require(type(reads) is int and 0 <= reads <= 8 and
                (events is None or type(events) is int and 0 <= events <= 100),
                "invalid case counters")
        seen.add(name)


def check_releases(subjects, predicate, reviewer):
    publishers, adapters = predicate["publishers"], predicate["adapters"]
    require(isinstance(subjects, list) and 3 <= len(subjects) <= 1024
            and isinstance(publishers, list) and len(publishers) == len(subjects),
            "invalid subject or publisher count")
    previous, names = "", set()
    for subject, publisher in zip(subjects, publishers):
        ordered(subject, ("name", "digest"))
        ordered(subject["digest"], ("sha256",))
        ordered(publisher, ("name", "signer"))
        name = subject["name"]
        require(re.fullmatch(f"{NAME}@{VERSION}", name) and name > previous
                and re.fullmatch(HEX, subject["digest"]["sha256"]), "invalid or unsorted subject")
        require(publisher["name"] == name and re.fullmatch(HEX, publisher["signer"])
                and publisher["signer"] != reviewer, "publisher or reviewer identity mismatch")
        names.add(name)
        previous = name
    require(predicate["contract"] in names, "missing contract subject")
    require(isinstance(adapters, list) and 1 <= len(adapters) <= 256, "invalid adapter count")
    previous, runners = "", {}
    for item in adapters:
        ordered(item, ("provider", "release", "runner"))
        provider = item["provider"]
        require(re.fullmatch(NAME, provider) and provider > previous
                and item["release"] in names and item["release"] != predicate["contract"]
                and item["runner"] in ("node", "python", "wasm"), "invalid or unsorted adapter")
        require(runners.setdefault(item["release"], item["runner"]) == item["runner"],
                "inconsistent adapter runner")
        previous = provider
    require(len(names) > len(runners) + 1, "missing component subject")


def verify_evidence(proof, statement, review, public, reviewer):
    """Verify the signature and byte agreement. No catalog lookup or workload execution."""
    try:
        require(re.fullmatch(HEX, reviewer) and re.fullmatch(HEX, review),
                "expected lowercase SHA-256 pins")
        payload = signed_payload(proof, public, reviewer)
        # Preserve the approved JSON object's insertion order. Matching the entire compact
        # representation also rejects duplicate fields and alternate encodings in the JWS.
        report = document(statement)
        require(payload == compact(report) and sha(payload) == review, "statement review mismatch")
        ordered(report, ("_type", "predicateType", "subject", "predicate"))
        require(report["_type"] == STATEMENT and report["predicateType"] == PROFILE,
                "unexpected statement profile")
        predicate = ordered(report["predicate"], ("contract", "port", "suite", "fixtures",
                                                  "blueprint", "completed", "cases",
                                                  "publishers", "adapters"))
        require(re.fullmatch(SLUG, predicate["port"]) and
                all(re.fullmatch(HEX, predicate[field]) for field in ("suite", "fixtures", "blueprint")),
                "invalid predicate fields")
        check_time(predicate["completed"])
        check_cases(predicate["cases"])
        check_releases(report["subject"], predicate, reviewer)
        return {"scope": "releases-v1", "fingerprint": reviewer, "review": review,
                "subjects": len(report["subject"]), "publishers": len(predicate["publishers"]),
                "adapters": len(predicate["adapters"]), "cases": len(predicate["cases"])}
    except Rejected:
        raise
    except InvalidSignature:
        raise Rejected("invalid signature") from None
    except (ValueError, TypeError, KeyError, AttributeError, RecursionError, OverflowError,
            UnsupportedAlgorithm, OSError):
        raise Rejected("invalid evidence, public key or reviewed statement") from None


class Parser(argparse.ArgumentParser):
    def error(self, message):
        self.exit(2, "Invalid evidence arguments\n")


if __name__ == "__main__":
    cli = Parser(description=__doc__, allow_abbrev=False)
    cli.add_argument("proof", type=Path)
    cli.add_argument("reviewed_statement", type=Path)
    cli.add_argument("expected_review_sha256")
    cli.add_argument("reviewer_pub", type=Path)
    cli.add_argument("expected_reviewer_sha256")
    args = cli.parse_args()
    try:
        result = verify_evidence(args.proof, args.reviewed_statement, args.expected_review_sha256,
                                 args.reviewer_pub, args.expected_reviewer_sha256)
    except Rejected as error:
        cli.exit(1, f"Evidence rejected ({error})\n")
    print(json.dumps(result))
