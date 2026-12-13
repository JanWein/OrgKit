"""End-to-end trial against a disposable upstream calendar and fresh account."""
import base64
import contextlib
from passlib.hash import sha256_crypt
import http.client
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from defusedxml import ElementTree
from icalendar import Calendar

IMAGE = "nextcloud@sha256:f5c16074b7ddf0b82f2a66083470067198480dfdf20eb3026b832cb0b70922f0"
ACCOUNT = "orgkitpilot"


def available_port(count=1):
    for _ in range(100):
        with contextlib.ExitStack() as stack:
            port = 12000 + secrets.randbelow(31000)
            try:
                for n in range(count):
                    stack.enter_context(socket.socket()).bind(("127.0.0.1", port + n))
                return port
            except OSError:
                continue
    raise RuntimeError("No disposable service port")


def request(port, method, path, body=b"", headers=None, password=None):
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
    try:
        fields = dict(headers or {})
        if password:
            token = base64.b64encode(f"{ACCOUNT}:{password}".encode()).decode()
            fields["Authorization"] = "Basic " + token
        connection.request(method, path, body, fields)
        response = connection.getresponse()
        return response.status, response.read()
    finally:
        connection.close()


def wait_for(ready):
    for _ in range(120):
        try:
            if ready():
                return
        except (OSError, ValueError, http.client.HTTPException):
            pass
        time.sleep(1)
    raise RuntimeError("Test calendar did not become ready")


@contextlib.contextmanager
def radicale(directory, password):
    port = available_port()
    users = directory / "users"
    config = directory / "radicale.conf"
    config.write_text(f"""[server]
hosts = 127.0.0.1:{port}
[auth]
type = htpasswd
htpasswd_filename = {users}
htpasswd_encryption = sha256
delay = 0
[storage]
filesystem_folder = {directory / "calendar-data"}
[logging]
level = error
""", encoding="utf-8")
    process = None

    def change(value):
        nonlocal process
        if process is not None:
            process.terminate()
            process.wait(timeout=10)
        users.write_text(ACCOUNT + ":" + sha256_crypt.hash(value) + "\n", encoding="utf-8")
        process = subprocess.Popen([sys.executable, "-m", "radicale", "--config", str(config)])

        def ready():
            if process.poll() is not None:
                raise RuntimeError("Radicale failed to start")
            return request(port, "PROPFIND", f"/{ACCOUNT}/", headers={"Depth": "0"}, password=value)[0] == 207
        wait_for(ready)

    try:
        change(password)
        yield port, f"/{ACCOUNT}/trial/", change
    finally:
        if process and process.poll() is None:
            process.terminate()
            process.wait(timeout=10)


@contextlib.contextmanager
def nextcloud(directory, password):
    env = dict(os.environ, NEXTCLOUD_ADMIN_USER="testadmin", NEXTCLOUD_ADMIN_PASSWORD="Trial-" + secrets.token_urlsafe(27),
               SQLITE_DATABASE="orgkit", NEXTCLOUD_TRUSTED_DOMAINS="127.0.0.1")
    container = subprocess.check_output([
        "docker", "run", "--detach", "-p", "127.0.0.1::80",
        "-e", "NEXTCLOUD_ADMIN_USER", "-e", "NEXTCLOUD_ADMIN_PASSWORD", "-e", "SQLITE_DATABASE",
        "-e", "NEXTCLOUD_TRUSTED_DOMAINS", IMAGE], env=env, text=True).strip()
    try:
        port = int(subprocess.check_output(["docker", "port", container, "80/tcp"], text=True).strip().split(":")[-1])
        def ready():
            # Print only lifecycle facts. Container configuration and logs may contain credentials.
            state = subprocess.check_output([
                "docker", "inspect", "--format", "{{.State.Status}} {{.State.ExitCode}} {{.State.OOMKilled}}",
                container], text=True, timeout=15).strip()
            if not state.startswith("running "):
                raise RuntimeError("Nextcloud stopped before readiness (status, exit, OOM): " + state)
            status, body = request(port, "GET", "/status.php")
            return status == 200 and json.loads(body)["installed"]
        wait_for(ready)

        def credentials(command, value):
            subprocess.run(["docker", "exec", "-u", "www-data", "-e", "OC_PASS", container,
                            "php", "occ", command, "--password-from-env", ACCOUNT],
                           check=True, env=dict(os.environ, OC_PASS=value))
        credentials("user:add", password)
        yield port, f"/remote.php/dav/calendars/{ACCOUNT}/trial/", lambda value: credentials("user:resetpassword", value)
    finally:
        cleanup = subprocess.run(["docker", "rm", "--force", "--volumes", container], stdout=subprocess.DEVNULL)
        if sys.exc_info()[0] is None:
            cleanup.check_returncode()


