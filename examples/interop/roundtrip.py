"""Exercise the existing Python/OpenSSL publisher without installing Node or OrgKit."""

import importlib.util
import json
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from cryptography.hazmat.primitives import serialization
from verify import Rejected, fingerprint, require, verify


def publisher():
    here = Path(__file__).resolve().parent
    path = here / "vocab/publish.py"  # Standalone archive.
    if not path.is_file():
        path = here.parent / "exchange/vocab/publish.py"
    spec = importlib.util.spec_from_file_location("vocab", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def exercise():
    vocab = publisher()
    openssl = os.environ.get("OPENSSL_BIN", "openssl")
    with TemporaryDirectory(prefix="orgkit-standalone-") as work:
        base = Path(work)
        private, public, store = base / "demo.key", base / "demo.pub", base / "registry"
        subprocess.run([openssl, "genpkey", "-algorithm", "Ed25519", "-out", str(private)],
                       check=True, timeout=30)
        subprocess.run([openssl, "pkey", "-in", str(private), "-pubout", "-out", str(public)],
                       check=True, timeout=30)
        pin = fingerprint(serialization.load_pem_public_key(public.read_bytes()))
        vocab.publish(private, public, store, "https://example.org/vocab")
        listing = store / "listing.json"
        report = verify(store, listing, "vocab", pin)
        names = sorted(report["releases"])
        require(names == ["vocab/history@1.0.0", "vocab/revision@1.0.0"], "unexpected signatures")
        bad = json.loads(listing.read_bytes())
        bad["data"]["expires"] = "2001-01-01T00:00:00+00:00"
        bad["signature"] = vocab.sign("orgkit/listing-v1\n" + vocab.sha(vocab.compact(bad["data"])),
                                      private)
        listing.write_bytes(vocab.compact(bad))
        try:
            verify(store, listing, "vocab", pin)
        except Rejected as exc:
            require(str(exc) == "expired listing", "unexpected rejection")
        else:
            raise RuntimeError("expired listing was accepted")
    return {"controlled": True, "verified": names, "rejected": ["expired-signed-listing"]}


if __name__ == "__main__":
    print(json.dumps(exercise(), indent=2))
