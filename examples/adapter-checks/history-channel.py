# SPDX-License-Identifier: MIT
"""SQLite handlers for partner/channel 1.1.0 with portable delivery receipts."""

import hashlib
import json
import re
import sqlite3
import uuid
from contextlib import closing, contextmanager
from pathlib import Path


_LIMIT = 512
_SAFE_INT = 2**53 - 1


def _check(condition):
    if not condition:
        raise ValueError("Invalid channel request")


def _component(request, *, applying=False):
    _check(isinstance(request, dict) and request.get("package") == "partner/channel")
    _check(request.get("version") == "1.1.0" and (applying or "migration" not in request))


def _history_port(value):
    _check(isinstance(value, dict) and value.get("port") == "history")
    _check(value.get("contract") == "records/channel-history@1.0.0")


def _project(value):
    _check(isinstance(value, str) and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}", value))
    return value


def _identifier(value):
    _check(isinstance(value, str) and re.fullmatch(r"[!-~]{1,128}", value))


def _notice(delivery, commit, number):
    _check(isinstance(delivery, str) and re.fullmatch(r"[a-f0-9]{64}", delivery))
    _check(isinstance(commit, str) and re.fullmatch(r"[a-f0-9]{40}|[a-f0-9]{64}", commit))
    _check(type(number) is int and 1 <= number <= _SAFE_INT)


def _text(project, commit, number):
    return f"{project} · Review ticket #{number} opened for commit {commit}."


def _validated(history):
    # Pin field order as well as values for the runtime's JSON digest check.
    _check(isinstance(history, dict) and list(history) == ["project", "notices"])
    _project(history["project"])
    rows = history["notices"]
    _check(isinstance(rows, list) and len(rows) <= _LIMIT)
    deliveries, references = set(), set()
    for row in rows:
        _check(isinstance(row, dict) and list(row) == ["delivery", "commit", "number", "reference"])
        _notice(row["delivery"], row["commit"], row["number"])
        _identifier(row["reference"])
        _check(row["delivery"] not in deliveries and row["reference"] not in references)
        deliveries.add(row["delivery"])
        references.add(row["reference"])
    return history


@contextmanager
def _store(mode):
    # An unbound 1.0 channel has no safe implicit project or upgrade path.
    _check(not Path("channel.sqlite").exists())
    try:
        with closing(sqlite3.connect("file:channel-python.sqlite?mode=" + mode, uri=True)) as db, db:
            db.execute("BEGIN" if mode == "ro" else "BEGIN IMMEDIATE")
            yield db
    except sqlite3.Error:
        raise ValueError("Channel store unavailable") from None


def _initialize(db, project):
    if not db.execute("SELECT 1 FROM sqlite_schema LIMIT 1").fetchone():
        db.execute("CREATE TABLE channel(id INTEGER PRIMARY KEY CHECK(id=1), project TEXT NOT NULL)")
        db.execute("INSERT INTO channel VALUES(1,?)", (project,))
        db.execute(
            "CREATE TABLE receipts("
            "n INTEGER PRIMARY KEY, delivery TEXT NOT NULL UNIQUE, revision TEXT NOT NULL, "
            "ticket INTEGER NOT NULL, reference TEXT NOT NULL UNIQUE)"
        )
        db.execute(
            "CREATE TABLE operations(id TEXT PRIMARY KEY NOT NULL, pin TEXT, "
            "tickets INTEGER NOT NULL, messages INTEGER NOT NULL)"
        )


def _export(db):
    row = db.execute("SELECT project FROM channel WHERE id=1").fetchone()
    _check(row)
    # Read one extra record so an oversized store cannot look complete.
    rows = db.execute(
        "SELECT n,delivery,revision,ticket,reference FROM receipts ORDER BY n LIMIT ?", (_LIMIT + 1,)
    )
    notices = []
    for n, delivery, commit, number, reference in rows:
        _check(n == len(notices) + 1)
        notices.append({
            "delivery": delivery, "commit": commit, "number": number, "reference": reference,
        })
    return _validated({"project": row[0], "notices": notices})


