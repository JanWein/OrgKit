"""Disposable Gitea and Matrix Synapse servers, only bound to IPv4 loopback."""
import base64
import contextlib
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import tempfile
import time
from urllib.parse import quote

GITEA = "gitea/gitea@sha256:aa90e8f00b755b0d665214ab9c14447ea44d3190dbe6b6d0cb46cd9c4f55d309"
SYNAPSE = "matrixdotorg/synapse@sha256:e2fe2a5087ace65923dee10611996212f56219bccc56888e3585b95426dd0044"
USER = "orgkitlab"


def docker(*args):
    # Account creation passes ephemeral passwords to CLIs. Keep the arguments
    # and any echoed credentials out of CI logs, including on a timeout.
    try:
        result = subprocess.run(["docker", *args], stdout=subprocess.PIPE, text=True, timeout=180,
                                stderr=subprocess.DEVNULL if args[0] == "exec" else None)
    except subprocess.TimeoutExpired:
        raise RuntimeError("Docker step timed out: " + args[0]) from None
    if result.returncode:
        raise RuntimeError("Docker step failed: " + args[0])
    return result.stdout.strip()


def request(port, path, body=None, auth=None, *, method=None):
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    try:
        headers = {"Content-Type": "application/json"}
        if auth:
            headers["Authorization"] = auth
        connection.request(method or ("POST" if body is not None else "GET"), path,
                           json.dumps(body) if body is not None else None, headers)
        response = connection.getresponse()
        data = response.read()
        if response.status // 100 != 2:
            raise RuntimeError(f"Trial request failed on {path.split('?')[0]} ({response.status})")
        return None if response.status == 204 else json.loads(data)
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


def gitea_account(git, user):
    # A leading '-' in a random value can be parsed as a CLI option.
    password = secrets.token_hex(32)
    docker("exec", "--user", "git", git, "gitea", "admin", "user", "create", "--username", user,
           "--email", f"{user}@example.org", "--password", password, "--must-change-password=false")
    return "Basic " + base64.b64encode(f"{user}:{password}".encode()).decode("ascii")


def matrix_sessions(matrix, port, user, count):
    password = secrets.token_hex(32)
    docker("exec", matrix, "register_new_matrix_user", "http://localhost:8008", "-c",
           "/data/homeserver.yaml", "-u", user, "-p", password, "--no-admin")
    # Each login creates a separate session for the same disposable user.
    body = {"type": "m.login.password", "identifier": {"type": "m.id.user", "user": user},
            "password": password}
    return [request(port, "/_matrix/client/v3/login", body)["access_token"] for _ in range(count)]


def matrix_room(matrix, port, user, name):
    [token] = matrix_sessions(matrix, port, user, 1)
    room_id = request(port, "/_matrix/client/v3/createRoom", {
        "name": name, "preset": "private_chat", "creation_content": {"m.federate": False}},
        "Bearer " + token)["room_id"]
    return "/_matrix/client/v3/rooms/" + quote(room_id, safe="") + "/", token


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


