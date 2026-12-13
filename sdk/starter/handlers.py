"""Each operation starts a new process. Store resource state in the working directory.
Keep credentials out of outputs, events, summaries and public error messages.
"""
from orgkit_provider import PublicError


def apply(request):
    # Return outputs for every provided port. Only apply can also emit declared events.
    raise PublicError("Apply not implemented")


def status(request):
    return {"healthy": False}


def destroy(request):
    # Only remove owned state. Repeated teardown must be safe.
    raise PublicError("Destroy not implemented")


def snapshot(request):
    # Check request["port"] and request["contract"], then return {"snapshot": value} without changing state.
    raise PublicError("Snapshot not implemented")


def invoke(request):
    # Select by request["port"] and request["action"]. Return the action value directly.
    # Deduplicate workflow effects by request["delivery"] before confirming success.
    raise PublicError("Action not implemented")
