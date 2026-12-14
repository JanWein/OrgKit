"""Export just the public reader, tests and Python publisher from a trusted checkout."""

import argparse
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

HERE = Path(__file__).resolve().parent


def pack(output):
    vocab = HERE.parent / "exchange/vocab"
    files = {name: HERE / name for name in (
        "README.md", "requirements.txt", "verify.py", "test_verify.py", "transfer.py",
        "test_transfer.py", "trial.py", "roundtrip.py", "connection-vectors.json", "test_connections.py",
        "handoff.py", "test_handoff.py", "evidence.py", "test_evidence.py"
    )}
    files["LICENSE"] = HERE.parents[1] / "LICENSE"
    for name in ("publish.py", "history.json", "revision.json"):
        files["vocab/" + name] = vocab / name
    # Fixed allowlist and timestamps keep secrets, caches and local paths out of the archive.
    contents = {name: path.read_bytes() for name, path in files.items()}
    with ZipFile(output, "x") as archive:
        for name, data in contents.items():
            entry = ZipInfo("orgkit-interop/" + name)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, data, compress_type=ZIP_DEFLATED)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    pack(parser.parse_args().output)