def portfolio_fixture(root, git, gp, matrix, mp, prefix, *, check_readers=False):
    """Create isolated repositories, rooms and observer accounts on the loopback servers."""
    context = "orgkit/verify"
    teams, commits, services, observers = {}, {}, {}, {}
    targets, access, readers = [], [], []
    tokens = set()

    def credential(name, token):
        assert token and token not in tokens
        tokens.add(token)
        path = root / (name + ".secret")
        path.write_text(token, encoding="utf-8")
        return path.name

    def publish(key, state):
        repo, basic, _, _ = services[key]
        commit = commits[key]
        assert request(gp, repo + "commits?limit=1&page=1", auth=basic)[0]["sha"] == commit
        request(gp, repo + "statuses/" + commit, {"state": state, "context": context}, basic)
        # Verify the same context and revision before releasing the waiting operator.
        status = request(gp, repo + f"commits/{commit}/status?limit=50&page=1", auth=basic)
        assert status["sha"] == commit and len(status["statuses"]) == 1
        entry = status["statuses"][0]
        assert entry["creator"]["login"] == teams[key]["commitStatus"]["creator"]
        assert entry["context"] == context and entry["status"] == state

    for key, project in [("billing", "Billing"), ("stock", "Stock")]:
        user = prefix + key
        basic = gitea_account(git, user)
        created = request(gp, "/api/v1/user/repos", {
            "name": key, "private": True, "auto_init": True}, basic)
        assert created["private"] and created["full_name"] == f"{user}/{key}"
        repo = f"/api/v1/repos/{user}/{key}/"
        commits[key] = request(gp, repo + "commits?limit=1", auth=basic)[0]["sha"]
        endpoint = f"/api/v1/users/{user}/tokens"
        issues = request(gp, endpoint, {
            "name": "issues", "scopes": ["read:repository", "write:issue", "read:user"]}, basic)["sha1"]
        reader = request(gp, endpoint, {
            "name": "status-reader", "scopes": ["read:repository"]}, basic)["sha1"]
        # A distinct observer with repository read permission. Its account and
        # the service fixture remain under the same test administrator.
        observer = user + "observer"
        account = gitea_account(git, observer)
        request(gp, repo + "collaborators/" + observer, {"permission": "read"}, basic, method="PUT")
        endpoint = f"/api/v1/users/{observer}/tokens"
        scopes = ["read:user", "read:repository", "read:issue"]
        auditor = request(gp, endpoint, {"name": "audit", "scopes": scopes}, account)["sha1"]
        permissions = request(gp, repo.rstrip("/"), auth=account)["permissions"]
        assert permissions["pull"] and not permissions["push"] and not permissions["admin"]
        room, token = matrix_room(matrix, mp, user, "OrgKit " + project)
        rotate = check_readers and key == "billing"
        witness, *renewed = matrix_sessions(matrix, mp, observer, 2 if rotate else 1)
        request(mp, room + "invite", {"user_id": f"@{observer}:localhost"}, "Bearer " + token)
        request(mp, room + "join", {}, "Bearer " + witness)
        services[key] = (repo, basic, room, "Bearer " + token)
        observers[key] = ("token " + auditor, "Bearer " + witness)
        teams[key] = {
            "id": key, "project": project,
            "gitea": {"url": f"http://127.0.0.1:{gp}{repo}",
                      "credentialFile": credential(key + "-gitea", issues)},
            "commitStatus": {"context": context, "creator": user,
                             "credentialFile": credential(key + "-ci", reader)},
            "matrix": {"url": f"http://127.0.0.1:{mp}{room}",
                       "credentialFile": credential(key + "-matrix", token)},
        }
        # Record service identities at creation, independently of the delivery receipts.
        assert type(created["id"]) is int and created["id"] > 0
        url = teams[key]["gitea"]["url"]
        targets.append({
            "id": key, "project": project,
            "gitea": {"url": url, "repositoryId": created["id"], "author": user},
            "matrix": {"url": teams[key]["matrix"]["url"], "sender": f"@{user}:localhost"},
            "commitStatus": {"context": context, "creator": user},
        })
        access.append({
            "id": key,
            "gitea": {"url": url, "credentialFile": credential(key + "-audit", auditor)},
            "matrix": {"url": teams[key]["matrix"]["url"],
                       "credentialFile": credential(key + "-observer", witness)},
        })
        if check_readers:
            # Bind the provisioned account using its original login, independently
            # of either audit token and before any delivery or receipt exists.
            identity = request(gp, "/api/v1/user", auth=account)
            assert identity["login"] == observer and type(identity["id"]) is int and identity["id"] > 0
            readers.append({
                "id": key,
                "gitea": {**access[-1]["gitea"], "login": observer, "userId": identity["id"]},
                "matrix": {**access[-1]["matrix"], "userId": f"@{observer}:localhost"},
            })
            if rotate:
                replacement = request(gp, endpoint, {"name": "renewed", "scopes": scopes}, account)
                credential(key + "-renewed-gitea", replacement["sha1"])
                credential(key + "-renewed-matrix", renewed[0])
        publish(key, "success" if key == "billing" else "pending")
    assert commits["billing"] != commits["stock"]
    assert teams["billing"]["matrix"]["url"] != teams["stock"]["matrix"]["url"]
    (root / "portfolio.json").write_text(json.dumps({"teams": list(teams.values())}), encoding="utf-8")
    (root / "targets.json").write_text(json.dumps({"teams": targets}), encoding="utf-8")
    (root / "access.json").write_text(json.dumps({"teams": access}), encoding="utf-8")
    if check_readers:
        # A separate directory lets the trial replace credentials in place
        # without touching the service, legacy reader or controller files.
        private = root / "readers"
        private.mkdir(mode=0o700)
        for team in readers:
            for service in ("gitea", "matrix"):
                name = team[service]["credentialFile"]
                (private / name).write_bytes((root / name).read_bytes())
        (private / "access.json").write_bytes((root / "access.json").read_bytes())
        document = {"apiVersion": "orgkit/portfolio-readers-v1", "teams": readers}
        (private / "readers.json").write_bytes((json.dumps(document, indent=2) + "\n").encode("utf-8"))

    def readback(key, ready, *, waiting=False, observer=False):
        repo, basic, room, bearer = services[key]
        if observer:
            basic, bearer = observers[key]
        commit = commits[key]
        project = teams[key]["project"]
        user = teams[key]["commitStatus"]["creator"]
        issues = request(gp, repo + "issues?state=all&type=issues", auth=basic)
        events = request(mp, room + "messages?dir=b&limit=100", auth=bearer)["chunk"]
        messages = [event for event in events if event["type"] == "m.room.message"]
        if not ready:
            assert issues == [] and messages == []
            return
        assert len(issues) == 1 and len(messages) == (0 if waiting else 1)
        issue = issues[0]
        assert issue["user"]["login"] == user and issue["title"] == f"Review {project} at {commit[:12]}"
        prefix = f"Review Git commit {commit}.\n\norgkit-delivery-"
        marker = issue["body"].removeprefix(prefix)
        assert issue["body"].startswith(prefix) and re.fullmatch("[a-f0-9]{64}", marker)
        if waiting:
            return issue["id"], marker
        message = messages[0]
        assert message["sender"] == f"@{user}:localhost"
        text = f"{project} · Review ticket #{issue['number']} opened for commit {commit}."
        assert message["content"] == {"body": text, "msgtype": "m.text", "m.mentions": {}}
        return issue["id"], marker, message["event_id"]

    return commits, services, publish, readback


