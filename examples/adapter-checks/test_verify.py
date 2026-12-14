"""Self-contained adapter proof vectors. No provider, network or Node runtime needed."""

import base64
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey

from verify import verify

SPKI = serialization.PublicFormat.SubjectPublicKeyInfo
HEADER = b'{"alg":"Ed25519","typ":"application/vnd.in-toto+json"}'


def compact(value, **options):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), **options).encode()


def stamp(when):
    return when.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def encode(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


class ProofTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.plan, self.proof, self.key = self.files = [Path(folder.name) / f for f in ("plan", "proof", "key")]
        self.signer = Ed25519PrivateKey.generate()
        public = self.signer.public_key()
        self.key.write_bytes(public.public_bytes(serialization.Encoding.PEM, SPKI).replace(b"\n", b"\r\n"))
        self.fingerprint = hashlib.sha256(public.public_bytes(serialization.Encoding.DER, SPKI)).hexdigest()
        self.now = datetime.now(timezone.utc)
        self.statement = {
            "_type": "https://in-toto.io/Statement/v1",
            "predicateType": "https://github.com/JanWein/OrgKit/blob/main/examples/adapter-checks/README.md#v1",
            "subject": [{"name": "example/tickets@1.2.3", "digest": {"sha256": "a" * 64}},
                        {"name": "adapter", "digest": {"sha256": "b" * 64}}],
            "predicate": {"suite": "c" * 64, "cases": [{"id": "prüfen", "reads": 1}]},
        }
        self.prepare(self.statement)

    def prepare(self, statement):
        self.approval = hashlib.sha256(compact(statement)).hexdigest()
        self.plan.write_bytes(compact({"approval": self.approval, "statement": statement}))
        self.report = deepcopy(statement)
        self.report["predicate"]["completed"] = stamp(self.now)
        self.envelope = self.sign(compact(self.report))

    def sign(self, raw, header=HEADER):
        protected, payload = encode(header), encode(raw)
        signature = self.signer.sign(f"{protected}.{payload}".encode())
        proof = dict(protected=protected, payload=payload, signature=encode(signature))
        self.proof.write_bytes(compact(proof))
        return proof

    def rejected(self):
        with self.assertRaises((ValueError, InvalidSignature)):
            verify(*self.files, now=self.now)

    def test_cli_and_object_order(self):
        self.sign(compact(self.report, sort_keys=True))
        cmd = [sys.executable, "-B", Path(__file__).with_name("verify.py"), *self.files]
        result = subprocess.check_output(cmd, timeout=30)
        self.assertEqual(json.loads(result), {"verified": True, "verifier": self.fingerprint,
                                             "approval": self.approval})
        self.plan.write_bytes(compact(json.loads(self.plan.read_bytes()), sort_keys=True))
        self.rejected()  # The approval binds original plan property order.
        bad = subprocess.run(cmd, capture_output=True, timeout=30)
        self.assertNotEqual(bad.returncode, 0)
        self.assertEqual(bad.stdout, b"")
        self.assertNotIn(b"Traceback", bad.stderr)

    def test_resigned_changes(self):
        raw = compact(self.report)
        for changed in (raw.replace(b"a" * 64, b"d" * 64), raw.replace(b"1.2.3", b"1.2.4"),
                        raw.replace(b'"suite":', b'"extra":1,"suite":'), b'{"extra":1,' + raw[1:],
                        raw.replace(b'"completed":', b'"when":'), raw.replace(b'"reads":1', b'"reads":1,"reads":1'),
                        *(raw.replace(b'"reads":1', b'"reads":' + x) for x in (b"2", b"true", b"1.0", b"null"))):
            self.sign(changed)
            self.rejected()

    def test_plan_constraints_even_with_matching_signature(self):
        for change in ({"_type": "wrong"}, {"predicateType": "other"}, {"extra": "value"},
                       {"subject": self.statement["subject"][::-1]}, {"predicate": {"value": 2**53}},
                       {"predicate": {"completed": stamp(self.now)}}, {"predicate": {"constructor": "bad"}}):
            self.prepare(self.statement | change)
            self.rejected()

    def test_exact_freshness_limits(self):
        for cutoff in (-timedelta(days=30), timedelta(seconds=60)):
            self.report["predicate"]["completed"] = stamp(self.now + cutoff)
            self.sign(compact(self.report))
            self.assertTrue(verify(*self.files, now=self.now)["verified"])
        for invalid in (stamp(self.now - timedelta(days=30, milliseconds=1)),
                        stamp(self.now + timedelta(seconds=60, milliseconds=1)),
                        stamp(self.now)[:-5] + "Z", stamp(self.now)[:-1] + "+00:00", "2026-02-31T12:00:00.000Z"):
            self.report["predicate"]["completed"] = invalid
            self.sign(compact(self.report))
            self.rejected()

    def test_jws_boundaries(self):
        for header in (HEADER.replace(b"Ed25519", b"EdDSA"), HEADER.replace(b"in-toto", b"json"),
                       b'{"kid":"unexpected",' + HEADER[1:], b'{"alg":"Ed25519",' + HEADER[1:]):
            self.sign(compact(self.report), header)
            self.rejected()
        signature = self.envelope["signature"]
        alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
        alternate = signature[:-1] + alphabet[alphabet.index(signature[-1]) ^ 1]
        for change in ({"header": {}}, {"signature": alternate}, {"payload": self.envelope["payload"] + "="},
                       {"payload": encode(compact(self.report, sort_keys=True))}):
            self.proof.write_bytes(compact(self.envelope | change))
            self.rejected()

    def test_duplicate_keys_and_limits(self):
        for path in self.files:
            original = path.read_bytes()
            if path != self.key:
                path.write_bytes(b'{' + original[1:original.index(b',') + 1] + original[1:])
                self.rejected()
            path.write_bytes(original.ljust(1024 * 1024 + 1, b" "))
            self.rejected()
            path.write_bytes(original)

    def test_one_trusted_ed25519_public_key(self):
        for key in (Ed25519PrivateKey.generate(), X25519PrivateKey.generate()):
            self.key.write_bytes(key.public_key().public_bytes(serialization.Encoding.PEM, SPKI))
            self.rejected()
        self.key.write_bytes(2 * self.signer.public_key().public_bytes(serialization.Encoding.PEM, SPKI))
        self.rejected()
        self.key.write_bytes(self.signer.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                                        serialization.NoEncryption()))
        self.rejected()


if __name__ == "__main__":
    unittest.main()
