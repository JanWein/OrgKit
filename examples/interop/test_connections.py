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


def worker_binding(worker_pin, connection):
    return digest(["orgkit/worker-connection-v1", worker_pin, connection])


class ConnectionVectors(unittest.TestCase):
    def test_pins(self):
        source = Path(__file__).with_name("connection-vectors.json")
        vectors = json.loads(source.read_text(encoding="utf-8"))
        self.assertTrue(vectors)
        for case in vectors:
            with self.subTest(label=case["label"]):
                reordered = {key: dict(reversed(list(case.get(key, {}).items()))) for key in MAPS}
                for refs in (case, reordered):
                    pin = connection_pin(case["provider"], case["package"], case["id"], refs)
                    self.assertEqual(pin, case["connection"])
                    self.assertEqual(worker_binding(case["workerPin"], pin), case["workerBinding"])


if __name__ == "__main__":
    unittest.main()
