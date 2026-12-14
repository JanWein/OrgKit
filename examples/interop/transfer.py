"""Verify an offline OrgKit transfer against a reviewed digest and local public keys."""

import argparse
import base64
import json
import re
from pathlib import Path

from cryptography.exceptions import InvalidSignature, UnsupportedAlgorithm
from cryptography.hazmat.primitives import serialization

from verify import (HEX, KINDS, LIMIT, SLUG, SPKI, VERSION, Rejected, compact, fingerprint,
                    inspect, ordered, read, require, sha, signature, unique)

NAME = f"{SLUG}/{SLUG}"


def bounded(path, limit):
    require(path.is_file() and not path.is_symlink(), "expected a regular file")
    with path.open("rb") as stream:
        raw = stream.read(limit + 1)
    require(len(raw) <= limit, "oversized file")
    return raw


def publisher(folder, name):
    require(isinstance(name, str) and name and not name.startswith(("/", "\\")) and ":" not in name,
            "expected a relative key path")
    pem = bounded(folder / name, 4096).replace(b"\r\n", b"\n")
    key = serialization.load_pem_public_key(pem)
    pin = fingerprint(key)
    require(key.public_bytes(serialization.Encoding.PEM, SPKI) == pem, "expected one SPKI PEM")
    return key, pin


def fields(obj, *names):
    require(isinstance(obj, dict) and tuple(obj) == names, "unexpected fields or field order")
    return obj.values()


def numbers(version):
    return tuple(map(int, version.split(".")))


def accepts(constraint, version):
    if constraint[0] not in "^~":
        return constraint == version
    minimum = numbers(constraint[1:])
    chosen = numbers(version)
    keep = 2 if constraint[0] == "~" else 1 if minimum[0] else 2 if minimum[1] else 3
    return chosen >= minimum and chosen[:keep] == minimum[:keep]


def resolve(request, version):
    require(re.fullmatch(f"{NAME}@[~^]?{VERSION}", request) and re.fullmatch(VERSION, version),
            "invalid dependency reference")
    name, constraint = request.split("@")
    require(accepts(constraint, version), "incompatible version")
    return name + "@" + version


def parent_ports(required, contracts, records):
    require(isinstance(required, dict) and len(contracts) == len(required),
            "expected one contract per parent port")
    ports = {}
    previous = ""
    for row in contracts:
        port, ref = fields(row, "port", "ref")
        require(re.fullmatch(SLUG, port) and port > previous and port in required,
                "unknown, duplicate or unordered parent port")
        previous = port
        request = required[port]
        item, digest, signer = records[ref]
        require(item["kind"] == "Capability" and resolve(request, item["version"]) == ref,
                "wrong parent capability")
        # A dependency or another port can bring a newer compatible version
        # into the same offline catalog. Match the recipient's unpinned lookup.
        name, constraint = request.split("@")
        candidates = (m["version"] for m, _, _ in records.values()
                      if m["name"] == name and accepts(constraint, m["version"]))
        require(max(candidates, key=numbers) == item["version"], "parent contract selection differs")
        ports[port] = {"request": request, "ref": ref, "sha256": digest, "signer": signer}
    return ports


def inventory(root, adapters, records, contracts=None):
    manifest = records[root][0]
    require(manifest["kind"] == "Blueprint" and isinstance(manifest.get("exports"), dict)
            and manifest["exports"], "expected an exported blueprint")
    if contracts is None:
        require(not manifest.get("requires"), "expected a standalone blueprint")
        ports = {}
    else:
        ports = parent_ports(manifest.get("requires"), contracts, records)
    pins = ordered(manifest["metadata"]["orgkit.dependencies"], ("apiVersion", "selections"))
    selections = pins["selections"]
    require(pins["apiVersion"] == "orgkit/dependencies-v1" and isinstance(selections, dict)
            and 1 <= len(selections) <= 1024, "expected prepared dependency pins")
    chosen = {}
    for ref in adapters:
        require(records[ref][0]["kind"] == "Adapter", "expected an adapter")
    for request, pin in selections.items():
        ordered(pin, ("version", "sha256", "signer"))
        ref = resolve(request, pin["version"])
        item, digest, signer = records[ref]
        require(ref != root and item["kind"] != "Adapter" and digest == pin["sha256"]
                and signer == pin["signer"], "dependency pin mismatch")
        chosen[request] = ref
    expected = {root, *adapters, *chosen.values()}
    expected.update(port["ref"] for port in ports.values())
    require(expected == records.keys(), "unexpected release")

    # Follow the signed node and port requests without loading a provider.
    # Repeated instantiations count toward the same bound as separate nodes.
    remaining = 256

    def visit(ref, ancestors):
        nonlocal remaining
        remaining -= 1
        require(remaining >= 0 and len(ancestors) <= 24 and ref not in ancestors,
                "oversized or cyclic blueprint")
        item = records[ref][0]
        require(item["kind"] in {"Component", "Blueprint"}, "invalid node kind")
        used = set(item.get("provides", {}).values())
        require(all(records[chosen[r]][0]["kind"] == "Capability" for r in used),
                "expected capability pins")
        if item["kind"] == "Blueprint":
            for node in item["nodes"].values():
                used.add(node["use"])
                used.update(visit(chosen[node["use"]], ancestors + (ref,)))
            metadata = item.get("metadata", {})
            if "orgkit.dependencies" in metadata:
                scope = {"apiVersion": pins["apiVersion"], "selections": {r: selections[r] for r in used}}
                require(metadata["orgkit.dependencies"] == scope, "unused or conflicting pins")
        return used

    visit(root, ())
    return ports


