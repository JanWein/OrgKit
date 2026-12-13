"""Small, dependency-free OrgKit provider entry point for Python 3.9+."""
import json
import re
import sys
from dataclasses import dataclass


class PublicError(Exception):
    """Report a safe message to the operator."""


@dataclass(frozen=True)
class _Pending:
    seconds: int


def pending(seconds):
    """Request another delivery check after the specified number of seconds."""
    if type(seconds) is not int or not 1 <= seconds <= 3600:
        raise PublicError("Expected an integer delay of 1 to 3600 seconds")
    return _Pending(seconds)


def dispatch(request, *, apply, status, destroy, actions=None, snapshot=None):
    if request.get("apiVersion") != "orgkit/provider-v1":
        raise PublicError("Unsupported request version")
    op = request["op"]
    if op == "invoke":
        handler = (actions or {}).get(request["port"], {}).get(request["action"])
        if handler is None:
            raise PublicError("Unknown action")
    else:
        handler = {"apply": apply, "status": status, "destroy": destroy, "snapshot": snapshot}.get(op)
        if handler is None:
            raise PublicError("Unknown operation")
    delivery = request.get("delivery")
    reply = handler(request)
    if isinstance(reply, _Pending):
        if op != "invoke" or not isinstance(delivery, str) or not re.fullmatch(r"[a-f0-9]{64}", delivery):
            raise PublicError("Pending requires a workflow delivery")
        return {"ok": True, "pending": {"retryAfterSeconds": reply.seconds}}
    if op == "invoke":
        return {"ok": True, "output": reply}
    reply = reply or {}
    if op == "snapshot" and (not isinstance(reply, dict) or "snapshot" not in reply):
        raise PublicError("Missing snapshot")
    if op == "apply" and not isinstance(reply.get("outputs"), dict):
        raise PublicError("apply must return outputs")
    if op == "status" and not isinstance(reply.get("healthy"), bool):
        raise PublicError("status must return healthy")
    return {**reply, "ok": True}


def run_provider(**handlers):
    try:
        result = dispatch(json.load(sys.stdin), **handlers)
        print(json.dumps(result, allow_nan=False))
    except PublicError as error:
        print(json.dumps({"ok": False, "error": str(error)}))
    except Exception:
        print(json.dumps({"ok": False, "error": "Provider operation failed"}))
