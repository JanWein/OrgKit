"""Independent OrgKit adapter for existing CalDAV task calendars (RFC 4791, RFC 5545)."""
import base64
import datetime
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from defusedxml import ElementTree
from icalendar import Calendar, Todo


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def call(method, resource="", body=None, headers=None):
    base = os.environ["ORGKIT_SECRET_ENDPOINT"]
    url = urllib.parse.urlsplit(base)
    if (url.username or url.password or url.query or url.fragment or not url.hostname
            or not base.endswith("/") or not (url.scheme == "https"
            or (url.scheme == "http" and url.hostname == "127.0.0.1"))):
        raise ValueError("Invalid calendar")
    credential = os.environ["ORGKIT_SECRET_CREDENTIAL"].encode()
    auth = "Basic " + base64.b64encode(credential).decode("ascii")
    req = urllib.request.Request(base + resource, body, {"Authorization": auth, **(headers or {})}, method=method)
    client = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    try:
        response = client.open(req, timeout=5)
    except urllib.error.HTTPError as error:
        if error.code == 412 and method == "PUT":
            error.close()
            return 412, b""
        raise
    with response:
        data = response.read(1024 * 1024 + 1)
        if len(data) > 1024 * 1024:
            raise ValueError("Calendar response too large")
        return response.status, data


def check():
    query = b'<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:resourcetype/><c:supported-calendar-component-set/></d:prop></d:propfind>'
    code, body = call("PROPFIND", body=query, headers={"Depth": "0", "Content-Type": "application/xml"})
    xml = ElementTree.fromstring(body)
    supported = xml.findall(".//{urn:ietf:params:xml:ns:caldav}comp")
    return (code == 207 and xml.find(".//{urn:ietf:params:xml:ns:caldav}calendar") is not None
            and (not supported or any(c.get("name") == "VTODO" for c in supported)))


def deliver(request):
    key = request["delivery"]
    if not re.fullmatch("[a-f0-9]{64}", key):
        raise ValueError("Expected stable delivery ID")
    values = request["input"]
    summary = f"Follow up on {values['file']} ({values['rows']} rows)"
    if any(ord(c) < 32 for c in summary):
        raise ValueError("Invalid task name")
    fingerprint = hashlib.sha256(summary.encode("utf8")).hexdigest()
    uid = key + "@orgkit.invalid"
    item = Todo()
    item.add("uid", uid)
    item.add("dtstamp", datetime.datetime.now(datetime.timezone.utc))
    item.add("summary", summary)
    item.add("status", "NEEDS-ACTION")
    item.add("x-orgkit-input", fingerprint)
    document = Calendar()
    document.add("version", "2.0")
    document.add("prodid", "-//OrgKit//Approved tasks 1.0//EN")
    document.add_component(item)
    path = key + ".ics"
    status, _ = call("PUT", path, document.to_ical(), {
        "Content-Type": "text/calendar; charset=utf-8", "If-None-Match": "*"})
    if status not in (201, 204, 412):
        raise ValueError("Unexpected write status")
    # Read back after creation or a lost response. Never replace a user's edit.
    _, raw = call("GET", path)
    stored = Calendar.from_ical(raw).walk("VTODO")
    if (len(stored) != 1 or str(stored[0].get("uid")) != uid
            or str(stored[0].get("x-orgkit-input")) != fingerprint):
        raise ValueError("Task identity conflict")
    return {"output": key}


def handle(req):
    if req.get("apiVersion") != "orgkit/provider-v1" or req.get("package") != "calendar/tasks":
        raise ValueError("Unsupported contract")
    if req["op"] == "destroy":
        return {}  # The operator owns the calendar and its tasks.
    if req["op"] == "apply" and check():
        return {"outputs": {"queue": "caldav"}}
    if req["op"] == "status":
        return {"healthy": check()}
    if req["op"] == "invoke" and req.get("port") == "queue" and req.get("action") == "open":
        return deliver(req)
    raise ValueError("Unsupported operation")


try:
    print(json.dumps({"ok": True, **handle(json.load(sys.stdin))}))
except Exception:
    print(json.dumps({"ok": False, "error": "Calendar access, contract or delivery check failed"}))