def verify_transfer(path, expected, trust, part=False):
    """Return a report only after the whole transfer and all root selections pass."""
    try:
        raw = bounded(path, 32 * LIMIT)
        require(sha(raw) == expected, "transfer digest mismatch")
        data = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
        if part:
            version, root, contracts, items = fields(data, "apiVersion", "root", "contracts", "records")
            require(version == "orgkit/part-transfer-v1" and isinstance(contracts, list)
                    and 1 <= len(contracts) <= 100, "unsupported part transfer or contract count")
            adapters = []
        else:
            version, root, adapters, items = fields(data, "apiVersion", "root", "adapters", "records")
            require(version == "orgkit/transfer-v1", "unsupported transfer")
            require(isinstance(adapters, list) and len(adapters) <= 32
                    and adapters == sorted(set(adapters)), "invalid adapter list")
            contracts = None
        require(isinstance(items, list) and 1 <= len(items) <= 512, "invalid release count")
        require(compact(data) + b"\n" == raw, "noncanonical transfer")
        paths = read(trust)[0]
        keys, records = {}, {}
        previous = ""
        for item in items:
            entry, encoded = fields(item, "entry", "bytes")
            name, number, digest, sig = fields(entry, "name", "version", "sha256", "signature")
            require(re.fullmatch(NAME, name) and re.fullmatch(VERSION, number)
                    and re.fullmatch(HEX, digest), "invalid release identity")
            ref, namespace = name + "@" + number, name.split("/")[0]
            require(ref > previous, "duplicate or unsorted release")
            previous = ref
            if namespace not in keys:
                require(namespace in paths, "untrusted publisher")
                keys[namespace] = publisher(trust.parent, paths[namespace])
            key, pin = keys[namespace]
            key.verify(signature(sig), f"orgkit/v1\n{name}\n{number}\n{digest}\n".encode("ascii"))
            require(len(encoded) <= 4 * ((LIMIT + 2) // 3), "oversized manifest")
            content = base64.b64decode(encoded, validate=True)
            require(len(content) <= LIMIT and sha(content) == digest
                    and base64.b64encode(content).decode("ascii") == encoded, "invalid manifest bytes")
            manifest = json.loads(content.decode("utf-8"), object_pairs_hook=unique)
            inspect(manifest)
            require(manifest["apiVersion"] == "orgkit/v1" and manifest["kind"] in KINDS
                    and manifest["name"] == name and manifest["version"] == number, "mislabeled release")
            records[ref] = manifest, digest, pin
        ports = inventory(root, adapters, records, contracts)
        report = {"sha256": expected, "root": root, "adapters": adapters, "executed": False,
                  "fingerprints": {ns: pin for ns, (_, pin) in keys.items()},
                  "releases": {ref: row[1] for ref, row in records.items()}}
        if part:
            report["parentPorts"] = ports
        return report
    except Rejected:
        raise
    except InvalidSignature:
        raise Rejected("invalid signature") from None
    except (ValueError, TypeError, KeyError, AttributeError, RecursionError, OverflowError,
            UnsupportedAlgorithm, OSError):
        raise Rejected("invalid input, missing release or unreadable key") from None


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    cli.add_argument("--part", action="store_true", help="verify a blueprint part and its parent contracts")
    cli.add_argument("file", type=Path)
    cli.add_argument("sha256")
    cli.add_argument("trust", type=Path)
    args = cli.parse_args()
    try:
        result = verify_transfer(args.file, args.sha256, args.trust, part=args.part)
    except Rejected as error:
        cli.exit(1, f"Transfer rejected ({error})\n")
    print(json.dumps(result, indent=2))
