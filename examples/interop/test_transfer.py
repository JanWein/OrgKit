"""Synthetic, independently signed transfer vectors. No Node installation required."""

import base64
import copy
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from transfer import verify_transfer
from verify import LIMIT, SPKI, Rejected, compact, fingerprint, sha


def b64(data):
    return base64.b64encode(data).decode("ascii")


class Transfer(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        folder = Path(temp.name)
        self.archive, self.trust = folder / "file.json", folder / "trust.json"
        self.keys = {ns: Ed25519PrivateKey.generate() for ns in ("org", "tools")}
        for ns, key in self.keys.items():
            pem = key.public_key().public_bytes(serialization.Encoding.PEM, SPKI)
            (folder / (ns + ".pub")).write_bytes(pem.replace(b"\n", b"\r\n"))
        self.trust.write_bytes(compact({ns: ns + ".pub" for ns in self.keys}))
        self.cap = self.record("tools/data", "Capability", schema={"type": "string"})
        self.reader = self.record("tools/read", "Component", provider="tools/read",
                                  provides={"data": "tools/data@1.0.0"})
        self.adapter = self.record("tools/local", "Adapter", runner="node", content=b64(b"throw 1"),
                                   sha256=sha(b"throw 1"))
        self.pins = {"tools/" + name + "@" + version: {
            "version": "1.0.0", "sha256": item["entry"]["sha256"],
            "signer": fingerprint(self.keys["tools"].public_key())
        } for name, version, item in (("read", "^1.0.0", self.reader), ("data", "1.0.0", self.cap))}

    def record(self, name, kind, **extra):
        data = dict(apiVersion="orgkit/v1", kind=kind, name=name, title=kind, version="1.0.0", **extra)
        raw = compact(data) + b"\r\n"
        msg = f"orgkit/v1\n{name}\n1.0.0\n{sha(raw)}\n".encode()
        sig = self.keys[name.split("/")[0]].sign(msg)
        return {"entry": dict(name=name, version="1.0.0", sha256=sha(raw), signature=b64(sig)),
                "bytes": b64(raw)}

    def archive_data(self):
        pins = {"apiVersion": "orgkit/dependencies-v1", "selections": self.pins}
        root = self.record("org/app", "Blueprint", exports={"data": "reader.data"},
                           provides={"data": "tools/data@1.0.0"}, metadata={"orgkit.dependencies": pins},
                           nodes={"reader": {"use": "tools/read@^1.0.0"}})
        return dict(apiVersion="orgkit/transfer-v1", root="org/app@1.0.0",
                    adapters=["tools/local@1.0.0"], records=[root, self.cap, self.adapter, self.reader])

    def check(self, data, digest=None):
        raw = data if isinstance(data, bytes) else compact(data) + b"\n"
        self.archive.write_bytes(raw)
        return verify_transfer(self.archive, digest or sha(raw), self.trust)

    def test_exact_bytes_and_separate_publishers(self):
        report = self.check(self.archive_data())
        self.assertFalse(report["executed"])
        self.assertEqual(len(report["releases"]), 4)
        self.assertEqual(report["fingerprints"], {ns: fingerprint(k.public_key())
                                                 for ns, k in self.keys.items()})
        with self.assertRaises(Rejected):
            self.check(self.archive_data(), "0" * 64)
        self.trust.write_bytes(compact({"org": "tools.pub", "tools": "tools.pub"}))
        with self.assertRaises(Rejected):
            self.check(self.archive_data())

    def test_inventory_and_signature(self):
        data = self.archive_data()
        rows = data["records"]
        for records in [rows[:-1], rows[::-1], rows + [rows[-1]],
                        rows + [self.record("tools/spare", "Component")]]:
            with self.assertRaises(Rejected):
                self.check({**data, "records": records})
        for adapters in ([], ["tools/read@1.0.0"], data["adapters"] * 2):
            with self.assertRaises(Rejected):
                self.check({**data, "adapters": adapters})
        for field in ("signature", "bytes"):
            altered = copy.deepcopy(data)
            rec = altered["records"][0]
            obj = rec["entry"] if field == "signature" else rec
            obj[field] = "!" + obj[field][1:]
            with self.assertRaises(Rejected):
                self.check(altered)

    def test_signed_conflicts(self):
        request = "tools/read@^1.0.0"
        for field in ("signer", "sha256", "version"):
            original = self.pins[request][field]
            self.pins[request][field] = "2.0.0" if field == "version" else "0" * 64
            with self.assertRaises(Rejected):
                self.check(self.archive_data())
            self.pins[request][field] = original
        self.pins["tools/read@1.0.0"] = self.pins[request]
        with self.assertRaises(Rejected):
            self.check(self.archive_data())
        del self.pins[request]
        with self.assertRaises(Rejected):
            self.check(self.archive_data())

    def test_wire_format(self):
        raw = compact(self.archive_data())
        for invalid in [raw, raw + b"\r\n", b'{"root":"extra",' + raw[1:] + b"\n",
                        compact(dict(reversed(self.archive_data().items()))) + b"\n"]:
            with self.assertRaises(Rejected):
                self.check(invalid)
        self.adapter["bytes"] = b64(b" " * (LIMIT + 1))
        with self.assertRaises(Rejected):
            self.check(self.archive_data())


if __name__ == "__main__":
    unittest.main()
