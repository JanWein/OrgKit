"""Independent implementation of vocab/revision using the Git history command."""
import json
import os
import re
import subprocess
import sys


def head():
    commit = subprocess.check_output(
        ["git", "-C", os.environ["ORGKIT_SECRET_CHECKOUT"], "log", "-1", "--no-show-signature", "--format=%H"],
        timeout=5, stderr=subprocess.DEVNULL, text=True,
    ).strip()
    if not re.fullmatch(r"[a-f0-9]{40}(?:[a-f0-9]{24})?", commit):
        raise ValueError("Unexpected object ID")
    return commit


def respond(request):
    if request["op"] == "apply":
        return {"ok": True, "outputs": {"revision": {"project": request["inputs"]["project"], "commit": head()}}}
    if request["op"] == "status":
        return {"ok": True, "healthy": bool(head())}
    if request["op"] == "destroy":
        return {"ok": True}
    return {"ok": False, "error": "Unsupported operation"}


data = json.load(sys.stdin)
try:
    print(json.dumps(respond(data)))
except (KeyError, OSError, subprocess.SubprocessError, ValueError):
    print(json.dumps({"ok": True, "healthy": False} if data["op"] == "status" else
                     {"ok": False, "error": "Repository unavailable"}))
