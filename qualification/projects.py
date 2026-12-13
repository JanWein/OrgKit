"""Disposable Gitea and Matrix Synapse servers, only bound to IPv4 loopback."""
import base64
import contextlib
import http.client
import json
import os
from pathlib import Path
import secrets
import subprocess
import tempfile
import time
from urllib.parse import quote

GITEA = "gitea/gitea@sha256:aa90e8f00b755b0d665214ab9c14447ea44d3190dbe6b6d0cb46cd9c4f55d309"
SYNAPSE = "matrixdotorg/synapse@sha256:e2fe2a5087ace65923dee10611996212f56219bccc56888e3585b95426dd0044"
USER = "orgkitlab"


def docker(*args):
    result = subprocess.run(["docker", *args], stdout=subprocess.PIPE, text=True, timeout=180)
    if result.returncode:
        raise RuntimeError("Docker step failed: " + args[0])
    return result.stdout.strip()


def request(port, path, body=None, auth=None):
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    try:
        headers = {"Content-Type": "application/json"}
        if auth:
            headers["Authorization"] = auth
        connection.request("POST" if body is not None else "GET", path,
                           json.dumps(body) if body is not None else None, headers)
        response = connection.getresponse()
        data = response.read()
        if response.status // 100 != 2:
            raise RuntimeError(f"Trial request failed on {path.split('?')[0]} ({response.status})")
        return json.loads(data)
    finally:
        connection.close()


@contextlib.contextmanager
def service(image, port, check, *options):
    container = docker("run", "-d", "-p", f"127.0.0.1::{port}", *options, image)
    try:
        address = int(docker("port", container, f"{port}/tcp").split(":")[-1])
        for _ in range(90):
            try:
                request(address, check)
                break
            except (OSError, ValueError, RuntimeError, http.client.HTTPException):
                time.sleep(1)
        else:
            raise RuntimeError("Service unavailable on " + str(port))
        yield container, address
    finally:
        docker("stop", container)
        # Wait for removal before releasing the temporary Synapse volume.
        docker("rm", "-v", container)


def delayed_check(root, port, basic):
    """Control a delayed Gitea status without running user-supplied CI jobs.

    The controller alone publishes statuses. A separate private repository and
    the local channel keep this test independent of the Gitea/Matrix exercise.
    """
    repo = f"/api/v1/repos/{USER}/checks/"
    request(port, "/api/v1/user/repos", {"name": "checks", "private": True, "auto_init": True}, basic)
    commit = request(port, repo + "commits?limit=1", auth=basic)[0]["sha"]
    reader = request(port, f"/api/v1/users/{USER}/tokens", {
        "name": "status-reader", "scopes": ["read:repository"]}, basic)["sha1"]
    (root / "ci.secret").write_text(reader, encoding="utf-8")
    context = "orgkit/verify"
    settings = {
        "gitea": {"url": f"http://127.0.0.1:{port}{repo}", "credentialFile": "gitea.secret"},
        "commitStatus": {"context": context, "creator": USER, "credentialFile": "ci.secret"},
    }
    (root / "checks.json").write_text(json.dumps(settings), encoding="utf-8")
    status = repo + "statuses/" + commit
    issues = repo + "issues?state=all&type=issues"
    request(port, status, {"state": "pending", "context": context}, basic)
    started = time.monotonic()
    with subprocess.Popen(["node", "examples/projects/status-trial.mjs", str(root)],
                          stdin=subprocess.PIPE) as trial:
        try:
            # Node signals readiness only after applying and reconciling while pending.
            observed = root / "observed.json"
            while not observed.is_file():
                if trial.poll() is not None or time.monotonic() - started > 90:
                    raise RuntimeError("The pending Gitea status was not observed")
                time.sleep(0.1)
            elapsed = time.monotonic() - started
            assert elapsed >= 16 and json.loads(observed.read_text(encoding="utf-8")) == commit
            assert request(port, issues, auth=basic) == []
            request(port, status, {"state": "success", "context": context}, basic)
            trial.communicate(input=b"success", timeout=90)
            if trial.returncode:
                raise RuntimeError("Gitea status trial failed after the transition")
        finally:
            if trial.poll() is None:
                trial.kill()
                trial.wait()
    created = request(port, issues, auth=basic)
    assert len(created) == 1 and commit in created[0]["body"]
    print(json.dumps({"delayedStatusSeconds": int(elapsed), "issuesWhilePending": 0,
                      "reviewedIssues": len(created), "readbackAfterTeardown": True}))


