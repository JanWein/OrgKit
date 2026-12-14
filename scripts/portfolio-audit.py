"""Build the standalone review and readback tool without npm or private installation files."""

import argparse
import hashlib
from pathlib import Path
import stat
from zipfile import ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = "orgkit-portfolio-audit-1.2.0"
FILES = (
    "ANLEITUNG.md", "KEYS.md", "LICENSE", "README.md", "SCHLUESSEL.md", "STAGES.md", "STUFEN.md",
    "audit.mjs", "capture.mjs", "files.mjs",
    "installation.mjs", "readback.mjs", "receipts.mjs", "review.mjs",
    "stage-capture.mjs", "stage-ledger.mjs", "stage-review.mjs", "stages.mjs", "witness-policy.mjs",
)


def build(directory):
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / (PACKAGE + ".zip")
    with ZipFile(target, "x") as archive:
        for name in FILES:
            source = ROOT / name if name == "LICENSE" else ROOT / "examples" / "portfolio-audit" / name
            if source.is_symlink() or not source.is_file():
                raise ValueError("Missing or linked distribution file")
            info = ZipInfo(PACKAGE + "/" + name, date_time=(1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = (stat.S_IFREG | 0o644) << 16
            archive.writestr(info, source.read_bytes())
    print(hashlib.sha256(target.read_bytes()).hexdigest(), target.name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    build(parser.parse_args().directory)
