"""Exercise valid signatures over both well-formed and deliberately misleading data."""

import base64
import hashlib
import json
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from verify import Rejected, fingerprint, verify


def compact(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


class SnapshotTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.listing = self.folder / "listing.json"
        self.key = Ed25519PrivateKey.generate()
        self.pin = fingerprint(self.key.public_key())
        self.pem = self.key.public_key().public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
        ).decode()
        self.manifest = {
            "apiVersion": "orgkit/v1", "kind": "Component",
            "name": "team/reader", "version": "1.0.0", "title": "Issue reader",
            "provider": "team/reader", "provides": {"data": "tools/issues@1.0.0"},
        }
        self.issue()

    def sign(self, value):
        return base64.b64encode(self.key.sign(value.encode())).decode()

    def issue(self, raw=None):
        raw = compact(self.manifest) if raw is None else raw
        digest = sha(raw)
        (self.folder / (digest + ".json")).write_bytes(raw)
        entry = {
            "name": "team/reader", "version": "1.0.0", "sha256": digest,
            "signature": self.sign(f"orgkit/v1\nteam/reader\n1.0.0\n{digest}\n"),
        }
        index = {"apiVersion": "orgkit/v1", "packages": [entry]}
        (self.folder / "index.json").write_bytes(compact(index))
        self.data = {
            "apiVersion": "orgkit/listing-v1", "namespace": "team", "owner": "Test 🌐",
            "license": "MIT", "source": "https://example.org/source",
            "location": "https://example.org/team",
            "expires": (datetime.now(timezone.utc) + timedelta(days=1)).isoformat(timespec="seconds"),
            "packages": [{
                "name": "team/reader", "version": "1.0.0", "title": "Issue reader",
                "offers": ["tools/issues@1.0.0"], "requires": [], "kind": "Component", "sha256": digest,
            }],
        }
        self.advertise()

    def advertise(self):
        self.envelope = {
            "data": self.data, "publicKey": self.pem,
            "signature": self.sign("orgkit/listing-v1\n" + sha(compact(self.data))),
        }
        self.listing.write_bytes(compact(self.envelope))

    def check(self, expected=None):
        return verify(self.folder, self.listing, "team", self.pin, expected)

    def test_exact_pin_survives_reordering_and_rejects_republication(self):
        expected = sha(compact(self.envelope))
        self.listing.write_text(json.dumps(self.envelope, sort_keys=True), encoding="utf-8")
        self.assertEqual(self.check(expected)["listing"], expected)
        self.data["owner"] = "Another operator"
        self.advertise()
        self.assertNotEqual(self.check()["listing"], expected)
        with self.assertRaisesRegex(Rejected, "digest mismatch"):
            self.check(expected)

    def test_signed_metadata_must_match_manifest(self):
        for field, value in [("kind", "Blueprint"), ("title", "Changed"), ("description", "Absent"),
                             ("requires", ["tools/messages@1.0.0"]), ("offers", [])]:
            with self.subTest(field=field), self.assertRaises(Rejected):
                self.issue()
                self.data["packages"][0][field] = value
                self.advertise()
                self.check()

    def test_signed_ambiguous_json_and_port_names(self):
        normal = compact(self.manifest)
        for bad in (b'{"title":"duplicate",' + normal[1:],
                    b'{"a":1e9999,' + normal[1:],
                    b'{"a":NaN,' + normal[1:],
                    b'{"a":"\\ud800",' + normal[1:],
                    b'{"constructor":true,' + normal[1:],
                    b'{"a":' + b"[" * 45 + b"]" * 45 + b"," + normal[1:],
                    normal.replace(b'"data"', b'"invalid.port"')):
            with self.subTest(case=bad[:30]), self.assertRaises(Rejected):
                self.issue(bad)
                self.check()

    def test_invalid_freshness_or_service_address(self):
        for field, value in [
            ("expires", "2000-01-01T00:00:00Z"), ("expires", "2080-01-01T00:00:00"),
            ("expires", "2080-01-01T00:00:00+00:75"), ("location", "http://example.org/team"),
            ("location", "https://example.org?x=1"), ("location", "https://reader@example.org/"),
            ("location", "file:///example"), ("location", "https://example.org:90000/"),
            ("owner", "🌐" * 251),
        ]:
            with self.subTest(field=field, value=value[:20]), self.assertRaises(Rejected):
                self.issue()
                self.data[field] = value
                self.advertise()
                self.check()

    def test_ambiguous_key_or_signature(self):
        for field, value in [("publicKey", self.pem + self.pem), ("signature", "!"),
                             ("signature", self.envelope["signature"] + "\n"), ("signature", None)]:
            with self.subTest(field=field), self.assertRaises(Rejected):
                self.listing.write_bytes(compact({**self.envelope, field: value}))
                self.check()

    def test_duplicate_json_and_oversized_input(self):
        original = self.listing.read_bytes()
        for bad in (b'{"data":{},' + original[1:], original + b" " * 1048576):
            with self.assertRaises(Rejected):
                self.listing.write_bytes(bad)
                self.check()

    def test_symlink_blob_is_rejected(self):
        blob = self.folder / (self.data["packages"][0]["sha256"] + ".json")
        target = self.folder / "other.json"
        blob.rename(target)
        try:
            blob.symlink_to(target)
        except OSError:
            self.skipTest("local filesystem does not permit unprivileged symlinks")
        with self.assertRaises(Rejected):
            self.check()


if __name__ == "__main__":
    unittest.main()