def project_checkpoint(root, trial, name):
    deadline = time.monotonic() + 180
    path = root / (name + ".json")
    while not path.is_file():
        if trial.poll() is not None or time.monotonic() > deadline:
            raise RuntimeError("Project trial did not reach " + name)
        time.sleep(0.1)
    return json.loads(path.read_text(encoding="utf-8"))


def single_project_dispatch(root, gp, basic, mp, bearer):
    """Regress an already approved single-project review, then verify the exact retry."""
    created = request(gp, "/api/v1/user/repos", {
        "name": "dispatch", "private": True, "auto_init": True}, basic)
    assert created["private"] and created["full_name"] == f"{USER}/dispatch"
    repo = f"/api/v1/repos/{USER}/dispatch/"
    commit = request(gp, repo + "commits?limit=1&page=1", auth=basic)[0]["sha"]
    # Reuse the fixture account but keep issue and message histories separate.
    room_id = request(mp, "/_matrix/client/v3/createRoom", {
        "name": "Dispatch check", "preset": "private_chat",
        "creation_content": {"m.federate": False}}, bearer)["room_id"]
    room = "/_matrix/client/v3/rooms/" + quote(room_id, safe="") + "/"
    context = "orgkit/verify"
    settings = {
        "layout": "engineering",
        "gitea": {"url": f"http://127.0.0.1:{gp}{repo}", "credentialFile": "gitea.secret"},
        "matrix": {"url": f"http://127.0.0.1:{mp}{room}", "credentialFile": "matrix.secret"},
        "commitStatus": {"context": context, "creator": USER, "credentialFile": "ci.secret"},
    }
    (root / "dispatch.json").write_text(json.dumps(settings), encoding="utf-8")

    def publish(state):
        assert request(gp, repo + "commits?limit=1&page=1", auth=basic)[0]["sha"] == commit
        request(gp, repo + "statuses/" + commit, {"state": state, "context": context}, basic)
        status = request(gp, repo + f"commits/{commit}/status?limit=50&page=1", auth=basic)
        assert status["sha"] == commit and len(status["statuses"]) == 1
        entry = status["statuses"][0]
        assert entry["creator"]["login"] == USER and entry["context"] == context
        assert entry["status"] == state

    def readback():
        issues = request(gp, repo + "issues?state=all&type=issues", auth=basic)
        events = request(mp, room + "messages?dir=b&limit=100", auth=bearer)["chunk"]
        return issues, [event for event in events if event["type"] == "m.room.message"]

    publish("success")
    with subprocess.Popen(["node", "examples/projects/status-trial.mjs", str(root), "--dispatch"],
                          stdin=subprocess.PIPE) as trial:
        try:
            approval = project_checkpoint(root, trial, "dispatch-approved")
            assert approval["commit"] == commit and re.fullmatch("[a-f0-9]{64}", approval["id"])
            assert readback() == ([], [])
            publish("failure")
            trial.stdin.write(b"regressed\n")
            trial.stdin.flush()
            assert project_checkpoint(root, trial, "dispatch-blocked") == approval
            assert readback() == ([], [])
            publish("success")
            trial.stdin.write(b"restored\n")
            trial.stdin.flush()
            ticket = project_checkpoint(root, trial, "dispatch-ticket")
            issues, messages = readback()
            assert len(issues) == 1 and not messages
            issue = issues[0]
            assert ticket == {**approval, "number": issue["number"]}
            assert issue["user"]["login"] == USER
            assert issue["title"] == f"Review project-demo at {commit[:12]}"
            assert issue["body"] == f"Review Git commit {commit}.\n\norgkit-delivery-{approval['id']}"
            trial.communicate(input=b"notify\n", timeout=180)
            if trial.returncode:
                raise RuntimeError("Single-project dispatch trial failed after ticket recovery")
        finally:
            if trial.poll() is None:
                trial.kill()
                trial.wait()

    issues, messages = readback()
    assert len(issues) == len(messages) == 1
    for field in ("id", "number", "body", "title"):
        assert issues[0][field] == issue[field]
    reference = json.loads((root / "dispatch-event.json").read_text(encoding="utf-8"))
    assert messages[0]["event_id"] == reference and messages[0]["sender"] == f"@{USER}:localhost"
    text = f"project-demo · Review ticket #{issue['number']} opened for commit {commit}."
    assert messages[0]["content"] == {"body": text, "msgtype": "m.text", "m.mentions": {}}
    print(json.dumps({"singleProjectDispatch": True, "regressedIssues": 0, "regressedNotices": 0,
                      "retriedSameDelivery": True, "giteaIssues": 1, "matrixNotices": 1,
                      "readbackAfterTeardown": True}))


