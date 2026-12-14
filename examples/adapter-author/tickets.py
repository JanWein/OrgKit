"""SQLite handlers for partner/tickets, with opt-in history transfer in 1.1.0."""

import hashlib
import json
import re
import sqlite3
from contextlib import closing, contextmanager


def _check(condition):
    if not condition:
        raise ValueError("Invalid ticket request")


def _component(request, *, applying=False):
    _check(isinstance(request, dict) and request.get("package") == "partner/tickets")
    if "migration" in request:
        _check(applying and request.get("version") == "1.1.0")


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


def _delivery(value):
    _check(isinstance(value, str) and re.fullmatch(r"[a-f0-9]{64}", value))


def _history_port(value):
    _check(isinstance(value, dict) and value.get("port") == "history")
    _check(value.get("contract") == "records/ticket-history@1.0.0")


def _validated(history):
    # Field order also matters for the runtime's byte-for-byte JSON readback.
    _check(isinstance(history, dict) and list(history) == ["observed", "tickets"])
    observed, tickets = history["observed"], history["tickets"]
    _check(isinstance(observed, list) and 1 <= len(observed) <= 1024)
    _check(isinstance(tickets, list) and len(tickets) <= 1024)
    commits = set()
    previous = ""
    for row in observed:
        _check(isinstance(row, dict) and list(row) == ["project", "commit"])
        project, commit = _revision(row)
        _check(project == observed[0]["project"] and commit > previous)
        commits.add(commit)
        previous = commit
    deliveries = set()
    pending = False
    for number, row in enumerate(tickets, 1):
        _check(isinstance(row, dict) and list(row) == [
            "number", "project", "commit", "delivery", "emitted",
        ])
        _check(type(row["number"]) is int and row["number"] == number)
        _check(row["project"] == observed[0]["project"])
        _check(isinstance(row["commit"], str) and row["commit"] in commits)
        _delivery(row["delivery"])
        _check(row["delivery"] not in deliveries)
        deliveries.add(row["delivery"])
        _check(isinstance(row["emitted"], bool) and not (pending and row["emitted"]))
        pending = not row["emitted"]
    return history


def _export(db):
    # Fetch one extra row to detect overflow without truncating the transfer.
    observed = [
        {"project": project, "commit": commit}
        for project, commit in db.execute(
            "SELECT project, revision FROM observed ORDER BY revision COLLATE BINARY LIMIT 1025"
        )
    ]
    tickets = []
    for number, project, commit, delivery, emitted in db.execute(
        "SELECT number, project, revision, delivery, emitted FROM tickets ORDER BY number LIMIT 1025"
    ):
        _check(type(emitted) is int and emitted in (0, 1))
        tickets.append({
            "number": number, "project": project, "commit": commit,
            "delivery": delivery, "emitted": bool(emitted),
        })
    return _validated({"observed": observed, "tickets": tickets})


def snapshot(request):
    _component(request)
    _check(request.get("version") == "1.1.0")
    _history_port(request)
    with _store("ro") as db:
        db.execute("BEGIN")
        return {"snapshot": _export(db)}


def _restore(db, history):
    _check(not db.execute(
        "SELECT 1 FROM observed UNION ALL SELECT 1 FROM tickets "
        "UNION ALL SELECT 1 FROM operations UNION ALL SELECT 1 FROM imports LIMIT 1"
    ).fetchone())
    db.executemany("INSERT INTO observed VALUES(:project, :commit)", history["observed"])
    db.executemany(
        "INSERT INTO tickets(number,project,revision,delivery,emitted) "
        "VALUES(:number,:project,:commit,:delivery,:emitted)", history["tickets"],
    )
    _check(_export(db) == history)


def apply(request):
    _component(request, applying=True)
    history = request.get("version") == "1.1.0"
    dependencies = request.get("dependencies")
    _check(request.get("inputs", {}) == {})
    _check(isinstance(dependencies, dict) and dependencies.keys() == {"head"})
    head = _revision(dependencies["head"])
    operation = request.get("operationId")
    if "operationId" in request:
        _check(isinstance(operation, str) and operation)

    transfer = fingerprint = None
    if "migration" in request:
        migration = request["migration"]
        _history_port(migration)
        _check(operation and migration.keys() == {"port", "contract", "snapshot"})
        transfer = _validated(migration["snapshot"])
        _check(dependencies["head"] in transfer["observed"])
        fingerprint = hashlib.sha256(json.dumps(transfer).encode("ascii")).hexdigest()

    with _store("rwc") as db:
        db.execute("CREATE TABLE IF NOT EXISTS operations(id TEXT PRIMARY KEY, result TEXT NOT NULL)")
        if history:
            db.execute("CREATE TABLE IF NOT EXISTS imports(id TEXT PRIMARY KEY, digest TEXT NOT NULL)")
        if operation:
            prior = db.execute("SELECT result FROM operations WHERE id=?", (operation,)).fetchone()
            if prior:
                # Git may have advanced while the Hub was recovering this operation.
                result = json.loads(prior[0])
                _check(("history" in result["outputs"]) == history)
                if history:
                    saved = db.execute("SELECT digest FROM imports WHERE id=?", (operation,)).fetchone()
                    _check(saved == ((fingerprint,) if transfer else None))
                return result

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
        if transfer:
            _restore(db, transfer)
            db.execute("INSERT INTO imports VALUES(?, ?)", (operation, fingerprint))
        else:
            if history:
                _check(not db.execute(
                    "SELECT 1 FROM observed WHERE project<>? LIMIT 1", (head[0],)
                ).fetchone())
            db.execute("INSERT OR IGNORE INTO observed VALUES(?, ?)", head)
        opened = db.execute("SELECT count(*) FROM tickets").fetchone()[0]
        events = []
        # A transfer copies the pending suffix exactly. A later apply emits it.
        rows = db.execute(
            "SELECT project, revision, number FROM tickets WHERE emitted=0 ORDER BY number LIMIT ?",
            (0 if transfer else 100,),
        ).fetchall()
        # If the Hub loses our response, it needs the operation journal to replay this batch.
        if history and rows:
            _check(operation)
        for project, commit, number in rows:
            data = _ticket(project, commit, number)
            data["text"] = f"{project} · Review ticket #{number} opened for commit {commit}."
            events.append({"port": "queue", "event": "created", "data": data})
            db.execute("UPDATE tickets SET emitted=1 WHERE number=?", (number,))

        result = {"outputs": {"queue": {"opened": opened}}, "events": events}
        if history:
            remaining = db.execute("SELECT count(*) FROM tickets WHERE emitted=0").fetchone()[0]
            result["outputs"]["history"] = {"pending": remaining}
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
    _delivery(delivery)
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
