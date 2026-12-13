"""Small, dependency-free OrgKit provider entry point for Python 3.9+."""
import json
import sys


class PublicError(Exception):
    """Report a safe message to the operator."""


def dispatch(request, *, apply, status, destroy, actions=None, snapshot=None):
    if request.get("apiVersion") != "orgkit/provider-v1":
        raise PublicError("Unsupported request version")
    op = request["op"]
    if op == "invoke":
        handler = (actions or {}).get(request["port"], {}).get(request["action"])
        if handler is None:
            raise PublicError("Unknown action")
        return {"ok": True, "output": handler(request)}
    if op == "snapshot" and snapshot:
        result = snapshot(request)
        if not isinstance(result, dict) or "snapshot" not in result:
            raise PublicError("Missing snapshot")
        return {**result, "ok": True}
    if op not in ("apply", "status", "destroy"):
        raise PublicError("Unknown operation")
    reply = {"apply": apply, "status": status, "destroy": destroy}[op](request) or {}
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
