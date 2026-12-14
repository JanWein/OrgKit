"""Verify an offline adapter proof using an independently supplied plan and reviewer public key."""

import argparse
import base64
import hashlib
import json
import os
import re
import stat
from datetime import datetime, timedelta, timezone
from pathlib import Path

from cryptography.exceptions import InvalidSignature, UnsupportedAlgorithm
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

LIMIT = 1024 * 1024
HEADER = {"alg": "Ed25519", "typ": "application/vnd.in-toto+json"}
TYPE = "https://in-toto.io/Statement/v1"
PREDICATE = "https://github.com/JanWein/OrgKit/blob/main/examples/adapter-checks/README.md#v1"
SLUG = r"[a-z][a-z0-9-]{0,47}"
PART = r"(?:0|[1-9][0-9]{0,8})"
COMPONENT = rf"{SLUG}/{SLUG}@{PART}\.{PART}\.{PART}"
SPKI = serialization.PublicFormat.SubjectPublicKeyInfo


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read(path):
    path = Path(path)
    before = path.lstat()
    require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and before.st_size <= LIMIT,
            "Expected a bounded regular file without links")
    with path.open("rb") as stream:
        actual = os.fstat(stream.fileno())
        require(os.path.samestat(before, actual) and actual.st_nlink == 1, "Input changed")
        raw = stream.read(LIMIT + 1)
    require(len(raw) == before.st_size == actual.st_size, "Input changed")
    return raw


def unique(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result and key not in ("__proto__", "prototype", "constructor"),
                "Duplicate or reserved JSON member")
        result[key] = value
    return result


def parse(raw):
    def check(value, depth=0):
        require(depth <= 40, "JSON nesting exceeds the profile limit")
        if isinstance(value, (list, dict)):
            for item in value.values() if isinstance(value, dict) else value:
                check(item, depth + 1)
        else:
            # Python otherwise considers True == 1 and 1.0 == 1.
            require(type(value) is str or (type(value) is int and abs(value) < 2**53),
                    "Expected strings and safe integers")

    data = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
    check(data)
    return data


def fields(data, *names):
    require(isinstance(data, dict) and data.keys() == set(names), "Unexpected or missing fields")


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def decode(text):
    require(isinstance(text, str) and re.fullmatch(r"[a-zA-Z0-9_-]+", text), "Expected base64url")
    raw = base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
    require(base64.urlsafe_b64encode(raw).rstrip(b"=") == text.encode("ascii"), "Noncanonical base64url")
    return raw


def check_plan(plan):
    fields(plan, "approval", "statement")
    statement = plan["statement"]
    fields(statement, "_type", "predicateType", "subject", "predicate")
    require(statement["_type"] == TYPE and statement["predicateType"] == PREDICATE,
            "Unexpected statement type")
    require(isinstance(statement["predicate"], dict) and "completed" not in statement["predicate"],
            "Expected an uncompleted plan")
    subjects = statement["subject"]
    require(isinstance(subjects, list) and len(subjects) == 2, "Expected two subjects")
    for subject, pattern in zip(subjects, (COMPONENT, "adapter")):
        fields(subject, "name", "digest")
        fields(subject["digest"], "sha256")
        name, digest = subject["name"], subject["digest"]["sha256"]
        require(isinstance(name, str) and re.fullmatch(pattern, name) and
                isinstance(digest, str) and re.fullmatch(r"[a-f0-9]{64}", digest), "Invalid subject")
    require(hashlib.sha256(compact(statement)).hexdigest() == plan["approval"], "Plan approval mismatch")
    return statement


def verify(plan_file, proof_file, key_file, *, now=None):
    plan = parse(read(plan_file))
    statement = check_plan(plan)
    proof = parse(read(proof_file))
    fields(proof, "protected", "payload", "signature")
    require(parse(decode(proof["protected"])) == HEADER, "Unexpected protected header")
    payload, signature = decode(proof["payload"]), decode(proof["signature"])
    pem = read(key_file).replace(b"\r\n", b"\n").strip()
    body = re.fullmatch(rb"-----BEGIN PUBLIC KEY-----\n([A-Za-z0-9+/\n]+={0,2})\n-----END PUBLIC KEY-----", pem)
    require(body, "Expected a single SPKI public key")
    key = serialization.load_pem_public_key(pem)
    require(isinstance(key, Ed25519PublicKey), "Expected an Ed25519 public key")
    spki = key.public_bytes(serialization.Encoding.DER, SPKI)
    require(body[1].replace(b"\n", b"") == base64.b64encode(spki), "Invalid SPKI encoding")
    key.verify(signature, (proof["protected"] + "." + proof["payload"]).encode("ascii"))

    report = parse(payload)
    require(compact(report) == payload, "Expected compact UTF-8 payload")
    require(isinstance(report, dict) and isinstance(report.get("predicate"), dict), "Invalid report")
    completed = report["predicate"].pop("completed", None)
    require(report == statement, "Proof differs from the trusted plan")
    require(isinstance(completed, str) and
            re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z", completed),
            "Expected UTC completion time with milliseconds")
    stamp = datetime.strptime(completed, "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=timezone.utc)
    now = now or datetime.now(timezone.utc)
    now = now.replace(microsecond=now.microsecond // 1000 * 1000)
    require(-timedelta(seconds=60) <= now - stamp <= timedelta(days=30), "Proof outside freshness window")
    return {"verified": True, "verifier": hashlib.sha256(spki).hexdigest(), "approval": plan["approval"]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("plan", "proof", "public_key"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(verify(args.plan, args.proof, args.public_key)))
    except (OSError, InvalidSignature, UnsupportedAlgorithm, ValueError, TypeError, RecursionError):
        raise SystemExit("Adapter proof verification failed") from None
