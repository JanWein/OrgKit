"""Check one offline OrgKit v1 registry against its signed listing and operator pins."""

import argparse
import base64
import hashlib
import json
import math
import re
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

from cryptography.exceptions import InvalidSignature, UnsupportedAlgorithm
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

LIMIT = 1024 * 1024
SLUG = r"[a-z][a-z0-9-]{0,47}"
VERSION = r"(?:0|[1-9][0-9]{0,8})(?:\.(?:0|[1-9][0-9]{0,8})){2}"
HEX = r"[0-9a-f]{64}"
KINDS = {"Component", "Capability", "Blueprint", "Adapter"}
SPKI = serialization.PublicFormat.SubjectPublicKeyInfo


class Rejected(ValueError):
    """Only fixed messages may be shown to an operator."""


def require(ok, reason):
    if not ok:
        raise Rejected(reason)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def compact(obj):
    # Signed listing fields contain only strings, ordered objects and arrays.
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def unique(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result and key not in {"__proto__", "prototype", "constructor"},
                "duplicate or reserved JSON field")
        result[key] = value
    return result


def inspect(value, depth=0):
    require(depth <= 40, "JSON nesting limit exceeded")
    if isinstance(value, dict):
        for k, v in value.items():
            k.encode("utf-8")
            inspect(v, depth + 1)
    elif isinstance(value, list):
        for item in value:
            inspect(item, depth + 1)
    elif isinstance(value, str):
        value.encode("utf-8")
    elif isinstance(value, (int, float)):
        require(math.isfinite(value), "non-finite number")


def read(path, digest=None, budget=LIMIT):
    require(path.is_file() and not path.is_symlink(), "expected a regular file")
    limit = min(budget, LIMIT)
    with path.open("rb") as stream:
        raw = stream.read(limit + 1)
    require(len(raw) <= limit, "oversized file or snapshot")
    if digest is not None:
        require(sha(raw) == digest, "manifest bytes changed")
    obj = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
    require(isinstance(obj, dict), "expected an object")
    inspect(obj)
    return obj, len(raw)


def ordered(obj, fields, optional=()):
    require(isinstance(obj, dict) and set(fields) - set(optional) <= obj.keys() <= set(fields),
            "unexpected fields")
    return {k: obj[k] for k in fields if k in obj}


def signature(data):
    raw = base64.b64decode(data, validate=True)
    require(len(raw) == 64 and base64.b64encode(raw).decode("ascii") == data,
            "noncanonical signature")
    return raw


def fingerprint(key):
    require(isinstance(key, Ed25519PublicKey), "expected Ed25519")
    return sha(key.public_bytes(serialization.Encoding.DER, SPKI))


def text(value):
    # Listing metadata limits are measured in UTF-16 code units by the JS reader.
    return isinstance(value, str) and 1 <= len(value.encode("utf-16-le")) // 2 <= 500


def location(value):
    require(value.isascii() and all(32 < ord(c) < 127 and c not in "?#\\@" for c in value),
            "unexpected registry URL")
    url = urlsplit(value)
    require(url.hostname and url.port != 0 and not url.netloc.endswith(":"),
            "invalid registry address")
    loopback = url.hostname in ("127.0.0.1", "::1", "localhost")
    require(url.scheme == "https" or (url.scheme == "http" and loopback),
            "expected HTTPS or loopback HTTP")


def listing_envelope(path, namespace, pin, expected):
    envelope = ordered(read(path)[0], ("data", "publicKey", "signature"))
    pem = envelope["publicKey"].encode("ascii")
    key = serialization.load_pem_public_key(pem)
    require(fingerprint(key) == pin, "publisher key mismatch")
    require(key.public_bytes(serialization.Encoding.PEM, SPKI) == pem, "expected canonical SPKI PEM")
    data = ordered(envelope["data"],
                   ("apiVersion", "namespace", "owner", "license", "source", "location",
                    "expires", "compatibility", "packages"), optional=("compatibility",))
    require(data["namespace"] == namespace and data["apiVersion"] == "orgkit/listing-v1",
            "unexpected namespace or format")
    require(all(text(v) for k, v in data.items() if k != "packages"), "invalid listing metadata")
    location(data["location"])
    offers = data["packages"]
    require(isinstance(offers, list) and 1 <= len(offers) <= 512, "invalid offer count")
    for i, item in enumerate(offers):
        offers[i] = ordered(item, ("name", "version", "title", "offers", "requires", "kind",
                                   "sha256", "description"), optional=("description",))
        require(all(text(v) for k, v in item.items() if k not in ("offers", "requires")),
                "invalid offer metadata")
        for field in ("offers", "requires"):
            require(isinstance(item[field], list) and len(item[field]) <= 100 and
                    all(text(v) for v in item[field]), "invalid port summaries")
    key.verify(signature(envelope["signature"]), ("orgkit/listing-v1\n" + sha(compact(data))).encode())
    envelope["data"] = data
    identifier = sha(compact(envelope))
    require(expected is None or identifier == expected, "listing digest mismatch")
    require(re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}"
                         r"(?:\.[0-9]{1,6})?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])",
                         data["expires"]), "expected a timestamp with offset")
    expires = datetime.fromisoformat(data["expires"])
    require(expires > datetime.now(timezone.utc), "expired listing")
    return key, data, identifier