def run():
    with tempfile.TemporaryDirectory(prefix="orgkit-projects-") as directory, contextlib.ExitStack() as stack:
        root = Path(directory)
        volume = docker("volume", "create")
        stack.callback(docker, "volume", "rm", volume)
        mount = volume + ":/data"
        docker("run", "--rm", "-v", mount, "-e", "SYNAPSE_SERVER_NAME=localhost",
               "-e", "SYNAPSE_REPORT_STATS=no", SYNAPSE, "generate")
        matrix, mp = stack.enter_context(service(SYNAPSE, 8008, "/_matrix/client/versions", "-v", mount))
        git, gp = stack.enter_context(service(GITEA, 3000, "/api/v1/version",
            "-e", "GITEA__security__INSTALL_LOCK=true", "-e", "GITEA__database__DB_TYPE=sqlite3",
            "-e", "GITEA__service__DISABLE_REGISTRATION=true", "-e", "GITEA__server__DISABLE_SSH=true"))
        # A leading '-' in a random value can be parsed as a CLI option.
        password = secrets.token_hex(32)
        docker("exec", "--user", "git", git, "gitea", "admin", "user", "create", "--username", USER,
               "--email", "orgkitlab@example.org", "--password", password, "--must-change-password=false")
        basic = "Basic " + base64.b64encode(f"{USER}:{password}".encode()).decode("ascii")
        request(gp, "/api/v1/user/repos", {"name": "trial", "private": True, "auto_init": True}, basic)
        token = request(gp, f"/api/v1/users/{USER}/tokens", {
            "name": "trial", "scopes": ["read:repository", "write:issue", "read:user"]}, basic)["sha1"]
        repo = f"/api/v1/repos/{USER}/trial/"
        commit = request(gp, repo + "commits?limit=1", auth=basic)[0]["sha"]
        mpw = secrets.token_hex(32)
        docker("exec", matrix, "register_new_matrix_user", "http://localhost:8008", "-c",
               "/data/homeserver.yaml", "-u", USER, "-p", mpw, "--no-admin")
        matrix_token = request(mp, "/_matrix/client/v3/login", {"type": "m.login.password",
            "identifier": {"type": "m.id.user", "user": USER}, "password": mpw})["access_token"]
        bearer = "Bearer " + matrix_token
        room_id = request(mp, "/_matrix/client/v3/createRoom", {
            "name": "OrgKit trial", "preset": "private_chat", "creation_content": {"m.federate": False}}, bearer)["room_id"]
        room = "/_matrix/client/v3/rooms/" + quote(room_id, safe="") + "/"
        config = {}
        for name, value, port, path in [("matrix", matrix_token, mp, room), ("gitea", token, gp, repo)]:
            config[name] = {"url": f"http://127.0.0.1:{port}{path}", "credentialFile": name + ".secret"}
            (root / (name + ".secret")).write_text(value, encoding="utf-8")
        (root / "config.json").write_text(json.dumps(config), encoding="utf-8")
        subprocess.run(["node", "qualification/projects.mjs", directory], timeout=120, check=True)
        reported = request(gp, "/api/v1/version")["version"]
        subprocess.run(["node", "qualification/openapi.mjs", "gitea", str(gp),
                        reported, directory], timeout=90, check=True)
        issues = request(gp, repo + "issues?state=all&type=issues", auth=basic)
        assert len(issues) == 1 and commit in issues[0]["body"]
        events = request(mp, room + "messages?dir=b&limit=20", auth=bearer)["chunk"]
        messages = [event for event in events if event["type"] == "m.room.message"]
        assert len(messages) == 1
        assert messages[0]["content"]["body"] == f"project-demo · Review ticket #{issues[0]['number']} opened for commit {commit}."
        print(json.dumps({"giteaIssues": len(issues), "matrixNotices": len(messages),
                          "commitVerified": True, "readbackAfterTeardown": True}))
        delayed_check(root, gp, basic)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Enable Python assertions")
    os.umask(0o077)
    run()
