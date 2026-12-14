"""Verify signed blueprint parts and their parent contracts without Node.js."""

import base64
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "examples/interop"))
from transfer import verify_transfer
from verify import SPKI, Rejected, compact, fingerprint, sha


class PartReader(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.keys = {ns: Ed25519PrivateKey.generate() for ns in ("org", "tools")}
        for ns, key in self.keys.items():
            (self.folder / ns).write_bytes(key.public_key().public_bytes(serialization.Encoding.PEM, SPKI))
        self.trust = self.folder / "trust.json"
        self.trust.write_bytes(compact({ns: ns for ns in self.keys}))

    def record(self, name, version, kind, **fields):
        raw = compact(dict(apiVersion="orgkit/v1", kind=kind, name=name, version=version,
                           title=kind, **fields)) + b"\n"
        message = f"orgkit/v1\n{name}\n{version}\n{sha(raw)}\n".encode()
        signature = self.keys[name.split("/")[0]].sign(message)
        entry = dict(name=name, version=version, sha256=sha(raw),
                     signature=base64.b64encode(signature).decode())
        return dict(entry=entry, bytes=base64.b64encode(raw).decode())

    def part(self, request="tools/data@~1.2.0", selected="tools/data@1.2.10", *,
             fixed="tools/data@1.2.10", exported=True):
        # Both versions remain in the archive even when the range selects the wrong one.
        old, new = [self.record("tools/data", v, "Capability", schema={"type": "string"})
                    for v in ("1.2.9", "1.2.10")]
        requires = {"fixed": fixed, "input": request}
        provides = {"data": "tools/data@1.2.9"}
        reader = self.record("tools/read", "1.0.0", "Component", provider="tools/read",
                             requires=requires, provides=provides)
        signer = fingerprint(self.keys["tools"].public_key())
        pins = {ref: dict(version=row["entry"]["version"], sha256=row["entry"]["sha256"], signer=signer)
                for ref, row in (("tools/data@1.2.9", old), ("tools/read@1.0.0", reader))}
        node = dict(use="tools/read@1.0.0", bindings={k: "$parent." + k for k in requires})
        root = self.record("org/desk", "1.0.0", "Blueprint", requires=requires, provides=provides,
                           nodes={"reader": node}, exports={"data": "reader.data"} if exported else {},
                           metadata={"orgkit.dependencies": dict(apiVersion="orgkit/dependencies-v1",
                                                                 selections=pins)})
        return dict(apiVersion="orgkit/part-transfer-v1", root="org/desk@1.0.0",
                    contracts=[dict(port="fixed", ref=requires["fixed"]), dict(port="input", ref=selected)],
                    records=[root, new, old, reader])

    def check(self, data, part=True):
        path = self.folder / "part.json"
        raw = compact(data) + b"\n"
        path.write_bytes(raw)
        return verify_transfer(path, sha(raw), self.trust, part=part)

    def test_contract_selection_and_shared_pins(self):
        for version in ("~1.2.0", "^1.2.0", "1.2.9"):
            chosen = "tools/data@" + ("1.2.9" if version == "1.2.9" else "1.2.10")
            request = "tools/data@" + version
            report = self.check(self.part(request, chosen))
            self.assertEqual(report["parentPorts"]["input"], dict(
                request=request, ref=chosen, sha256=report["releases"][chosen],
                signer=fingerprint(self.keys["tools"].public_key())))
            self.assertEqual(report["adapters"], [])
            self.assertFalse(report["executed"])

    def test_reject_incorrect_contract_choice(self):
        for request, selected in (("tools/data@~1.2.0", "tools/data@1.2.9"),
                                  ("tools/data@^1.2.0", "tools/data@1.2.9"),
                                  ("tools/data@1.2.9", "tools/data@1.2.10"),
                                  ("tools/read@1.0.0", "tools/read@1.0.0")):
            with self.subTest(request=request), self.assertRaises(Rejected):
                self.check(self.part(request, selected))

    def test_strict_envelope_and_inventory(self):
        data = self.part()
        a, b = data["contracts"]
        spare = self.record("tools/spare", "1.0.0", "Capability", schema={"type": "string"})
        with self.assertRaises(Rejected):
            self.check(data, part=False)
        for contracts in ([], [a], [b, a], [a, a], [a, a, b], [a, dict(port="other", ref=a["ref"])]):
            with self.subTest(contracts=contracts), self.assertRaises(Rejected):
                self.check(dict(data, contracts=contracts))
        with self.assertRaises(Rejected):
            self.check(dict(data, adapters=[]))
        with self.assertRaises(Rejected):
            self.check(dict(data, records=data["records"] + [spare]))

    def test_require_exports_and_explicit_part_mode(self):
        with self.assertRaises(Rejected):
            self.check(self.part(exported=False))
        # All contracts also occur in dependency pins. Only the signed root's
        # requirements distinguish this inventory from a standalone blueprint.
        ref = "tools/data@1.2.9"
        data = self.part(ref, ref, fixed=ref)
        data["records"].pop(1)
        self.check(data)
        standalone = dict(apiVersion="orgkit/transfer-v1", root=data["root"],
                          adapters=[], records=data["records"])
        with self.assertRaises(Rejected):
            self.check(standalone, part=False)


if __name__ == "__main__":
    unittest.main()
