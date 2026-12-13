"""Edit handlers.py to implement the component. The operator grants actions separately."""
import json
import sys
from pathlib import Path

# Keep the reviewed code tree unchanged, even when running this file directly.
sys.dont_write_bytecode = True

import handlers
from orgkit_provider import PublicError, run_provider

routes = json.loads(Path(__file__).with_name("routes.json").read_text(encoding="utf-8"))


def checked(handler):
    def call(request):
        if request.get("package") != routes["name"]:
            raise PublicError("Unexpected component package")
        op = request["op"]
        result = handler(request)
        # An action's return value is business data, wrapped in output by the SDK.
        if op != "invoke" and isinstance(result, dict) and "events" in result:
            if op != "apply" or not isinstance(result["events"], list):
                raise PublicError("Unexpected events")
            for item in result["events"]:
                if item["event"] not in routes["events"].get(item["port"], ()):
                    raise PublicError("Undeclared event")
        return result

    return call


if __name__ == "__main__":
    sys.stdin.reconfigure(encoding="utf-8")
    invoke = checked(handlers.invoke)
    snapshot = getattr(handlers, "snapshot", None)
    run_provider(
        apply=checked(handlers.apply),
        status=checked(handlers.status),
        destroy=checked(handlers.destroy),
        snapshot=checked(snapshot) if callable(snapshot) else None,
        actions={port: dict.fromkeys(names, invoke) for port, names in routes["actions"].items()},
    )