def project_destinations(root, git, gp, matrix, mp, *, nested=False, layers=None):
    """Regress and restore an approved check, then verify both projects after teardown."""
    prefix = "orgkitlayers" if layers else "orgkitdept" if nested else "orgkit"
    commits, _, publish, readback = portfolio_fixture(root, git, gp, matrix, mp, prefix,
                                                      check_readers=not nested)
    command = ["node", "qualification/project-destinations.mjs", str(root)]
    if nested:
        command.append("--organisation")
    else:
        command.append("--check-readers")
    if layers:
        assert nested
        command.append("--published-layers")
    with subprocess.Popen(command, stdin=subprocess.PIPE, env={**os.environ, **(layers or {})}) as trial:
        def checkpoint(name):
            return project_checkpoint(root, trial, name)

        try:
            review = checkpoint("billing-approved")
            assert review["commit"] == commits["billing"] and re.fullmatch("[a-f0-9]{64}", review["id"])
            publish("billing", "failure")
            trial.stdin.write(b"billing-failure\n")
            trial.stdin.flush()
            assert checkpoint("billing-blocked") == review
            readback("billing", False)
            readback("stock", False)
            publish("billing", "success")
            trial.stdin.write(b"billing-recovered\n")
            trial.stdin.flush()
            assert checkpoint("first-project") == commits
            billing = readback("billing", True)
            assert billing[1] == review["id"]
            readback("stock", False)
            publish("stock", "success")
            trial.communicate(input=b"success", timeout=180)
            if trial.returncode:
                raise RuntimeError("Project destination trial failed after Stock passed")
        finally:
            if trial.poll() is None:
                trial.kill()
                trial.wait()
    assert readback("billing", True) == billing
    stock = readback("stock", True)
    assert all(a != b for a, b in zip(billing, stock, strict=True))
    evidence = {}
    if nested:
        # Match the restarted worker's receipts to retained service objects using
        # accounts distinct from both the controller and delivery credentials.
        records = json.loads((root / "organisation-receipts.json").read_text(encoding="utf-8"))
        assert set(records) == {"billing", "stock"}
        for key, actual in [("billing", billing), ("stock", stock)]:
            assert readback(key, True, observer=True) == actual
            assert records[key] == {"id": actual[1], "reference": actual[2]}
        updates = json.loads((root / "organisation-updates.json").read_text(encoding="utf-8"))
        preserved = updates["preserved"]
        assert updates["blockedRetarget"] is True and updates["nestedUpdates"] == 2
        assert updates["activeUnchanged"] == 2
        assert updates["latePublications"] == (0 if layers else 2)
        assert updates["restoredRevision"] == 1
        assert updates["resumedAfterFailure"] is True and updates["blockedUnsafeRestore"] is True
        assert len(preserved) == len(set(preserved)) == 2 and preserved[0] == billing[1]
        assert all(re.fullmatch("[a-f0-9]{64}", job) for job in preserved)
        evidence = {"nestedOrganisation": True, "verifiedAfterRestart": True,
                    "matchedObserverReceipts": 2, "nestedUpdates": updates["nestedUpdates"],
                    "latePublications": updates["latePublications"], "activeUnchanged": updates["activeUnchanged"],
                    "preservedReviews": len(preserved), "blockedRetarget": updates["blockedRetarget"],
                    "restoredRevision": updates["restoredRevision"],
                    "resumedAfterFailure": updates["resumedAfterFailure"],
                    "blockedUnsafeRestore": updates["blockedUnsafeRestore"]}
        if layers:
            assert updates["publisherJobs"] == updates["receivedEditions"] == 3
            assert updates["issuerKeysAtRecipient"] == 0
            assert not (root / "publisher-keys").exists()
            evidence.update({k: updates[k] for k in ("publisherJobs", "receivedEditions", "issuerKeysAtRecipient")})
    print(json.dumps({"isolatedProjects": 2, "pendingIssues": 0, "pendingNotices": 0,
                      "regressedIssues": 0, "regressedNotices": 0, "retriedSameDelivery": True,
                      "giteaIssues": 2, "matrixNotices": 2, "readbackAfterTeardown": True,
                      "separateObserverAccounts": True, **evidence}))


