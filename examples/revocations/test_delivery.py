"""Controlled TUF delivery rehearsal on a loopback-only server."""

import hashlib
import json
import subprocess
import sys
import unittest
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

from securesystemslib.signer import CryptoSigner
from tuf.api import exceptions
from tuf.api.metadata import MetaFile, Metadata, Root, Snapshot, TargetFile, Targets, Timestamp

from fetch import fetch, validate

CLI = None


def sha(data):
    return hashlib.sha256(data).hexdigest()


class Feed:
    """Small in-memory repository. Never expose signing keys over HTTP."""

    def __init__(self):
        self.expires = datetime.now(timezone.utc) + timedelta(hours=1)
        self.signers = {role: CryptoSigner.generate_ed25519()
                        for role in ("root", "targets", "snapshot", "timestamp")}
        self.bootstrap = self.root(1)

    def root(self, version, previous=None):
        metadata = Metadata(Root(version=version, expires=self.expires))
        for role, signer in self.signers.items():
            metadata.signed.add_key(signer.public_key, role)
        metadata.sign(self.signers["root"])
        if previous is not None:
            metadata.sign(previous, append=True)
        return metadata.to_bytes()

    def signed(self, payload):
        metadata = Metadata(payload)
        metadata.sign(self.signers[payload.type])
        return metadata.to_bytes()

    def publish(self, version, data):
        target = TargetFile.from_data("acme.json", data, ["sha256"])
        targets = self.signed(Targets(version, expires=self.expires,
                                      targets={target.path: target}))
        snapshot = self.signed(Snapshot(version, expires=self.expires, meta={
            "targets.json": MetaFile.from_data(version, targets, ["sha256"]),
        }))
        timestamp = self.signed(Timestamp(
            version, expires=self.expires,
            snapshot_meta=MetaFile.from_data(version, snapshot, ["sha256"]),
        ))
        return {
            "/metadata/timestamp.json": timestamp,
            f"/metadata/{version}.snapshot.json": snapshot,
            f"/metadata/{version}.targets.json": targets,
            f"/targets/{sha(data)}.acme.json": data,
        }


