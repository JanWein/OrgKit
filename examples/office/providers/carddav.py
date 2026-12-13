"""Read a dedicated CardDAV address book through the OrgKit contacts contract."""
import base64
from http.client import HTTPConnection, HTTPSConnection
import json
import os
from pathlib import Path
import sys
from urllib.parse import urlsplit

from defusedxml import ElementTree
import vobject

CACHE = Path("contacts.json")
TEMP = Path("contacts.json.tmp")
QUERY = b"""<c:addressbook-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:carddav">
<d:prop><c:address-data/></d:prop><c:filter/></c:addressbook-query>"""


def cards():
    url = urlsplit(os.environ["ORGKIT_DESTINATION"])
    if (url.username or url.password or url.query or url.fragment or not url.hostname
            or not url.path.endswith("/") or not (url.scheme == "https"
            or (url.scheme == "http" and url.hostname == "127.0.0.1"))):
        raise ValueError()
    token = base64.b64encode(os.environ["ORGKIT_SECRET_CREDENTIAL"].encode()).decode("ascii")
    client = (HTTPSConnection if url.scheme == "https" else HTTPConnection)(url.hostname, url.port, timeout=7)
    try:
        client.request("REPORT", url.path, QUERY, {"Depth": "1", "Content-Type": "application/xml",
                                                 "Authorization": "Basic " + token})
        response = client.getresponse()
        data = response.read(1024 * 1024 + 1)
        if response.status != 207 or len(data) > 1024 * 1024:
            raise ValueError()
    finally:
        client.close()
    xml = ElementTree.fromstring(data)
    if xml.tag != "{DAV:}multistatus" or xml.find(".//{DAV:}error") is not None:
        raise ValueError()
    for entry in xml.findall("{DAV:}response"):
        values = entry.findall(".//{urn:ietf:params:xml:ns:carddav}address-data")
        if len(values) != 1 or not values[0].text:
            raise ValueError()
        # Do not dereference server-provided hrefs, images or external properties.
        card, = vobject.readComponents(values[0].text)
        if card.name != "VCARD":
            raise ValueError()
        yield card


def field(value):
    if not isinstance(value, str) or not value.strip() or len(value) > 200 or any(ord(c) < 32 for c in value):
        raise ValueError()
    return value.strip()


def contacts(defaults):
    rows = {}
    for card in cards():
        uid = field(card.uid.value)
        if uid in rows or len(rows) >= 100:
            raise ValueError()
        tags = {tag.strip().casefold() for item in card.contents.get("categories", []) for tag in item.value}

        def category(key, choices, labels=tags):
            matches = [choice for choice in choices if choice.casefold() in labels]
            if len(matches) > 1:
                raise ValueError()
            return matches[0] if matches else defaults[key]

        rows[uid] = {"id": uid, "name": field(card.fn.value), "email": field(card.email.value),
                     "stage": category("stage", ["Customer", "Lead"]),
                     "region": category("region", ["Europe", "Americas"])}
    return [rows[uid] for uid in sorted(rows)]


def handle(req):
    if req["apiVersion"] != "orgkit/provider-v1" or req["package"] != "office/carddav":
        raise ValueError()
    if req["op"] == "destroy":
        CACHE.unlink(missing_ok=True)
        TEMP.unlink(missing_ok=True)
        return {}
    if req["op"] == "apply":
        rows = contacts(req["inputs"])
        os.umask(0o077)
        TEMP.write_text(json.dumps({"defaults": req["inputs"], "rows": rows}), encoding="utf-8")
        TEMP.replace(CACHE)
        return {"outputs": {"contacts": rows}, "summary": f"{len(rows)} CardDAV contacts"}
    previous = json.loads(CACHE.read_text(encoding="utf-8"))
    if req["op"] == "status":
        return {"healthy": previous["rows"] == contacts(previous["defaults"])}
    if req["op"] == "invoke" and req["port"] == "contacts" and req["action"] == "search":
        term = req["input"]["query"].casefold()
        return {"output": [row for row in previous["rows"]
                           if term in (row["name"] + " " + row["email"]).casefold()]}
    raise ValueError()


try:
    print(json.dumps({"ok": True, **handle(json.load(sys.stdin))}))
except Exception:
    print(json.dumps({"ok": False, "error": "Check address book access, UID, FN, EMAIL and categories"}))
