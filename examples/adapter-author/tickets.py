"""SQLite handlers for partner/tickets, implementing forge/queue without an SDK import."""

import json
import re
import sqlite3
from contextlib import closing, contextmanager


def _check(condition):
    if not condition:
        raise ValueError("Invalid ticket request")


def _component(request):
    _check(isinstance(request, dict) and request.get("package") == "partner/tickets")


def _revision(value):
    _check(isinstance(value, dict) and value.keys() == {"project", "commit"})
    project, commit = value["project"], value["commit"]
    _check(isinstance(project, str) and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}", project))
    _check(isinstance(commit, str) and re.fullmatch(r"[a-f0-9]{40}|[a-f0-9]{64}", commit))
    return project, commit


@contextmanager
def _store(mode):
    # Each resource runs in its own directory. Serialize receipt and event decisions.
    try:
        with closing(sqlite3.connect("file:tickets.sqlite?mode=" + mode, uri=True)) as db, db:
            if mode != "ro":
                db.execute("BEGIN IMMEDIATE")
            yield db
    except sqlite3.Error:
        raise ValueError("Ticket store unavailable") from None


def _ticket(project, commit, number):
    return {"project": project, "commit": commit, "number": number}


def apply(request):
    _component(request)
    dependencies = request.get("dependencies")
    _check(request.get("inputs", {}) == {})
    _check(isinstance(dependencies, dict) and dependencies.keys() == {"head"})
    head = _revision(dependencies["head"])
    operation = request.get("operationId")
    if "operationId" in request:
        _check(isinstance(operation, str) and operation)

    with _store("rwc") as db:
        db.execute("CREATE TABLE IF NOT EXISTS operations(id TEXT PRIMARY KEY, result TEXT NOT NULL)")
        if operation:
            prior = db.execute("SELECT result FROM operations WHERE id=?", (operation,)).fetchone()
            if prior:
                # Git may have advanced while the Hub was recovering this operation.
                return json.loads(prior[0])

        db.execute(
            "CREATE TABLE IF NOT EXISTS observed("
            "project TEXT, revision TEXT, PRIMARY KEY(project, revision))"
        )
        db.execute(
            "CREATE TABLE IF NOT EXISTS tickets("
            "number INTEGER PRIMARY KEY, delivery TEXT UNIQUE NOT NULL, "
            "project TEXT NOT NULL, revision TEXT NOT NULL, emitted INTEGER NOT NULL DEFAULT 0)"
        )
        db.execute("CREATE INDEX IF NOT EXISTS pending ON tickets(number) WHERE emitted=0")
        db.execute("INSERT OR IGNORE INTO observed VALUES(?, ?)", head)
        opened = db.execute("SELECT count(*) FROM tickets").fetchone()[0]
        events = []
        rows = db.execute(
            "SELECT project, revision, number FROM tickets WHERE emitted=0 ORDER BY number LIMIT 100"
        ).fetchall()
        for project, commit, number in rows:
            data = _ticket(project, commit, number)
            data["text"] = f"{project} · Review ticket #{number} opened for commit {commit}."
            events.append({"port": "queue", "event": "created", "data": data})
            db.execute("UPDATE tickets SET emitted=1 WHERE number=?", (number,))

        result = {"outputs": {"queue": {"opened": opened}}, "events": events}
        if operation:
            db.execute("INSERT INTO operations VALUES(?, ?)", (operation, json.dumps(result)))
        return result


def invoke(request):
    _component(request)
    _check(request.get("port") == "queue")
    if request.get("action") == "recent":
        _check(request.get("input") == {})
        with _store("ro") as db:
            rows = db.execute(
                "SELECT project, revision, number FROM tickets ORDER BY number DESC LIMIT 20"
            )
            return [_ticket(*row) for row in rows]

    _check(request.get("action") == "open")
    delivery = request.get("delivery")
    _check(isinstance(delivery, str) and re.fullmatch(r"[a-f0-9]{64}", delivery))
    head = _revision(request.get("input"))
    with _store("rw") as db:
        prior = db.execute(
            "SELECT project, revision, number FROM tickets WHERE delivery=?", (delivery,)
        ).fetchone()
        if prior:
            _check(prior[:2] == head)
            return _ticket(*prior)
        _check(db.execute("SELECT 1 FROM observed WHERE project=? AND revision=?", head).fetchone())
        ticket = db.execute(
            "INSERT INTO tickets(delivery, project, revision) VALUES(?, ?, ?)", (delivery, *head)
        )
        return _ticket(*head, ticket.lastrowid)


def status(request):
    _component(request)
    try:
        with _store("ro") as db:
            observed = db.execute("SELECT 1 FROM observed LIMIT 1").fetchone()
            healthy = bool(observed) and db.execute("PRAGMA quick_check").fetchall() == [("ok",)]
            return {"healthy": healthy}
    except ValueError:
        return {"healthy": False}


def destroy(request):
    _component(request)
    # Disconnect only. Keep the operator's tickets, delivery receipts and event history.
    return {}