def run(provider):
    password = secrets.token_urlsafe(32)
    with tempfile.TemporaryDirectory(prefix="orgkit-calendar-") as folder:
        root = Path(folder)
        with provider(root, password) as (port, path, change):
            xml = b'<c:mkcalendar xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:d="DAV:"><d:set><d:prop><d:displayname>OrgKit trial</d:displayname><c:supported-calendar-component-set><c:comp name="VTODO"/></c:supported-calendar-component-set></d:prop></d:set></c:mkcalendar>'
            status, _ = request(port, "MKCALENDAR", path, xml, {"Content-Type": "application/xml"}, password)
            assert status == 201, ("MKCALENDAR", status)
            writes = []

            class Relay(BaseHTTPRequestHandler):
                def log_message(self, *args):
                    pass

                def forward(self):
                    assert self.path.startswith(path)
                    forwarded = {name: self.headers[name] for name in
                                 ("Authorization", "If-None-Match", "Depth", "Content-Type") if name in self.headers}
                    data = self.rfile.read(int(self.headers.get("Content-Length", 0)))
                    code, response = request(port, self.command, self.path, data, forwarded)
                    if self.command == "PUT":
                        writes.append(code)
                        if len(writes) == 1 and code == 201:
                            # The upstream commit succeeded. Lose the reply on the return path.
                            self.close_connection = True
                            return
                    self.send_response(code)
                    self.send_header("Content-Length", str(len(response)))
                    self.end_headers()
                    self.wfile.write(response)
                do_PUT = do_GET = do_PROPFIND = forward

            with ThreadingHTTPServer(("127.0.0.1", 0), Relay) as relay:
                thread = threading.Thread(target=relay.serve_forever, daemon=True)
                thread.start()
                stack = root / "team"
                hub = str(available_port(3))
                credential = root / "account.secret"
                env = dict(os.environ, PATH=str(Path(sys.executable).parent) + os.pathsep + os.environ["PATH"],
                           TEST_CALENDAR=f"http://127.0.0.1:{relay.server_port}{path}")

                def step(name):
                    subprocess.run(["node", "qualification/calendar.mjs", name, str(stack), hub],
                                   check=True, env=env, timeout=110)

                def contents(value):
                    query = b'<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VTODO"/></c:comp-filter></c:filter></c:calendar-query>'
                    status, raw = request(port, "REPORT", path, query, {"Depth": "1", "Content-Type": "application/xml"}, value)
                    assert status == 207, ("REPORT", status)
                    entries = ElementTree.fromstring(raw).findall(".//{urn:ietf:params:xml:ns:caldav}calendar-data")
                    return [task for entry in entries for task in Calendar.from_ical(entry.text).walk("VTODO")]
                try:
                    assert contents(password) == []
                    credential.write_text(ACCOUNT + ":" + password, encoding="utf-8")
                    step("create")
                    assert writes == [201], writes
                    initial = contents(password)
                    assert len(initial) == 1
                    replacement = secrets.token_urlsafe(32)
                    change(replacement)
                    step("revoked")
                    assert writes[-1] in (401, 403), writes
                    credential.write_text(ACCOUNT + ":" + replacement, encoding="utf-8")
                    step("recover")
                    assert len(writes) == 3 and writes[-1] == 412, writes
                    tasks = contents(replacement)
                    job = json.loads((stack / "job.json").read_text())["id"]
                    assert len(tasks) == 1 and str(tasks[0]["uid"]) == job + "@orgkit.invalid"
                    assert str(tasks[0]["summary"]) == "Follow up on contacts.csv (3 rows)"
                    assert str(tasks[0]["dtstamp"]) == str(initial[0]["dtstamp"])
                    print(json.dumps({"provider": provider.__name__, "putStatus": writes,
                                      "tasks": len(tasks), "credentialRotation": True, "readback": True}))
                finally:
                    relay.shutdown()
                    thread.join()


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("This qualification requires Python assertions")
    run({"radicale": radicale, "nextcloud": nextcloud}[sys.argv[1]])
