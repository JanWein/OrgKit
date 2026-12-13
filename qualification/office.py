"""Run the v1 office pack against a fresh address book, calendar and optional WebDAV folder."""
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile

from caldav import ACCOUNT, nextcloud, radicale, request


def run(provider):
    password = secrets.token_urlsafe(32)
    with tempfile.TemporaryDirectory(prefix="orgkit-office-trial-") as folder:
        root = Path(folder)
        with provider(root, password) as (port, calendar, _):
            if provider is nextcloud:
                status, raw = request(port, "GET", "/status.php")
                if status != 200:
                    raise RuntimeError("Nextcloud status unavailable")
                subprocess.run(["node", "qualification/openapi.mjs", "nextcloud", str(port),
                                json.loads(raw)["versionstring"], folder], check=True, timeout=90)
            address = (f"/{ACCOUNT}/people/" if provider is radicale else
                       f"/remote.php/dav/addressbooks/users/{ACCOUNT}/people/")
            archive = f"/remote.php/dav/files/{ACCOUNT}/Reports/"

            def send(method, path, body=b"", content_type="application/xml", expected=(201,)):
                status, result = request(port, method, path, body, {"Content-Type": content_type}, password)
                if status not in expected:
                    raise RuntimeError(f"Unexpected {method} status {status}")
                return result

            send("MKCOL", address, b'<d:mkcol xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:carddav"><d:set><d:prop><d:resourcetype><d:collection/><c:addressbook/></d:resourcetype><d:displayname>Office</d:displayname></d:prop></d:set></d:mkcol>')
            send("MKCALENDAR", calendar, b'<c:mkcalendar xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:d="DAV:"><d:set><d:prop><d:displayname>Office</d:displayname><c:supported-calendar-component-set><c:comp name="VTODO"/></c:supported-calendar-component-set></d:prop></d:set></c:mkcalendar>')
            for uid, name, tags in [("one", "Ada Example", "Customer,Americas"), ("two", "Ida Example", "Lead,Europe")]:
                card = f"BEGIN:VCARD\r\nVERSION:3.0\r\nUID:{uid}\r\nFN:{name}\r\nN:Example;{name.split()[0]};;;\r\nEMAIL:{uid}@example.org\r\nCATEGORIES:{tags}\r\nEND:VCARD\r\n"
                send("PUT", address + uid + ".vcf", card.encode(), "text/vcard; charset=utf-8")

            def endpoint(path):
                return {"url": f"http://127.0.0.1:{port}{path}", "credentialFile": "dav.secret"}

            config = {"carddav": endpoint(address), "caldav": endpoint(calendar)}
            if provider is nextcloud:
                send("MKCOL", archive)
                config["webdav"] = endpoint(archive)
            (root / "dav.secret").write_text(f"{ACCOUNT}:{password}", encoding="utf-8")
            (root / "config.json").write_text(json.dumps(config), encoding="utf-8")
            env = dict(os.environ, PATH=str(Path(sys.executable).parent) + os.pathsep + os.environ["PATH"])
            subprocess.run(["node", "qualification/office.mjs", folder], env=env, check=True, timeout=160)
            jobs = json.loads((root / "completed.json").read_text())
            task = send("GET", calendar + jobs["followup"] + ".ics", expected=(200,))
            assert b"Follow up on contacts.csv (1 rows)" in task
            assert b"Ada Example" in send("GET", address + "one.vcf", expected=(200,))
            if provider is nextcloud:
                document = send("GET", archive + "sales-" + jobs["pipeline"] + ".md", expected=(200,))
                assert b"| Leads | 1 |" in document and b"example.org" not in document
                access = send("GET", archive + "access-" + jobs["audit"] + ".md", expected=(200,))
                assert b"| Review | 1 |" in access and b"support-02" not in access
            print(json.dumps({"server": provider.__name__, "office": list(config), "contacts": 2,
                              "approved": len(jobs), "readbackAfterTeardown": True}))


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Enable Python assertions")
    run({"radicale": radicale, "nextcloud": nextcloud}[sys.argv[1]])
