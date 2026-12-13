"""Download an operator's revocation notice for review using python-tuf."""

import argparse
import hashlib
import json
import re
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

import urllib3
from tuf.api import exceptions
from tuf.ngclient import Updater
from tuf.ngclient.config import UpdaterConfig
from tuf.ngclient.fetcher import FetcherInterface

HEX = re.compile(r"[0-9a-f]{64}")
LIMIT = 65536


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


class RepositoryFetcher(FetcherInterface):
    """Use one origin, without proxies, redirects, authorization or compression."""

    def __init__(self, base):
        self.base = base
        self.http = urllib3.PoolManager()

    def _fetch(self, url):
        if not url.startswith(self.base):
            raise exceptions.DownloadError("Unexpected repository URL")
        response = self.http.request(
            "GET", url, headers={"Accept-Encoding": "identity"}, redirect=False,
            retries=False, preload_content=False, timeout=10,
        )
        with response:
            if response.status != 200:
                raise exceptions.DownloadHTTPError("Repository HTTP failure", response.status)
            if response.headers.get("Content-Encoding", "identity") != "identity":
                raise exceptions.DownloadError("Unexpected content encoding")
            total = 0
            for chunk in response.stream(16384, decode_content=False):
                total += len(chunk)
                if total > 1024 * 1024:
                    raise exceptions.DownloadError("File exceeds one MiB")
                yield chunk


def unique_object(items):
    result = dict(items)
    require(len(items) == len(result), "Duplicate property")
    return result


def validate(data, namespace, fingerprint):
    doc = json.loads(data.decode("utf-8"), object_pairs_hook=unique_object)
    require(isinstance(doc, dict) and set(doc) == {"namespace", "fingerprint", "revoked"},
            "Invalid notice fields")
    require(doc["namespace"] == namespace and doc["fingerprint"] == fingerprint,
            "Notice does not match the operator's namespace and publisher")
    values = doc["revoked"]
    require(isinstance(values, list) and 1 <= len(values) <= 512
            and all(isinstance(s, str) and HEX.fullmatch(s) for s in values)
            and len(set(values)) == len(values), "Invalid release digest list")
    return len(values)


def fetch(repository, root, root_sha256, cache, namespace, fingerprint, output):
    require(re.fullmatch(r"https?://[A-Za-z0-9.-]+(?::[0-9]{1,5})?(?:/[A-Za-z0-9._-]+)*/?",
                         repository), "Use a simple repository URL")
    url = urlsplit(repository)
    require(url.hostname and url.port != 0 and not {".", ".."} & set(url.path.split("/"))
            and (url.scheme == "https" or url.hostname == "127.0.0.1"),
            "HTTPS required outside loopback")
    base = repository.rstrip("/") + "/"
    require(re.fullmatch(r"[a-z][a-z0-9-]{0,47}", namespace), "Invalid namespace")
    require(HEX.fullmatch(fingerprint), "Invalid publisher fingerprint")
    require(root.stat().st_size <= 512000, "Bootstrap too large")
    bootstrap = root.read_bytes()
    require(hashlib.sha256(bootstrap).hexdigest() == root_sha256,
            "Bootstrap digest differs from the independently pinned root")
    require(not output.resolve().is_relative_to(cache.resolve()), "Output must be outside cache")
    cache.mkdir(mode=0o700, parents=True, exist_ok=True)
    # Updater requires exclusive access. Bind the cache to this one channel.
    lock = cache / ".busy"
    client = RepositoryFetcher(base)
    lock.mkdir()
    try:
        binding = cache / "repository.json"
        identity = {"repository": base, "rootSha256": root_sha256}
        if not binding.exists():
            require(set(cache.iterdir()) == {lock}, "Use a new empty metadata cache")
            with binding.open("x", encoding="utf-8") as file:
                json.dump(identity, file)
        require(json.loads(binding.read_text("utf-8")) == identity,
                "This cache belongs to another repository or bootstrap")
        metadata = cache / "metadata"
        metadata.mkdir(exist_ok=True)
        updater = Updater(str(metadata), base + "metadata/", target_base_url=base + "targets/",
                          fetcher=client, bootstrap=bootstrap, config=UpdaterConfig(max_delegations=0))
        updater.refresh()
        target = updater.get_targetinfo(namespace + ".json")
        require(target and target.length <= LIMIT and set(target.hashes) == {"sha256"}
                and HEX.fullmatch(target.hashes["sha256"]), "Missing or invalid TUF target")
        # download_target can replace files. Use a private staging directory.
        with TemporaryDirectory(dir=cache) as stage:
            path = Path(stage) / "notice.json"
            updater.download_target(target, str(path))
            data = path.read_bytes()
            count = validate(data, namespace, fingerprint)
        with output.open("xb") as file:
            file.write(data)
        return {"namespace": namespace, "fingerprint": fingerprint, "count": count,
                "sha256": target.hashes["sha256"], "policyApplied": False}
    finally:
        client.http.clear()
        lock.rmdir()


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("repository")
    cli.add_argument("root", type=Path)
    cli.add_argument("root_sha256")
    cli.add_argument("cache", type=Path)
    cli.add_argument("namespace")
    cli.add_argument("fingerprint")
    cli.add_argument("output", type=Path)
    args = cli.parse_args()
    try:
        print(json.dumps(fetch(**vars(args)), indent=2))
    except (OSError, ValueError, exceptions.DownloadError, exceptions.RepositoryError,
            urllib3.exceptions.HTTPError, RecursionError) as error:
        cli.exit(1, f"Notice download failed ({type(error).__name__}). Check pins, cache, "
                    "repository and output path.\n")
