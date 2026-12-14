"""Transfer checks for the standalone Python adapter. All project data is temporary."""

import json
import os
import sqlite3
import unittest
from contextlib import closing
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

import tickets


REQUEST = {"apiVersion": "orgkit/provider-v1", "package": "partner/tickets", "version": "1.1.0"}
PORT = {"port": "history", "contract": "records/ticket-history@1.0.0"}
FIRST = {"project": "team-01", "commit": "a" * 40}
SECOND = {"project": "team-01", "commit": "b" * 64}


def receipt(number, head=FIRST, emitted=False):
    return {"number": number, **head, "delivery": f"{number:064x}", "emitted": emitted}


def sample():
    return {
        "observed": [FIRST.copy(), SECOND.copy()],
        "tickets": [receipt(1, SECOND, True), receipt(2)],
    }


def apply_request(head=FIRST, history=None, **options):
    request = {
        **REQUEST, "op": "apply", "dependencies": {"head": head},
        "inputs": {}, "operationId": str(uuid4()), **options,
    }
    if history is not None:
        request["migration"] = {**PORT, "snapshot": history}
    return request


def export():
    return tickets.snapshot({**REQUEST, "op": "snapshot", **PORT})["snapshot"]


def create(row, version="1.1.0"):
    return tickets.invoke({
        **REQUEST, "op": "invoke", "version": version, "port": "queue", "action": "open",
        "input": {"project": row["project"], "commit": row["commit"]}, "delivery": row["delivery"],
    })


class HistoryTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.addCleanup(os.chdir, Path.cwd())
        self.root = Path(directory.name)
        self.use("source")

    def use(self, name):
        path = self.root / name
        path.mkdir()
        os.chdir(path)

    def test_only_history_requires_a_replayable_announcement(self):
        legacy = apply_request(version="1.0.0")
        del legacy["operationId"]
        tickets.apply(legacy)
        create(receipt(1), "1.0.0")
        self.assertEqual(len(tickets.apply(legacy)["events"]), 1)

        create(receipt(2), "1.0.0")
        before = export()
        unsafe = apply_request(SECOND)
        del unsafe["operationId"]
        for _ in range(2):
            with self.assertRaises(ValueError):
                tickets.apply(unsafe)
            self.assertEqual(export(), before)

        durable = apply_request(SECOND)
        batch = tickets.apply(durable)
        self.assertEqual([event["data"]["number"] for event in batch["events"]], [2])
        self.assertEqual(tickets.apply(durable), batch)
        self.assertEqual(tickets.apply(unsafe)["events"], [])

    def test_existing_store_upgrade_transfer_and_return(self):
        # 1.0 observed the newer SHA first and left one event for reconciliation.
        old = "1.0.0"
        tickets.apply(apply_request(SECOND, version=old))
        ticket = create(receipt(1, SECOND), old)
        previous = apply_request(version=old)
        original = tickets.apply(previous)
        self.assertEqual(original["outputs"], {"queue": {"opened": 1}})
        create(receipt(2), old)
        self.assertEqual(tickets.apply(previous), original)
        self.assertEqual(export(), sample())

        upgraded = apply_request()
        result = tickets.apply(upgraded)
        self.assertEqual(result["outputs"], {"queue": {"opened": 2}, "history": {"pending": 0}})
        self.assertEqual([event["data"]["number"] for event in result["events"]], [2])
        self.assertEqual(create(receipt(1, SECOND)), ticket)
        later = create(receipt(3))
        self.assertEqual(tickets.apply(upgraded), result)
        data = export()
        expected = sample()
        expected["tickets"][1]["emitted"] = True
        expected["tickets"].append(receipt(3))
        self.assertEqual(json.dumps(data), json.dumps(expected))

        self.use("target")
        transfer = apply_request(history=data)
        initial = tickets.apply(transfer)
        self.assertEqual(initial, {
            "outputs": {"queue": {"opened": 3}, "history": {"pending": 1}}, "events": [],
        })
        self.assertEqual(tickets.apply(transfer), initial)
        self.assertEqual(json.dumps(export()), json.dumps(data))
        self.assertEqual(create(receipt(3)), later)
        with self.assertRaises(ValueError):
            create(receipt(3, SECOND))
        self.assertEqual(create(receipt(4, SECOND))["number"], 4)
        poll = apply_request()
        batch = tickets.apply(poll)
        self.assertEqual([event["data"]["number"] for event in batch["events"]], [3, 4])
        self.assertEqual(batch["outputs"]["history"], {"pending": 0})
        self.assertEqual(tickets.apply(apply_request())["events"], [])
        self.assertEqual(tickets.apply(poll), batch)
        before = export()
        self.assertEqual(tickets.apply(transfer), initial)
        self.assertEqual(export(), before)

        self.use("return")
        self.assertEqual(tickets.apply(apply_request(SECOND, before))["events"], [])
        self.assertEqual(tickets.apply(apply_request())["events"], [])
        self.assertEqual(create(receipt(1, SECOND)), ticket)
        self.assertEqual(json.dumps(export()), json.dumps(before))

    def test_import_never_replaces_existing_records_or_reuses_another_operation(self):
        request = apply_request(history=sample())
        tickets.apply(request)
        changed = deepcopy(request)
        changed["migration"]["snapshot"]["tickets"][1]["emitted"] = True
        unrelated = apply_request(operationId=request["operationId"])
        for bad in (changed, unrelated, apply_request(history=sample())):
            with self.assertRaises(ValueError):
                tickets.apply(bad)
        self.assertEqual(export(), sample())
        self.use("empty-queue")
        tickets.apply(unrelated)
        for bad in (request, apply_request(history=sample())):
            with self.assertRaises(ValueError):
                tickets.apply(bad)
        self.assertEqual(export(), {"observed": [FIRST], "tickets": []})
        self.use("empty-import")
        empty = {"observed": [FIRST], "tickets": []}
        self.assertEqual(tickets.apply(apply_request(history=empty)), {
            "outputs": {"queue": {"opened": 0}, "history": {"pending": 0}}, "events": [],
        })
        self.assertEqual(export(), empty)
        self.assertEqual(create(receipt(1))["number"], 1)

    def test_transfer_requires_explicit_version_port_contract_and_durable_operation(self):
        request = apply_request(history=sample())
        without_id = dict(request)
        del without_id["operationId"]
        for bad in [
            without_id, {**request, "version": "1.0.0"}, {**request, "version": "1.1.1"},
            {**request, "migration": None}, {**request, "migration": {}},
            apply_request({**FIRST, "commit": "f" * 40}, sample()),
            apply_request({**FIRST, "project": "team-02"}, sample()),
        ]:
            with self.assertRaises(ValueError):
                tickets.apply(bad)
        for fields in ({"port": "queue"}, {"contract": "records/ticket-history@1.0.1"}, {"extra": 0}):
            with self.assertRaises(ValueError):
                tickets.apply({**request, "migration": {**request["migration"], **fields}})
        self.assertFalse(Path("tickets.sqlite").exists())
        tickets.apply(request)
        for fields in ({"version": "1.0.0"}, {"port": "queue"}, {"contract": "records/other@1.0.0"}):
            with self.assertRaises(ValueError):
                tickets.snapshot({**REQUEST, "op": "snapshot", **PORT, **fields})
        with self.assertRaises(ValueError):
            tickets.apply(apply_request({**FIRST, "project": "team-02"}))
        self.assertEqual(export(), sample())

    def test_rejects_malformed_and_ambiguous_snapshots(self):
        malformed = [
            {}, [], {**sample(), "extra": 0}, {**sample(), "observed": []},
            {**sample(), "observed": [FIRST, FIRST]}, {**sample(), "observed": [SECOND, FIRST]},
            {**sample(), "observed": [FIRST, {**SECOND, "project": "other"}]},
            {**sample(), "observed": [FIRST, {**SECOND, "extra": 0}]},
            {**sample(), "observed": [FIRST, {**SECOND, "commit": "B" * 64}]},
            {**sample(), "observed": [FIRST, {**SECOND, "commit": "b" * 41}]},
            {**sample(), "tickets": [receipt(1), receipt(2, emitted=True)]},
            {**sample(), "tickets": [receipt(1), receipt(3)]},
            {**sample(), "tickets": [receipt(2), receipt(1)]},
            {**sample(), "tickets": [dict(reversed(list(receipt(1).items())))]},
        ]
        for fields in (
            {"number": True}, {"number": 0}, {"number": 2**53}, {"number": 1.0},
            {"commit": "f" * 40}, {"commit": []}, {"project": "other"}, {"extra": 0},
            {"delivery": "X" * 64}, {"delivery": "a" * 63}, {"delivery": receipt(2)["delivery"]},
            {"emitted": 1}, {"emitted": "true"},
        ):
            data = sample()
            data["tickets"][0].update(fields)
            malformed.append(data)
        for index, data in enumerate(malformed):
            with self.subTest(index=index), self.assertRaises(ValueError):
                tickets.apply(apply_request(history=data))
        self.assertFalse(Path("tickets.sqlite").exists())

    def test_failed_import_rolls_back_before_retry(self):
        request = apply_request(history=sample())
        with closing(sqlite3.connect("tickets.sqlite")) as db:
            db.executescript(
                "CREATE TABLE tickets(number INTEGER PRIMARY KEY, delivery TEXT UNIQUE NOT NULL, "
                "project TEXT NOT NULL, revision TEXT NOT NULL, emitted INTEGER NOT NULL DEFAULT 0);"
                "CREATE TRIGGER alter_import AFTER INSERT ON tickets "
                "BEGIN UPDATE tickets SET emitted=1 WHERE number=NEW.number; END;"
            )
            with self.assertRaises(ValueError):
                tickets.apply(request)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM tickets").fetchone(), (0,))
            db.execute("DROP TRIGGER alter_import")
        self.assertEqual(tickets.apply(request)["events"], [])
        self.assertEqual(export(), sample())

    def test_transfer_limits_do_not_truncate_exports_or_limit_normal_operation(self):
        heads = [{"project": FIRST["project"], "commit": f"{i:040x}"} for i in range(1025)]
        rows = [receipt(i, heads[0]) for i in range(1, 1026)]
        for data in (
            {"observed": heads, "tickets": []},
            {"observed": heads[:1], "tickets": rows},
        ):
            with self.assertRaises(ValueError):
                tickets.apply(apply_request(heads[0], data))
        for excess, head in (("observations", heads[-1]), ("receipts", heads[0])):
            self.use(excess)
            history = {"observed": heads[:-1], "tickets": rows[:-1]}
            initial = tickets.apply(apply_request(heads[0], history))
            self.assertEqual(initial["outputs"]["history"], {"pending": 1024})
            self.assertEqual(export(), history)
            extra = int(excess == "receipts")
            if extra:
                self.assertEqual(create(rows[-1])["number"], 1025)
            result = tickets.apply(apply_request(head))
            self.assertEqual(len(result["events"]), 100)
            self.assertEqual(result["outputs"]["history"]["pending"], 924 + extra)
            self.assertEqual(result["outputs"]["queue"]["opened"], 1024 + extra)
            with self.assertRaises(ValueError):
                export()


if __name__ == "__main__":
    unittest.main()
