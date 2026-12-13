"""Example independent static publisher for these two capability definitions.

Usage: python publish.py PRIVATE_KEY PUBLIC_KEY NEW_DIRECTORY REGISTRY_URL
OpenSSL 3 signs the release records and detailed listing. No OrgKit imports.
"""
from pathlib import Path
import base64
import datetime
import hashlib
import json
import os
import subprocess
import sys
import tempfile


def sha(data):
    return hashlib.sha256(data).hexdigest()


def compact(data):
    # These descriptors contain strings and arrays. Preserve the documented field order.
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def sign(message, key):
    with tempfile.TemporaryDirectory() as work:
        source = Path(work) / "input"
        source.write_bytes(message.encode("utf-8"))
        signature = subprocess.check_output([
            os.environ.get("OPENSSL_BIN", "openssl"), "pkeyutl", "-sign", "-rawin",
            "-inkey", str(key), "-in", str(source),
        ])
        return base64.b64encode(signature).decode("ascii")


def publish(key, public, folder, location):
    folder.mkdir()
    packages, releases = [], []
    for slug in ("revision", "history"):
        raw = Path(__file__).with_name(slug + ".json").read_bytes()
        manifest = json.loads(raw)
        name, version, digest = manifest["name"], manifest["version"], sha(raw)
        if name != "vocab/" + slug or manifest["kind"] != "Capability":
            raise ValueError("Unexpected capability")
        signature = sign(f"orgkit/v1\n{name}\n{version}\n{digest}\n", key)
        (folder / (digest + ".json")).write_bytes(raw)
        releases.append({"name": name, "version": version, "sha256": digest, "signature": signature})
        packages.append({
            "name": name, "version": version, "title": manifest["title"],
            "offers": [], "requires": [], "kind": "Capability", "sha256": digest,
            "description": manifest["description"],
        })
    (folder / "index.json").write_bytes(compact({"apiVersion": "orgkit/v1", "packages": releases}))
    expires = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=7)
    data = {
        "apiVersion": "orgkit/listing-v1", "namespace": "vocab",
        "owner": "Example engineering standards group", "license": "MIT",
        "source": "https://example.org/vocab", "location": location,
        "expires": expires.isoformat(timespec="seconds"), "packages": packages,
    }
    signature = sign("orgkit/listing-v1\n" + sha(compact(data)), key)
    envelope = {"data": data, "publicKey": public.read_text(encoding="ascii"), "signature": signature}
    (folder / "listing.json").write_bytes(compact(envelope))


if __name__ == "__main__":
    publish(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]), sys.argv[4])