def project_stages(root, git, gp, matrix, mp):
    """Extend a running portfolio with a second team, retaining the first team's decisions."""
    root.mkdir(mode=0o700)
    commits, services, publish, readback = portfolio_fixture(root, git, gp, matrix, mp, "orgkitstage",
                                                            check_readers=True)
    with subprocess.Popen(["node", "qualification/project-stages.mjs", str(root)],
                          stdin=subprocess.PIPE) as trial:
        def resume(signal):
            trial.stdin.write((signal + "\n").encode("ascii"))
            trial.stdin.flush()

        try:
            rejected = project_checkpoint(root, trial, "billing-rejected")
            assert rejected["commit"] == commits["billing"]
            readback("billing", False)
            readback("stock", False)

            # The controller alone can advance the branch. A second success on
            # the rejected SHA would be deduplicated by the status monitor.
            repo, basic, _, _ = services["billing"]
            branch = request(gp, repo.rstrip("/"), auth=basic)["default_branch"]
            result = request(gp, repo + "contents/next-review.json", {
                "branch": branch, "message": "Review the next Billing revision",
                "content": base64.b64encode(b'{"project":"Billing","revision":2}\n').decode("ascii"),
            }, basic)
            latest = request(gp, repo + "commits?limit=2&page=1", auth=basic)
            assert len(latest) == 2 and latest[1]["sha"] == rejected["commit"]
            commits["billing"] = latest[0]["sha"]
            assert commits["billing"] == result["commit"]["sha"]
            assert commits["billing"] not in (rejected["commit"], commits["stock"])
            publish("billing", "success")
            resume("billing-next")

            pending = project_checkpoint(root, trial, "billing-waiting")
            assert pending["commit"] == commits["billing"] and pending["id"] != rejected["id"]
            ticket = readback("billing", True, waiting=True)
            assert ticket[1] == pending["id"]
            readback("stock", False)
            resume("upgrade")

            upgraded = project_checkpoint(root, trial, "stock-pending")
            assert upgraded["commit"] == commits["stock"]
            billing = readback("billing", True)
            assert billing[:2] == ticket and billing[2] == upgraded["reference"]
            readback("stock", False)
            publish("stock", "success")
            trial.communicate(input=b"stock-ready\n", timeout=180)
            if trial.returncode:
                raise RuntimeError("Staged portfolio trial failed after Stock passed")
        finally:
            if trial.poll() is None:
                trial.kill()
                trial.wait()

    # Check every issue and room message independently of the signed audit.
    # This also rules out extra effects on the previously rejected revision.
    assert readback("billing", True) == billing
    stock = readback("stock", True)
    delivered = json.loads((root / "stock-delivered.json").read_text(encoding="utf-8"))
    assert stock[1:] == (delivered["id"], delivered["reference"])
    assert all(a != b for a, b in zip(billing, stock, strict=True))
    print(json.dumps({"appliedStages": 2, "billingCommits": 2, "rejectedWithoutWrite": 1,
                      "waitingNoticePreserved": True, "giteaIssues": 2, "matrixNotices": 2,
                      "readbackAfterTeardown": True, "separateObserverAccounts": True}))


