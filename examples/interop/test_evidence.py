"""Local Ed25519 examples for the release statement profile. No registry or runner required."""

import base64
import copy
import json
import subprocess
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from evidence import verify_evidence
from verify import Rejected, SPKI, compact, fingerprint, sha

HEADER = b'{"alg":"Ed25519","typ":"application/vnd.in-toto+json"}'
PROFILE = "https://github.com/JanWein/OrgKit/blob/main/docs/behavior.md#releases-v1"


def encode(raw):
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def timestamp(offset=timedelta()):
    return (datetime.now(timezone.utc) + offset).isoformat(timespec="milliseconds").replace("+00:00", "Z")


class Evidence(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        folder = Path(temp.name)
        self.proof = folder / "proof.json"
        self.statement = folder / "statement.json"
        self.public = folder / "reviewer.pub"
        self.key = Ed25519PrivateKey.generate()
        self.pin = fingerprint(self.key.public_key())
        self.pem = self.key.public_key().public_bytes(serialization.Encoding.PEM, SPKI)
        self.public.write_bytes(self.pem)
        refs = ["acme/store@1.2.0", "adapters/node@1.0.0", "adapters/python@1.0.0", "api/order@1.0.0"]
        self.data = {
            "_type": "https://in-toto.io/Statement/v1", "predicateType": PROFILE,
            "subject": [{"name": ref, "digest": {"sha256": sha(ref.encode())}} for ref in refs],
            "predicate": {
                "contract": refs[3], "port": "orders",
                "suite": "1" * 64, "fixtures": "2" * 64, "blueprint": "3" * 64,
                "completed": timestamp(),
                "cases": [{"id": "empty", "lock": "4" * 64, "reads": 0, "events": None},
                          {"id": "open", "lock": "5" * 64, "reads": 8, "events": 100}],
                "publishers": [{"name": ref, "signer": "a" * 64} for ref in refs],
                "adapters": [{"provider": "acme/store", "release": refs[1], "runner": "node"},
                             {"provider": "vendor/queue", "release": refs[2], "runner": "python"}],
            },
        }

    def sign(self, raw, header=HEADER):
        protected, payload = encode(header), encode(raw)
        signature = self.key.sign((protected + "." + payload).encode("ascii"))
        return {"protected": protected, "payload": payload, "signature": encode(signature)}

    def check(self, data=None, *, proof=None, approved=None, review=None, reviewer=None):
        data = self.data if data is None else data
        raw = compact(data)
        envelope = proof if proof is not None else self.sign(raw)
        self.proof.write_bytes(envelope if isinstance(envelope, bytes) else compact(envelope))
        pretty = json.dumps(data, indent=2).encode() + b"\n"
        self.statement.write_bytes(pretty if approved is None else approved)
        return verify_evidence(self.proof, self.statement, review or sha(raw),
                               self.public, reviewer or self.pin)

    def test_exact_review_and_summary(self):
        self.public.write_bytes(self.pem.replace(b"\n", b"\r\n"))
        digest = sha(compact(self.data))
        self.assertEqual(self.check(), {
            "scope": "releases-v1", "fingerprint": self.pin, "review": digest,
            "subjects": 4, "publishers": 4, "adapters": 2, "cases": 2,
        })
        reordered = dict(reversed(self.data.items()))
        self.assertEqual(self.check(reordered)["review"], sha(compact(reordered)))
        with self.assertRaises(Rejected):
            self.check(approved=compact(reordered))
        with self.assertRaises(Rejected):
            self.check(review=digest.upper())
        with self.assertRaises(Rejected):
            self.check(review="0" * 64)
        with self.assertRaises(Rejected):
            self.check(reviewer="0" * 64)

    def test_one_dedicated_signer_and_valid_signature(self):
        for invalid in [self.pem + self.pem, b"extra\n" + self.pem, b"not a key"]:
            self.public.write_bytes(invalid)
            with self.assertRaises(Rejected):
                self.check()
        self.public.write_bytes(self.pem)
        proof = self.sign(compact(self.data))
        with self.assertRaises(Rejected):
            self.check(proof={**proof, "signature": encode(bytes(64))})
        self.data["predicate"]["publishers"][-1]["signer"] = self.pin
        with self.assertRaises(Rejected):
            self.check()

    def test_only_flattened_protected_ed25519(self):
        raw = compact(self.data)
        proof = self.sign(raw)
        for header in [HEADER.replace(b"Ed25519", b"EdDSA"), b'{"alg":"Ed25519"}',
                       b'{"typ":"application/vnd.in-toto+json","alg":"Ed25519"}', HEADER + b" ",
                       b'{"alg":"none",' + HEADER[1:], b'{"kid":"extra",' + HEADER[1:],
                       HEADER.replace(b"in-toto", b"other")]:
            with self.assertRaises(Rejected):
                self.check(proof=self.sign(raw, header))
        for extra in [{"header": {}}, {"signatures": []}, {"extra": True}]:
            with self.assertRaises(Rejected):
                self.check(proof={**proof, **extra})
        with self.assertRaises(Rejected):
            self.check(proof=b'{"payload":"extra",' + compact(proof)[1:])
        for field in proof:
            with self.assertRaises(Rejected):
                self.check(proof={**proof, field: proof[field] + "="})
        # A nonzero padding bit decodes to the very same signature bytes.
        alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
        sig = proof["signature"]
        alias = sig[:-1] + alphabet[alphabet.index(sig[-1]) + 1]
        self.assertEqual(base64.urlsafe_b64decode(sig + "=="), base64.urlsafe_b64decode(alias + "=="))
        with self.assertRaises(Rejected):
            self.check(proof={**proof, "signature": alias})

    def test_no_normalization_of_signed_payload(self):
        raw = compact(self.data)
        duplicate = b'{"_type":"other",' + raw[1:]
        for payload in [raw + b"\n", duplicate, raw.replace(b'"reads":0', b'"reads":-0'),
                        raw.replace(b'"reads":0', b'"reads":0e0'), b"x" * (384 * 1024 + 1)]:
            with self.assertRaises(Rejected):
                self.check(proof=self.sign(payload), review=sha(payload))
        with self.assertRaises(Rejected):
            self.check(approved=duplicate)
        with self.assertRaises(Rejected):
            self.check(approved=raw.replace(b'"reads":0', b'"reads":-0'))

    def test_expired_future_and_noncanonical_utc(self):
        for invalid in [timestamp(timedelta(days=-31)), timestamp(timedelta(minutes=10)),
                        timestamp().replace("Z", "+00:00"), "2025-02-29T00:00:00.000Z",
                        datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")]:
            self.data["predicate"]["completed"] = invalid
            with self.assertRaises(Rejected):
                self.check()

    def test_reject_invalid_profile_even_with_matching_review_and_signature(self):
        # Re-sign each malformed claim with the pinned key and approve those exact bytes.
        p = self.data["predicate"]
        subjects, cases = self.data["subject"], p["cases"]
        publishers, adapters = p["publishers"], p["adapters"]
        for obj, field, invalid in [
            (self.data, "_type", "other"), (self.data, "predicateType", PROFILE.replace("releases-", "")),
            (self.data, "subject", subjects[::-1]), (subjects[0]["digest"], "sha256", "z" * 64),
            (p, "suite", "A" * 64), (p, "fixtures", None), (p, "blueprint", True),
            (p, "contract", "api/missing@1.0.0"), (p, "port", "orders.full"),
            (p, "cases", []), (p, "cases", cases * 9), (cases[0], "id", cases[1]["id"]),
            (cases[1], "reads", True), (cases[1], "reads", 9), (cases[1], "events", 101),
            (cases[1], "events", False), (cases[0], "lock", "short"),
            (p, "publishers", publishers[:-1]), (p, "publishers", publishers[::-1]),
            (publishers[1], "signer", "bad"), (p, "adapters", []), (p, "adapters", adapters[::-1]),
            (adapters[1], "provider", adapters[0]["provider"]), (adapters[1], "runner", "remote"),
            (adapters[1], "release", adapters[0]["release"]),
            (adapters[0], "release", "adapters/other@1.0.0"),
        ]:
            with self.subTest(field=field):
                original = obj[field]
                obj[field] = invalid
                with self.assertRaises(Rejected):
                    self.check()
                obj[field] = original
        for obj in [self.data, p, subjects[0], subjects[0]["digest"], cases[0], publishers[0], adapters[0]]:
            obj["private"] = "hidden"
            with self.assertRaises(Rejected):
                self.check()
            del obj["private"]
        for ref in ["acme/store@^1.0.0", "acme/store@1.0", "acme/store@01.2.3", subjects[1]["name"]]:
            changed = copy.deepcopy(self.data)
            changed["subject"][0]["name"] = changed["predicate"]["publishers"][0]["name"] = ref
            with self.assertRaises(Rejected):
                self.check(changed)

    def test_cli_no_partial_or_private_output(self):
        report = self.check()
        cmd = [sys.executable, "-B", str(Path(__file__).with_name("evidence.py")), str(self.proof),
               str(self.statement), report["review"], str(self.public), self.pin]
        ok = subprocess.run(cmd, capture_output=True, check=True)
        self.assertEqual(json.loads(ok.stdout), report)
        self.assertEqual(ok.stderr, b"")
        self.statement.write_bytes(b'{"private":"not-for-output"}')
        bad = subprocess.run(cmd, capture_output=True)
        self.assertEqual((bad.returncode, bad.stdout), (1, b""))
        self.assertEqual(bad.stderr.strip(), b"Evidence rejected (statement review mismatch)")


if __name__ == "__main__":
    unittest.main()
