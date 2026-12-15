"""Package only the allowlisted Portfolio Audit files from Git HEAD."""

import argparse
import io
from pathlib import Path
import stat
import subprocess
from zipfile import ZipFile, ZipInfo

if __package__:
    from .portfolio import files, sha256
else:
    from portfolio import files, sha256


ROOT = Path(__file__).resolve().parents[1]
PACKAGE = "orgkit-portfolio-audit-1.3.0"
FILES = (
    "ANLEITUNG.md", "KEYS.md", "LESEKONTEN.md", "LICENSE", "READERS.md", "README.md",
    "SCHLUESSEL.md", "STAGES.md", "STUFEN.md", "accounts.html",
    "audit.mjs", "capture.mjs", "files.mjs", "installation.mjs",
    "readback.mjs", "readers.mjs", "receipts.mjs", "review.mjs",
    "stage-capture.mjs", "stage-ledger.mjs", "stage-review.mjs", "stages.mjs", "witness-policy.mjs",
)


def tracked_files():
    paths = {name if name == "LICENSE" else "examples/portfolio-audit/" + name: name
             for name in FILES}
    raw = subprocess.check_output(
        ["git", "-c", "core.autocrlf=false", "archive", "--format=zip", "HEAD",
         "--", *sorted(paths)], cwd=ROOT
    )
    tracked = files(raw)
    if tracked.keys() != paths.keys():
        raise ValueError("Git archive differs from the Portfolio Audit allowlist")
    return {paths[path]: data for path, (_, data) in tracked.items()}


def build(directory):
    # Normalize order, timestamps and permissions independently of the checkout.
    expected = {PACKAGE + "/" + name: (0o644, data) for name, data in tracked_files().items()}
    bundle = io.BytesIO()
    with ZipFile(bundle, "w") as archive:
        for path, (mode, data) in sorted(expected.items()):
            info = ZipInfo(path, date_time=(1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = (stat.S_IFREG | mode) << 16
            archive.writestr(info, data)
    payload = bundle.getvalue()
    if files(payload) != expected:
        raise ValueError("Portfolio Audit ZIP verification failed")
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / (PACKAGE + ".zip")
    with target.open("xb") as output:
        output.write(payload)
    if target.read_bytes() != payload:
        raise ValueError("Written Portfolio Audit ZIP differs from verified archive")
    return target


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    result = build(parser.parse_args().directory)
    print(sha256(result.read_bytes()), result.name)
