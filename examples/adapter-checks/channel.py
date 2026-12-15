# SPDX-License-Identifier: MIT
"""Receipt-backed local team channel for a generated partner/channel starter."""

import re
import sqlite3
from contextlib import closing, contextmanager


def _check(condition):
    if not condition:
        raise ValueError("Invalid channel request")


def _component(request):
    _check(isinstance(request, dict) and request.get("package") == "partner/channel")
    _check(request.get("version") == "1.0.0" and "migration" not in request)


@contextmanager
def _store(mode):
    # The worker assigns one directory per resource. Keep every write decision
    # and its receipt in a single transaction, even across concurrent retries.
    try:
        with closing(sqlite3.connect("file:channel.sqlite?mode=" + mode, uri=True)) as db, db:
            if mode != "ro":
                db.execute("BEGIN IMMEDIATE")
            yield db
    except sqlite3.Error:
        raise ValueError("Channel store unavailable") from None


def apply(request):
    _component(request)
    _check(request.get("inputs", {}) == {})
    deps = request.get("dependencies")
    _check(isinstance(deps, dict) and deps.keys() == {"queue"})
    queue = deps["queue"]
    _check(isinstance(queue, dict) and queue.keys() == {"opened"})
    opened = queue["opened"]
    _check(type(opened) is int and 0 <= opened <= 2**53 - 1)
    operation = request.get("operationId")
    if "operationId" in request:
        _check(isinstance(operation, str) and operation)

    with _store("rwc") as db:
        db.execute(
            "CREATE TABLE IF NOT EXISTS receipts("
            "n INTEGER PRIMARY KEY, delivery TEXT NOT NULL UNIQUE, "
            "project TEXT NOT NULL, message TEXT NOT NULL)"
        )
        db.execute(
            "CREATE TABLE IF NOT EXISTS operations("
            "id TEXT PRIMARY KEY, tickets INTEGER NOT NULL, messages INTEGER NOT NULL)"
        )
        previous = db.execute(
            "SELECT tickets,messages FROM operations WHERE id=?", (operation,)
        ).fetchone()
        if previous:
            # The queue can have advanced while the Hub was recovering this apply.
            opened, messages = previous
        else:
            messages = db.execute("SELECT COUNT(*) FROM receipts").fetchone()[0]
            if operation:
                db.execute("INSERT INTO operations VALUES(?,?,?)", (operation, opened, messages))
        return {"outputs": {"channel": {"tickets": opened, "messages": messages}}, "events": []}


def _notice(data):
    _check(isinstance(data, dict) and data.keys() == {"project", "commit", "number", "text"})
    project, commit, number = data["project"], data["commit"], data["number"]
    _check(isinstance(project, str) and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}", project))
    _check(isinstance(commit, str) and re.fullmatch(r"[a-f0-9]{40}|[a-f0-9]{64}", commit))
    _check(type(number) is int and 1 <= number <= 2**53 - 1)
    message = f"{project} · Review ticket #{number} opened for commit {commit}."
    _check(data["text"] == message)
    return project, message


def invoke(request):
    _component(request)
    _check(request.get("port") == "channel")
    if request.get("action") == "recent":
        _check(request.get("input") == {} and "delivery" not in request)
        with _store("ro") as db:
            rows = db.execute("SELECT message,delivery FROM receipts ORDER BY n DESC LIMIT 20")
            return [{"text": message, "reference": "sqlite-" + key} for message, key in rows]

    _check(request.get("action") == "post")
    delivery = request.get("delivery")
    _check(isinstance(delivery, str) and re.fullmatch(r"[a-f0-9]{64}", delivery))
    project, message = _notice(request.get("input"))
    with _store("rw") as db:
        # queue.opened contains no project code. The first accepted post binds this store.
        first = db.execute("SELECT project FROM receipts ORDER BY n LIMIT 1").fetchone()
        _check(first is None or first == (project,))
        previous = db.execute(
            "SELECT message FROM receipts WHERE delivery=?", (delivery,)
        ).fetchone()
        if previous:
            # The canonical message covers project, ticket number and commit.
            _check(previous == (message,))
        else:
            db.execute(
                "INSERT INTO receipts(delivery,project,message) VALUES(?,?,?)",
                (delivery, project, message),
            )
        return "sqlite-" + delivery


def status(request):
    _component(request)
    try:
        with _store("ro") as db:
            db.execute("SELECT n,delivery,project,message FROM receipts LIMIT 0")
            db.execute("SELECT id,tickets,messages FROM operations LIMIT 0")
            return {"healthy": db.execute("PRAGMA quick_check").fetchall() == [("ok",)]}
    except ValueError:
        return {"healthy": False}


def destroy(request):
    _component(request)
    # Disconnect without discarding the operator's receipts or replay journal.
    return {}
