"""Compare a reviewed pinned draft and operator plan offline. No signature or grant checks."""

import argparse
import json
import re
from pathlib import Path

from transfer import NAME, bounded, resolve
from verify import (HEX, LIMIT, SLUG, VERSION, Rejected, compact, inspect, ordered,
                    require, sha, unique)


def integer(token):
    require(len(token) <= 17 and token != "-0" and abs(int(token)) < 2**53,
            "expected a safe integer")
    return int(token)


def unsupported(_):
    raise Rejected("unsupported number")


def js_object(pairs):
    # JSON.stringify puts array-index keys first in ascending numeric order.
    # Refuse a different order instead of guessing how a producer normalized it.
    obj = unique(pairs)
    last = -1
    for key in obj:
        if re.fullmatch(r"0|[1-9][0-9]{0,9}", key) and int(key) < 2**32 - 1:
            require(last < int(key), "unsupported object key order")
            last = int(key)
        else:
            last = 2**32
    return obj


def document(path, expected=None):
    raw = bounded(path, LIMIT)
    if expected is not None:
        require(sha(raw) == expected, "draft digest mismatch")
    value = json.loads(raw.decode("utf-8"), object_pairs_hook=js_object, parse_int=integer,
                       parse_float=unsupported, parse_constant=unsupported)
    require(isinstance(value, dict), "expected an object")
    inspect(value)
    if expected is not None:
        pretty = json.dumps(value, ensure_ascii=False, indent=2).encode("utf-8") + b"\n"
        require(raw == pretty, "expected OrgKit pretty draft bytes")
    return value


def projection(root):
    require(root["apiVersion"] == "orgkit/v1" and root["kind"] == "Blueprint"
            and re.fullmatch(NAME, root["name"]) and re.fullmatch(VERSION, root["version"]),
            "invalid draft identity")
    pins = ordered(root["metadata"]["orgkit.dependencies"], ("apiVersion", "selections"))
    selections = pins["selections"]
    require(pins["apiVersion"] == "orgkit/dependencies-v1" and isinstance(selections, dict)
            and 1 <= len(selections) <= 1024, "expected pinned dependencies")
    releases, projected = {}, {}
    for request, pin in selections.items():
        ordered(pin, ("version", "sha256", "signer"))
        ref = resolve(request, pin["version"])
        require(re.fullmatch(HEX, pin["sha256"]) and re.fullmatch(HEX, pin["signer"]),
                "invalid dependency digest or signer")
        require(ref != root["name"] + "@" + root["version"]
                and releases.setdefault(ref, pin) == pin, "conflicting release identity")
        # The v1 lock omits signers. They remain covered by the reviewed draft bytes.
        projected[request] = {"version": pin["version"], "sha256": pin["sha256"]}

    nodes = root["nodes"]
    require(isinstance(nodes, dict) and 1 <= len(nodes) <= 100, "invalid root node count")
    for name, node in nodes.items():
        require(re.fullmatch(SLUG, name) and isinstance(node, dict)
                and node["use"] in selections, "missing or invalid root node request")
    offers = root.get("provides", {})
    require(isinstance(offers, dict) and len(offers) <= 100, "invalid root offers")
    for port, ref in offers.items():
        require(re.fullmatch(SLUG, port) and re.fullmatch(f"{NAME}@{VERSION}", ref)
                and ref in selections, "missing or invalid root offer")
    return projected


def compare_handoff(path, expected, plan, inputs=None):
    """Compare local evidence only. The operator still resolves and authorizes every dependency."""
    try:
        require(re.fullmatch(HEX, expected), "expected lowercase SHA-256")
        root = document(path, expected)
        selections = projection(root)
        values = {} if inputs is None else document(inputs)
        operator = document(plan)
        require(operator["blueprintSha256"] == expected, "plan draft digest mismatch")
        lock = operator["lock"]
        require(lock["apiVersion"] == "orgkit/lock-v1", "unexpected lock format")
        require(lock["selections"] == selections, "lock selections mismatch")
        require(lock["root"] == sha(compact({"root": root, "inputs": values})),
                "lock root or inputs mismatch")
        for field, value in (("root", root), ("inputs", values)):
            if field in operator:
                # Dict equality loses insertion order and treats true as 1.
                require(compact(operator[field]) == compact(value), "proposal contents mismatch")
        return {"matched": True, "nodes": len(root["nodes"]), "selections": len(selections),
                "ranges": sum(request.split("@")[1][0] in "^~" for request in selections),
                "executed": False}
    except Rejected:
        raise
    except (ValueError, TypeError, KeyError, AttributeError, RecursionError, OverflowError, OSError):
        raise Rejected("invalid or unreadable handoff input") from None


class Parser(argparse.ArgumentParser):
    def error(self, message):
        self.exit(2, "Invalid handoff arguments\n")


if __name__ == "__main__":
    cli = Parser(description=__doc__, allow_abbrev=False)
    cli.add_argument("handoff", type=Path)
    cli.add_argument("expected_sha256")
    cli.add_argument("plan", type=Path)
    cli.add_argument("--inputs", type=Path, action="append")
    args = cli.parse_args()
    if args.inputs and len(args.inputs) > 1:
        cli.error("duplicate input file")
    try:
        report = compare_handoff(args.handoff, args.expected_sha256, args.plan,
                                 args.inputs[0] if args.inputs else None)
    except Rejected as error:
        cli.exit(1, f"Handoff rejected ({error})\n")
    print(json.dumps(report))