def snapshot(request):
    _component(request)
    _history_port(request)
    with _store("ro") as db:
        return {"snapshot": _export(db)}


def _restore(db, retained, history):
    # Returning to a retained channel may append a suffix, never rewrite a receipt.
    incoming = history["notices"]
    _check(retained == incoming[:len(retained)])
    db.executemany(
        "INSERT INTO receipts(delivery,revision,ticket,reference) "
        "VALUES(:delivery,:commit,:number,:reference)", incoming[len(retained):],
    )
    _check(_export(db) == history)


def apply(request):
    _component(request, applying=True)
    _check(request.get("previousVersion") in (None, "1.1.0"))
    inputs = request.get("inputs")
    _check(isinstance(inputs, dict) and inputs.keys() == {"project"})
    project = _project(inputs["project"])
    deps = request.get("dependencies")
    _check(isinstance(deps, dict) and deps.keys() == {"queue"})
    queue = deps["queue"]
    _check(isinstance(queue, dict) and queue.keys() == {"opened"})
    opened = queue["opened"]
    _check(type(opened) is int and 0 <= opened <= _SAFE_INT)
    operation = request.get("operationId")
    if "operationId" in request:
        _identifier(operation)

    transfer = pin = None
    if "migration" in request:
        migration = request["migration"]
        _history_port(migration)
        _check(operation and migration.keys() == {"port", "contract", "snapshot"})
        transfer = _validated(migration["snapshot"])
        _check(transfer["project"] == project)
        pin = hashlib.sha256(json.dumps(transfer, separators=(",", ":")).encode("ascii")).hexdigest()

    with _store("rwc") as db:
        _initialize(db, project)
        current = _export(db)
        _check(current["project"] == project)
        prior = db.execute(
            "SELECT pin,tickets,messages FROM operations WHERE id=?", (operation,)
        ).fetchone()
        if prior:
            # The queue and message log can advance before a lost reply is retried.
            _check(prior[0] == pin)
            opened, messages = prior[1:]
        else:
            if transfer:
                _restore(db, current["notices"], transfer)
            messages = len((transfer or current)["notices"])
            if operation:
                db.execute("INSERT INTO operations VALUES(?,?,?,?)", (operation, pin, opened, messages))
        outputs = {
            "channel": {"tickets": opened, "messages": messages},
            "history": {"retained": messages},
        }
        return {"outputs": outputs, "events": []}


def invoke(request):
    _component(request)
    _check(request.get("port") == "channel")
    if request.get("action") == "recent":
        _check(request.get("input") == {} and "delivery" not in request)
        with _store("ro") as db:
            current = _export(db)
            return [
                {
                    "text": _text(current["project"], row["commit"], row["number"]),
                    "reference": row["reference"],
                }
                for row in reversed(current["notices"][-20:])
            ]

    _check(request.get("action") == "post")
    data = request.get("input")
    _check(isinstance(data, dict) and data.keys() == {"project", "commit", "number", "text"})
    delivery, commit, number = request.get("delivery"), data["commit"], data["number"]
    _notice(delivery, commit, number)
    with _store("rw") as db:
        current = _export(db)
        project, notices = current["project"], current["notices"]
        _check(data["project"] == project and data["text"] == _text(project, commit, number))
        for prior in notices:
            if prior["delivery"] == delivery:
                _check(prior["commit"] == commit and prior["number"] == number)
                return prior["reference"]
        _check(len(notices) < _LIMIT)
        reference = "sqlite-" + str(uuid.uuid4())
        db.execute(
            "INSERT INTO receipts(delivery,revision,ticket,reference) VALUES(?,?,?,?)",
            (delivery, commit, number, reference),
        )
        return reference


def status(request):
    _component(request)
    try:
        with _store("ro") as db:
            _export(db)
            db.execute("SELECT id,pin,tickets,messages FROM operations LIMIT 0")
            return {"healthy": db.execute("PRAGMA quick_check").fetchall() == [("ok",)]}
    except ValueError:
        return {"healthy": False}


def destroy(request):
    _component(request)
    # Retain both the portable delivery receipts and the local replay journal.
    return {}