@contextlib.contextmanager
def project_servers():
    """Give each exercise its own stores, accounts and normal server rate limits."""
    with contextlib.ExitStack() as stack:
        volume = docker("volume", "create")
        stack.callback(docker, "volume", "rm", volume)
        mount = volume + ":/data"
        docker("run", "--rm", "-v", mount, "-e", "SYNAPSE_SERVER_NAME=localhost",
               "-e", "SYNAPSE_REPORT_STATS=no", SYNAPSE, "generate")
        matrix, mp = stack.enter_context(service(SYNAPSE, 8008, "/_matrix/client/versions", "-v", mount))
        git, gp = stack.enter_context(service(GITEA, 3000, "/api/v1/version",
            "-e", "GITEA__security__INSTALL_LOCK=true", "-e", "GITEA__database__DB_TYPE=sqlite3",
            "-e", "GITEA__service__DISABLE_REGISTRATION=true", "-e", "GITEA__server__DISABLE_SSH=true"))
        yield git, gp, matrix, mp


def run():
    # Pass the public artifacts and separately pinned job outputs to the
    # additional recipient trial only. Never fall back on partial configuration.
    names = ("ORGKIT_EDITION_INBOX", "ORGKIT_EDITION_ANCHOR", "ORGKIT_FORGE_SIGNER",
             "ORGKIT_DEPARTMENTS_SIGNER", "ORGKIT_ORGANISATIONS_SIGNER")
    layers = {k: os.environ.pop(k) for k in names if k in os.environ}
    if layers and (len(layers) != len(names) or not all(layers.values())):
        raise RuntimeError("Incomplete edition publisher evidence")
    with tempfile.TemporaryDirectory(prefix="orgkit-projects-") as directory, project_servers() as services:
        git, gp, matrix, mp = services
        root = Path(directory)
        basic = gitea_account(git, USER)
        request(gp, "/api/v1/user/repos", {"name": "trial", "private": True, "auto_init": True}, basic)
        token = request(gp, f"/api/v1/users/{USER}/tokens", {
            "name": "trial", "scopes": ["read:repository", "write:issue", "read:user"]}, basic)["sha1"]
        repo = f"/api/v1/repos/{USER}/trial/"
        commit = request(gp, repo + "commits?limit=1", auth=basic)[0]["sha"]
        room, matrix_token = matrix_room(matrix, mp, USER, "OrgKit trial")
        bearer = "Bearer " + matrix_token
        config = {"layout": "engineering"}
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
                          "nestedDesk": True, "commitVerified": True, "readbackAfterTeardown": True}))
        delayed_check(root, gp, basic)
        single_project_dispatch(root, gp, basic, mp, bearer)
    # The observer renewal adds a fifth login to each of the next two
    # portfolios. Use isolated servers with their normal Synapse limits.
    with tempfile.TemporaryDirectory(prefix="orgkit-portfolio-") as directory, project_servers() as services:
        project_destinations(Path(directory), *services)
    with tempfile.TemporaryDirectory(prefix="orgkit-stages-") as directory, project_servers() as services:
        project_stages(Path(directory) / "stages", *services)
    with tempfile.TemporaryDirectory(prefix="orgkit-nested-") as directory, project_servers() as services:
        project_destinations(Path(directory), *services, nested=True)
    if layers:
        with tempfile.TemporaryDirectory(prefix="orgkit-layers-") as directory, project_servers() as services:
            project_destinations(Path(directory), *services, nested=True, layers=layers)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Enable Python assertions")
    os.umask(0o077)
    run()
