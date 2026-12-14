"""Synthetic plan comparisons with fixed JSON.stringify digests. No Node installation required."""

import copy
import json
import subprocess
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from handoff import compare_handoff
from verify import LIMIT, Rejected, compact, sha

READER = "tools/read@^1.0.0"
DATA = "tools/data@1.2.0"
SOURCE = "tools/source@~0.3.5"
REPORT = {"matched": True, "nodes": 1, "selections": 3, "ranges": 2, "executed": False}


def pin(version, digit):
    return {"version": version, "sha256": digit * 64, "signer": "b" * 64}


class Handoff(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        folder = Path(temp.name)
        self.draft = folder / "draft.json"
        self.plan = folder / "plan.json"
        self.inputs = folder / "inputs.json"
        self.pins = {READER: pin("1.3.0", "a"), DATA: pin("1.2.0", "c"), SOURCE: pin("0.3.7", "d")}
        deps = {"apiVersion": "orgkit/dependencies-v1", "selections": self.pins}
        self.root = {
            "apiVersion": "orgkit/v1", "kind": "Blueprint", "name": "org/demo",
            "version": "1.0.0", "title": "Équipe 🧪", "nodes": {"reader": {"use": READER}},
            "provides": {"data": DATA}, "exports": {"data": "reader.data"},
            "metadata": {"orgkit.dependencies": deps},
        }

    def prepare(self, inputs=None):
        raw = json.dumps(self.root, ensure_ascii=False, indent=2).encode("utf-8") + b"\n"
        self.draft.write_bytes(raw)
        self.expected = sha(raw)
        values = {} if inputs is None else inputs
        self.inputs.write_bytes(compact(values))
        selections = {r: {"version": p["version"], "sha256": p["sha256"]}
                      for r, p in self.pins.items()}
        lock = {"apiVersion": "orgkit/lock-v1", "selections": selections,
                "root": sha(compact({"root": self.root, "inputs": values})), "providers": {}}
        self.operator = {"blueprintSha256": self.expected, "lock": lock, "review": "private-token"}
        return lock

    def check(self, inputs=None):
        self.plan.write_bytes(compact(self.operator))
        return compare_handoff(self.draft, self.expected, self.plan, inputs)

    def test_plan_and_proposal_with_js_digests(self):
        lock = self.prepare()
        self.assertEqual(self.expected, "e5187e80ac165b987407affa386760cc7a803e08f21910bc808aa45a93230c3b")
        self.assertEqual(lock["root"], "a50af084781620a39dced6392136902b192a4dc71ac36d57c010355056bb5f97")
        self.assertEqual(self.check(), REPORT)
        values = {"count": 1, "title": "north\n汉"}
        lock = self.prepare(values)
        self.assertEqual(lock["root"], "e36b29c2cc47a76750a97de9e47a4da4529f367a654fbe9f8f5bbe877a613bcc")
        self.operator.update(root=self.root, inputs=values)
        self.assertEqual(self.check(self.inputs), REPORT)
        with self.assertRaises(Rejected):
            self.check()
        for field, altered in (("root", dict(reversed(self.root.items()))),
                               ("inputs", {**values, "count": True}),
                               ("inputs", dict(reversed(values.items())))):
            original = self.operator[field]
            self.operator[field] = altered
            with self.assertRaises(Rejected):
                self.check(self.inputs)
            self.operator[field] = original

    def test_independent_digest_and_exact_draft_bytes(self):
        self.prepare()
        raw = self.draft.read_bytes()
        self.operator["blueprintSha256"] = "0" * 64
        with self.assertRaises(Rejected):
            self.check()
        for altered in (raw.rstrip(), raw.replace(b"\n", b"\r\n"), compact(self.root),
                        raw.replace(b'"kind":', b'"kind": "Blueprint", "kind":')):
            self.draft.write_bytes(altered)
            self.expected = self.operator["blueprintSha256"] = sha(altered)
            with self.assertRaises(Rejected):
                self.check()
        self.prepare()
        original = self.expected
        self.expected = original.upper()
        with self.assertRaises(Rejected):
            self.check()
        self.pins[READER]["signer"] = "c" * 64
        self.prepare()
        self.expected = original
        with self.assertRaises(Rejected):
            self.check()

    def test_no_lock_drift(self):
        lock = self.prepare()
        selected = lock["selections"]
        row = selected[READER]
        for change in ({"version": "1.4.0"}, {"sha256": "f" * 64}, {"signer": "b" * 64}):
            selected[READER] = {**row, **change}
            with self.assertRaises(Rejected):
                self.check()
        selected[READER] = row
        selected["tools/read@1.3.0"] = row
        with self.assertRaises(Rejected):
            self.check()
        del selected["tools/read@1.3.0"]
        del selected[SOURCE]
        with self.assertRaises(Rejected):
            self.check()
        for field, value in (("apiVersion", "orgkit/lock-v2"), ("root", self.expected)):
            self.prepare()[field] = value
            with self.assertRaises(Rejected):
                self.check()

    def test_invalid_identity_and_selector_even_if_both_documents_agree(self):
        for ref, version in (("tools/read@^0.0.2", "0.0.3"), ("tools/bad@~1.1.0", "1.2.0"),
                             ("tools/a@^0.2.0", "0.3.0"), ("tools/a@^1.3.0", "1.2.9"),
                             ("tools/a@1.0.0", "1.0.1"), ("tools/a@*", "1.0.0"),
                             ("wrong@1.0.0", "1.0.0"), ("org/demo@1.0.0", "1.0.0"),
                             ("tools/read@1.3.0", "1.3.0")):
            self.pins[ref] = pin(version, "e")
            self.prepare()
            with self.assertRaises(Rejected):
                self.check()
            del self.pins[ref]
        for obj, field, invalid in ((self.root, "name", "bad"), (self.root, "version", "1.0"),
                                    (self.root["nodes"]["reader"], "use", "tools/read@1.3.0"),
                                    (self.root["provides"], "data", "tools/other@1.2.0"),
                                    (self.pins[SOURCE], "signer", "A" * 64),
                                    (self.pins[DATA], "sha256", "z" * 64)):
            original = obj[field]
            obj[field] = invalid
            self.prepare()
            with self.assertRaises(Rejected):
                self.check()
            obj[field] = original

    def test_ambiguous_json_and_bounds(self):
        values = {"0": True, "2": False, "labels": ["a", 9007199254740991]}
        self.prepare(values)
        self.assertEqual(self.check(self.inputs), REPORT)
        for value in ({"foo": 1, "0": 2}, {"2": True, "1": False}, {"n": 2**53},
                      {"n": 0.1}, {"constructor": False}, []):
            self.prepare(value)
            with self.assertRaises(Rejected):
                self.check(self.inputs)
        self.prepare({"n": 0})
        for raw in (b'{"n":-0}', b'{"n":0e0}', b'{"n":9,"n":0}', b'{"n":NaN}',
                    b'{"n":0}' + b' ' * LIMIT):
            self.inputs.write_bytes(raw)
            with self.assertRaises(Rejected):
                self.check(self.inputs)
        self.prepare()
        self.plan.write_bytes(b'{"review":"hidden",' + compact(self.operator)[1:])
        with self.assertRaises(Rejected):
            compare_handoff(self.draft, self.expected, self.plan)

    def test_cli_reports_only_counts_or_static_error(self):
        self.prepare({"internal": "private-input"})
        command = [sys.executable, "-B", str(Path(__file__).with_name("handoff.py")),
                   str(self.draft), self.expected, str(self.plan), "--inputs", str(self.inputs)]
        self.plan.write_bytes(compact(self.operator))
        result = subprocess.run(command, capture_output=True, check=True)
        self.assertEqual(json.loads(result.stdout), REPORT)
        self.assertEqual(result.stderr, b"")
        changed = copy.deepcopy(self.operator)
        changed["lock"]["selections"][READER]["sha256"] = "private-detail"
        self.plan.write_bytes(compact(changed))
        result = subprocess.run(command, capture_output=True)
        self.assertEqual((result.returncode, result.stdout), (1, b""))
        self.assertEqual(result.stderr.strip(), b"Handoff rejected (lock selections mismatch)")


if __name__ == "__main__":
    unittest.main()