class Delivery(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.feed = Feed()
        self.root = self.folder / "bootstrap.json"
        self.root.write_bytes(self.feed.bootstrap)
        self.pin = sha(self.feed.bootstrap)
        self.publisher = sha(b"controlled publisher")
        self.paths = {}
        self.requests = []
        paths, requests = self.paths, self.requests

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                requests.append(self.path)
                data = paths.get(self.path)
                self.send_response(404 if data is None else 200)
                self.send_header("Content-Length", str(len(data or b"")))
                self.end_headers()
                self.wfile.write(data or b"")

        server = HTTPServer(("127.0.0.1", 0), Handler)
        self.addCleanup(server.server_close)
        self.base = f"http://127.0.0.1:{server.server_port}"
        thread = Thread(target=server.serve_forever, args=(0.02,))
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)

    def notice(self, *digests):
        return json.dumps({"namespace": "acme", "fingerprint": self.publisher,
                           "revoked": digests}).encode()

    def download(self, name, operator="east", **changes):
        args = dict(repository=self.base, root=self.root, root_sha256=self.pin,
                    cache=self.folder / operator, namespace="acme",
                    fingerprint=self.publisher, output=self.folder / name)
        return fetch(**{**args, **changes})

    def test_update_tampering_rollback_and_independent_caches(self):
        first = self.notice(sha(b"one"))
        second = self.notice(sha(b"one"), sha(b"two"))
        v1 = self.feed.publish(1, first)
        self.paths.update(v1)
        self.assertEqual(self.download("first")["count"], 1)
        self.assertEqual(self.download("copy", "west")["count"], 1)

        v2 = self.feed.publish(2, second)
        self.paths.update(v2)
        self.paths[f"/targets/{sha(second)}.acme.json"] = second[:-1] + b"!"
        with self.assertRaises(exceptions.LengthOrHashMismatchError):
            self.download("bad")
        self.assertFalse((self.folder / "bad").exists())

        self.paths.update(v2)
        self.assertEqual(self.download("second")["count"], 2)
        self.assertEqual((self.folder / "second").read_bytes(), second)
        with self.assertRaises(FileExistsError):
            self.download("first")
        self.assertEqual((self.folder / "first").read_bytes(), first)

        self.paths.update(v1)
        with self.assertRaises(exceptions.BadVersionNumberError):
            self.download("stale")
        self.assertFalse((self.folder / "stale").exists())
        # West has seen only timestamp 1 and cannot yet detect this freeze.
        self.assertEqual(self.download("still-first", "west")["count"], 1)
        self.paths.update(v2)
        self.assertEqual(self.download("caught-up", "west")["count"], 2)

    def test_pinned_bootstrap_and_root_rotation(self):
        self.paths.update(self.feed.publish(1, self.notice(sha(b"one"))))
        unknown = self.folder / "other.json"
        unknown.write_bytes(Feed().bootstrap)
        with self.assertRaisesRegex(ValueError, "Bootstrap digest"):
            self.download("bad", root=unknown)
        self.assertEqual(self.requests, [])
        self.download("first")
        with self.assertRaisesRegex(ValueError, "another repository"):
            self.download("bad", repository=self.base + "/different")
        old = self.feed.signers["root"]
        self.feed.signers["root"] = CryptoSigner.generate_ed25519()
        self.paths["/metadata/2.root.json"] = self.feed.root(2)
        with self.assertRaises(exceptions.UnsignedMetadataError):
            self.download("bad")
        self.assertFalse((self.folder / "bad").exists())
        self.paths["/metadata/2.root.json"] = self.feed.root(2, previous=old)
        self.download("rotated")
        self.assertEqual((self.folder / "east/metadata/root.json").read_bytes(),
                         self.paths["/metadata/2.root.json"])

    def test_expiry_destination_and_notice_checks(self):
        digest = sha(b"one")
        self.paths.update(self.feed.publish(1, self.notice(digest)))
        with self.assertRaisesRegex(ValueError, "does not match"):
            self.download("bad", fingerprint=sha(b"other"))
        with self.assertRaisesRegex(ValueError, "outside cache"):
            self.download("east/metadata/timestamp.json")
        with self.assertRaisesRegex(ValueError, "HTTPS required"):
            self.download("bad", repository="http://example.org")
        self.assertFalse((self.folder / "bad").exists())
        notice = self.notice(digest)
        for data in (self.notice(), self.notice(digest, digest), self.notice("wrong"),
                     b'{"namespace":"acme",' + notice[1:]):
            with self.assertRaises(ValueError):
                validate(data, "acme", self.publisher)
        self.feed.expires = datetime.now(timezone.utc) - timedelta(minutes=5)
        self.paths.update(self.feed.publish(2, notice))
        with self.assertRaises(exceptions.ExpiredMetadataError):
            self.download("expired")
        self.assertFalse((self.folder / "expired").exists())

    def test_cli_review_and_offline_enforcement(self):
        if CLI is None:
            self.skipTest("Pass --orgkit PATH to test the optional CLI preview")

        def orgkit(*args):
            return json.loads(subprocess.check_output(
                ["node", CLI, *args], cwd=self.folder, timeout=60,
            ))

        project = self.folder / "publisher"
        orgkit("create", "acme/notice", project)
        self.publisher = orgkit("fingerprint", project / "keys/acme.pub")["fingerprint"]
        original = project / "policy.json"
        before = original.read_bytes()
        blueprint = project / "blueprint.json"
        lock = project / "selection.lock.json"
        orgkit("lock", blueprint, lock, "--policy", original)
        index = json.loads((project / "registries/acme/index.json").read_bytes())
        revoked = [entry["sha256"] for entry in index["packages"][:2]]
        self.paths.update(self.feed.publish(1, self.notice(*revoked)))
        output = self.folder / "received.json"
        command = [
            sys.executable, "-B", Path(__file__).with_name("fetch.py").resolve(),
            self.base, self.root, self.pin, self.folder / "west", "acme", self.publisher, output,
        ]
        result = subprocess.check_output(command, cwd=self.folder, timeout=60)
        self.assertEqual(json.loads(result)["count"], 2)
        received = output.read_bytes()
        retry = subprocess.run(command, cwd=self.folder, capture_output=True, timeout=60)
        self.assertEqual(retry.returncode, 1)
        self.assertEqual(retry.stdout, b"")
        self.assertIn(b"FileExistsError", retry.stderr)
        self.assertEqual(output.read_bytes(), received)
        candidate = project / "candidate.json"
        preview = orgkit("revoke", output, candidate, "--policy", original)
        self.assertEqual(preview["additions"], revoked)
        self.assertEqual(preview["input"], sha(output.read_bytes()))
        self.assertEqual(original.read_bytes(), before)
        self.assertFalse(candidate.exists())
        approved = orgkit("revoke", output, candidate, "--policy", original,
                          "--review", preview["review"])
        self.assertTrue(approved["written"])
        self.assertEqual(approved["nextPolicy"], preview["nextPolicy"])
        self.assertEqual(original.read_bytes(), before)
        # Isolate a temporary fixture. Both reads must use the same local proofs.
        (project / "registries").rename(project / "offline")
        self.assertTrue(orgkit("catalog", "--locked", lock, "--policy", original))
        denied = subprocess.run(
            ["node", CLI, "catalog", "--locked", lock, "--policy", candidate],
            cwd=self.folder, capture_output=True, timeout=60,
        )
        self.assertEqual(denied.returncode, 1)
        self.assertIn(b"Revoked release", denied.stderr)


if __name__ == "__main__":
    if "--orgkit" in sys.argv:
        pos = sys.argv.index("--orgkit")
        CLI = (Path(sys.argv[pos + 1]) / "bin/orgkit.js").resolve(strict=True)
        del sys.argv[pos:pos + 2]
    unittest.main()
