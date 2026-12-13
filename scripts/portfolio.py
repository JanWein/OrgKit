"""Package the Portfolio add-on from Git HEAD and a pinned OrgKit runtime ZIP."""

import hashlib
import io
import stat
import subprocess
import sys
from pathlib import Path, PurePosixPath
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

if __package__:
    from .portable import check_path
else:
    from portable import check_path


REPO = Path(__file__).resolve().parents[1]
RUNTIME = "orgkit-runtime-1.12.0"
RUNTIME_SHA256 = "f1813c8c388fa3ce426dd494d8d34c2a414e9cc16374a788eb0981df4dd6a0e5"
ROOT = "orgkit-portfolio-1.0.0"
ADDON = {
    "examples/portfolio/" + name: name
    for name in (
        "README.md", "ANLEITUNG.md", "index.html", "sample.json", "portfolio.mjs",
        "runtime.mjs", "install.mjs", "exchange.mjs", "configured.mjs", "restart.mjs",
        "check/test.mjs", "check/component.json", "check/adapter.mjs",
    )
}
ADDON["LICENSE"] = "LICENSE"


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def files(raw):
    """Read regular files without extracting or interpreting any packaged code."""
    entries, seen = {}, set()
    with ZipFile(io.BytesIO(raw)) as archive:
        for info in archive.infolist():
            path = info.filename.removesuffix("/")
            check_path(path)
            mode = info.external_attr >> 16
            expected = stat.S_IFDIR if info.is_dir() else stat.S_IFREG
            if info.orig_filename != info.filename or stat.S_IFMT(mode) not in (0, expected):
                raise ValueError(f"Unsafe ZIP entry: {path}")
            if path.casefold() in seen:
                raise ValueError(f"Duplicate ZIP path: {path}")
            seen.add(path.casefold())
            if not info.is_dir():
                entries[path] = (stat.S_IMODE(mode), archive.read(info))
    names = {path.casefold() for path in entries}
    for path in names:
        if any(str(parent) in names for parent in PurePosixPath(path).parents):
            raise ValueError(f"ZIP file conflicts with a directory: {path}")
    return entries


def tracked_files():
    raw = subprocess.check_output(
        ["git", "-c", "core.autocrlf=false", "archive", "--format=zip", "HEAD",
         "--", *sorted(ADDON)], cwd=REPO
    )
    tracked = files(raw)
    if tracked.keys() != ADDON.keys():
        raise ValueError("Git archive differs from the Portfolio allowlist")
    # Git tracks only the executable bit for regular files.
    return {ADDON[path]: (0o755 if mode & 0o111 else 0o644, data)
            for path, (mode, data) in tracked.items()}


def build(runtime, destination):
    raw = runtime.read_bytes()
    if sha256(raw) != RUNTIME_SHA256:
        raise ValueError("Runtime ZIP SHA-256 mismatch")
    entries = files(raw)
    if not entries or any(not path.startswith(RUNTIME + "/") for path in entries):
        raise ValueError("Unexpected runtime directory")
    entries.update(tracked_files())
    checksums = "".join(f"{sha256(data)}  {path}\n" for path, (_, data) in sorted(entries.items()))
    entries["SHA256SUMS.txt"] = (0o644, checksums.encode("utf-8"))
    bundle = io.BytesIO()
    with ZipFile(bundle, "w") as archive:
        for path, (mode, data) in sorted(entries.items()):
            info = ZipInfo(f"{ROOT}/{path}", date_time=(1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = (stat.S_IFREG | mode) << 16
            archive.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=6)

    # Verify the complete inventory, decompressed bytes, CRCs and modes before publishing.
    payload = bundle.getvalue()
    if files(payload) != {f"{ROOT}/{path}": entry for path, entry in entries.items()}:
        raise ValueError("Portfolio ZIP verification failed")
    destination.mkdir(parents=True, exist_ok=True)
    output = destination / (ROOT + ".zip")
    with output.open("xb") as target:
        target.write(payload)
    if output.read_bytes() != payload:
        raise ValueError("Written Portfolio ZIP differs from verified archive")
    return output


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: python -B scripts/portfolio.py <runtime.zip> <destination-directory>")
    result = build(Path(sys.argv[1]), Path(sys.argv[2]))
    print(f"{sha256(result.read_bytes())}  {result.name}")