def releases(folder, namespace, key, count):
    index = ordered(read(folder / "index.json")[0], ("apiVersion", "packages"))
    entries = index["packages"]
    require(index["apiVersion"] == "orgkit/v1" and isinstance(entries, list) and
            len(entries) == count, "expected an exact registry snapshot")
    records = {}
    for entry in entries:
        ordered(entry, ("name", "version", "sha256", "signature"))
        name, version, digest = entry["name"], entry["version"], entry["sha256"]
        require(re.fullmatch(namespace + "/" + SLUG, name) and re.fullmatch(VERSION, version)
                and re.fullmatch(HEX, digest), "invalid release identity")
        ref = name + "@" + version
        require(ref not in records, "duplicate release")
        message = f"orgkit/v1\n{name}\n{version}\n{digest}\n".encode("ascii")
        key.verify(signature(entry["signature"]), message)
        records[ref] = digest
    return records


def manifest_summary(manifest, offer):
    require(manifest.get("apiVersion") == "orgkit/v1" and manifest.get("kind") in KINDS,
            "unsupported manifest")
    for name in ("name", "version", "title", "kind", "description"):
        require((name in manifest) == (name in offer) and manifest.get(name) == offer.get(name),
                "listing and manifest disagree")
    for field, summary, modifier in (("provides", "offers", ""), ("requires", "requires", "[~^]?")):
        ports = manifest.get(field, {})
        require(isinstance(ports, dict) and list(ports.values()) == offer[summary], "port mismatch")
        if ports:
            require(manifest["kind"] in {"Component", "Blueprint"}, "unexpected ports")
        for name, value in ports.items():
            require(re.fullmatch(SLUG, name) and
                    re.fullmatch(f"{SLUG}/{SLUG}@{modifier}{VERSION}", value), "invalid port")


def verify(folder, listing, namespace, pin, expected=None):
    """Verify a caller-controlled local copy. Return metadata only after every check passes."""
    try:
        require(re.fullmatch(SLUG, namespace) and re.fullmatch(HEX, pin), "invalid trust input")
        require(folder.is_dir() and not folder.is_symlink(), "expected a registry directory")
        key, data, identifier = listing_envelope(listing, namespace, pin, expected)
        records = releases(folder, namespace, key, len(data["packages"]))
        result = {}
        remaining = 32 * LIMIT
        for offer in data["packages"]:
            ref = offer["name"] + "@" + offer["version"]
            digest = records.pop(ref, None)
            require(digest and digest == offer["sha256"], "missing, changed or repeated offer")
            manifest, size = read(folder / (digest + ".json"), digest, remaining)
            remaining -= size
            manifest_summary(manifest, offer)
            result[ref] = digest
        require(not records, "unlisted release")
        return {"namespace": namespace, "fingerprint": pin, "listing": identifier,
                "expires": data["expires"], "releases": result, "executed": False}
    except Rejected:
        raise
    except InvalidSignature:
        raise Rejected("invalid signature") from None
    except (ValueError, TypeError, KeyError, AttributeError, RecursionError, OverflowError,
            UnsupportedAlgorithm, OSError):
        raise Rejected("invalid input, unreadable file or unsupported key") from None


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("registry", type=Path)
    cli.add_argument("listing", type=Path)
    cli.add_argument("namespace")
    cli.add_argument("fingerprint")
    cli.add_argument("--listing-digest", help="Previously reviewed listing ID from OrgKit search")
    args = cli.parse_args()
    try:
        report = verify(args.registry, args.listing, args.namespace, args.fingerprint, args.listing_digest)
    except Rejected as error:
        cli.exit(1, f"Snapshot rejected ({error})\n")
    print(json.dumps(report, indent=2))
