"""Exercise the standalone Python handlers with no OrgKit installation or network."""

import os
import sqlite3
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

import tickets


REQUEST = {"apiVersion": "orgkit/provider-v1", "package": "partner/tickets", "version": "1.0.0"}
FIRST = {"project": "team-01", "commit": "a" * 40}
SECOND = {"project": "team-01", "commit": "b" * 64}


def observe(head=FIRST, operation=None):
    return tickets.apply({
        **REQUEST, "op": "apply", "inputs": {}, "dependencies": {"head": head},
        "operationId": operation if operation is not None else str(uuid4()),
    })


def create(head=FIRST, delivery="1" * 64):
    return tickets.invoke({
        **REQUEST, "op": "invoke", "port": "queue", "action": "open",
        "delivery": delivery, "input": head,
    })


def recent():
    return tickets.invoke({
        **REQUEST, "op": "invoke", "port": "queue", "action": "recent", "input": {},
    })


class TicketTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(directory.name)

    def test_disconnect_preserves_operator_data_and_receipts(self):
        status = {**REQUEST, "op": "status"}
        destroy = {**REQUEST, "op": "destroy"}
        self.assertEqual(tickets.status(status), {"healthy": False})
        self.assertEqual(tickets.destroy(destroy), {})
        with self.assertRaises(ValueError):
            create()
        self.assertFalse(Path("tickets.sqlite").exists())
        self.assertEqual(observe(), {"outputs": {"queue": {"opened": 0}}, "events": []})
        self.assertEqual(tickets.status(status), {"healthy": True})
        ticket = create()
        self.assertEqual(ticket, {**FIRST, "number": 1})
        batch = observe()
        self.assertEqual(batch["outputs"], {"queue": {"opened": 1}})
        self.assertEqual(batch["events"], [{
            "port": "queue", "event": "created",
            "data": {**ticket, "text": f"team-01 · Review ticket #1 opened for commit {FIRST['commit']}."},
        }])
        self.assertEqual(tickets.destroy(destroy), {})
        self.assertEqual(tickets.destroy(destroy), {})
        self.assertEqual(observe()["events"], [])
        self.assertEqual(create(), ticket)
        self.assertEqual(recent(), [ticket])

    def test_only_observed_revisions_and_valid_deliveries_can_open_tickets(self):
        observe()
        for head in (SECOND, {**FIRST, "project": "other"}, {**FIRST, "text": "injected"}):
            with self.assertRaisesRegex(ValueError, "^Invalid ticket request$"):
                create(head)
        for delivery in (None, 42, "a" * 63, "a" * 65, "A" * 64, "z" * 64):
            with self.assertRaisesRegex(ValueError, "^Invalid ticket request$"):
                create(delivery=delivery)
        for head in (
            None, {}, {**FIRST, "project": "../test"}, {**FIRST, "project": "x" * 49},
            {**FIRST, "commit": "Z" * 40}, {**FIRST, "commit": "a" * 41},
        ):
            with self.assertRaisesRegex(ValueError, "^Invalid ticket request$"):
                observe(head)
        self.assertEqual(recent(), [])
        observe(SECOND)
        ticket = create()
        self.assertEqual(create(dict(reversed(list(FIRST.items())))), ticket)
        with self.assertRaisesRegex(ValueError, "^Invalid ticket request$"):
            create(SECOND)
        self.assertEqual(recent(), [ticket])

    def test_operation_replay_returns_the_original_batch_even_after_later_applies(self):
        observe()
        create()
        operation = str(uuid4())
        original = observe(operation=operation)
        self.assertEqual(observe(SECOND, operation), original)
        with self.assertRaises(ValueError):
            create(SECOND, "2" * 64)
        observe(SECOND)
        later = create(SECOND, "2" * 64)
        self.assertEqual(observe(SECOND, operation), original)
        next_batch = observe(SECOND)
        self.assertEqual(next_batch["outputs"]["queue"]["opened"], 2)
        self.assertEqual([e["data"]["number"] for e in next_batch["events"]], [later["number"]])
        self.assertEqual(observe(operation=operation), original)
        self.assertEqual(observe()["events"], [])

    def test_pending_events_and_observations_roll_back_with_a_failed_apply(self):
        observe()
        create()
        with closing(sqlite3.connect("tickets.sqlite")) as db:
            db.execute(
                "CREATE TRIGGER stop_save BEFORE INSERT ON operations "
                "BEGIN SELECT RAISE(ABORT, 'internal details'); END"
            )
            with self.assertRaisesRegex(ValueError, "^Ticket store unavailable$"):
                observe(SECOND)
            db.execute("DROP TRIGGER stop_save")
        with self.assertRaises(ValueError):
            create(SECOND, "2" * 64)
        self.assertEqual(len(observe()["events"]), 1)
        self.assertEqual(observe()["events"], [])

    def test_concurrent_retries_have_one_receipt(self):
        observe()
        with ThreadPoolExecutor(max_workers=4) as pool:
            replies = list(pool.map(create, [FIRST] * 8))
        self.assertEqual(replies, [{**FIRST, "number": 1}] * 8)
        self.assertEqual(recent(), [replies[0]])
        self.assertEqual(len(observe()["events"]), 1)

    def test_recent_is_newest_first_and_events_are_oldest_first_in_bounded_batches(self):
        observe()
        for n in range(1, 102):
            self.assertEqual(create(delivery=f"{n:064x}")["number"], n)
        self.assertEqual([ticket["number"] for ticket in recent()], list(range(101, 81, -1)))
        for expected in (list(range(1, 101)), [101], []):
            batch = observe()
            self.assertEqual(batch["outputs"]["queue"]["opened"], 101)
            self.assertEqual([e["data"]["number"] for e in batch["events"]], expected)


if __name__ == "__main__":
    unittest.main()
