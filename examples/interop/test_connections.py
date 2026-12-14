"""Check resource connection pins with python -B examples/interop/test_connections.py."""

import hashlib
import json
import unittest
from pathlib import Path


MAPS = ("secrets", "secretFiles", "paths")


def digest(value):
    encoded = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def connection_pin(provider, package, resource_id, references):
    """The execution host has already resolved paths. Preserve their exact text."""
    pairs = [sorted(references.get(key, {}).items()) for key in MAPS]
    return digest(["orgkit/connection-v1", provider, package, resource_id, *pairs])


def destination_pin(pin, destination):
    """Hash the approved URL exactly as supplied, including any trailing slash."""
    if destination is None:
        return pin
    return digest(["orgkit/connection-destination-v1", pin, destination])


def worker_binding(worker_pin, connection):
    return digest(["orgkit/worker-connection-v1", worker_pin, connection])


class ConnectionVectors(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        source = Path(__file__).with_name("connection-vectors.json")
        cls.vectors = json.loads(source.read_text(encoding="utf-8"))

    def test_pins(self):
        for case in self.vectors:
            with self.subTest(label=case["label"]):
                reordered = {key: dict(reversed(list(case.get(key, {}).items()))) for key in MAPS}
                for refs in (case, reordered):
                    pin = connection_pin(case["provider"], case["package"], case["id"], refs)
                    self.assertEqual(pin, case.get("pin", case["connection"]))
                    connection = destination_pin(pin, case.get("destination"))
                    self.assertEqual(connection, case["connection"])
                    self.assertEqual(worker_binding(case["workerPin"], connection), case["workerBinding"])

    def test_changing_only_the_url_changes_both_runtime_digests(self):
        cases = {case["label"]: case for case in self.vectors}
        base = cases["environment"]
        variations = [cases["destination-alpha"], cases["destination-beta"]]
        for case in variations:
            self.assertEqual(case["pin"], base["connection"])
            self.assertEqual(case["workerPin"], base["workerPin"])
        for key in ("connection", "workerBinding"):
            self.assertEqual(len({case[key] for case in [base, *variations]}), 3)


if __name__ == "__main__":
    unittest.main()
