"""Keep observations in the operator's per-resource database. Idempotent by project and commit."""
import json
import sqlite3
import sys
from contextlib import closing


def summary(db):
    project, commit, count = db.execute(
        'SELECT project, revision, (SELECT count(*) FROM seen WHERE seen.project=last.project) '
        'FROM last WHERE id=1'
    ).fetchone()
    return {"project": project, "commit": commit, "count": count}


def respond(request):
    op = request["op"]
    if op == "destroy":
        return {"ok": True}
    if op == "apply":
        source = request["dependencies"]["source"]
        args = (source["project"], source["commit"])
        with closing(sqlite3.connect("history.db")) as db, db:
            db.execute("CREATE TABLE IF NOT EXISTS seen(project TEXT, revision TEXT, PRIMARY KEY(project,revision))")
            db.execute("CREATE TABLE IF NOT EXISTS last(id INTEGER PRIMARY KEY, project TEXT, revision TEXT)")
            db.execute("INSERT OR IGNORE INTO seen(project,revision) VALUES (?,?)", args)
            db.execute("INSERT OR REPLACE INTO last VALUES (1,?,?)", args)
            return {"ok": True, "outputs": {"history": summary(db)}}
    with closing(sqlite3.connect("file:history.db?mode=ro", uri=True)) as db:
        if op == "status":
            return {"ok": True, "healthy": summary(db)["count"] > 0}
        if op == "invoke" and request["port"] == "history" and request["action"] == "read":
            return {"ok": True, "output": summary(db)}
    return {"ok": False, "error": "Unsupported operation"}


try:
    print(json.dumps(respond(json.load(sys.stdin))))
except (KeyError, sqlite3.Error, TypeError):
    print(json.dumps({"ok": False, "error": "Unable to access the revision journal"}))
