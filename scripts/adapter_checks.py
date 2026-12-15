"""Package the adapter checks from Git HEAD with the published, pinned OrgKit runtime."""

import io
import stat
import subprocess
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

if __package__:
    from .portfolio import files, sha256
else:
    from portfolio import files, sha256


REPO = Path(__file__).resolve().parents[1]
RUNTIME = "orgkit-runtime-1.36.0"
RUNTIME_SHA256 = "345b56eb1d59404a0be8283fc73766e462d7aa69302f29c32c1983c35271fe58"
ROOT = "orgkit-adapter-checks-1.3.0"
ADDON = {
    "examples/adapter-checks/" + name: name
    for name in (
        "checks.mjs", "json.mjs", "invoke.mjs", "invoke.test.mjs",
        "suite.mjs", "suite.test.mjs", "proof.mjs", "proof.test.mjs",
        "git.mjs", "git.test.mjs", "channel.py", "channel.mjs", "channel.json",
        "channel-demo.mjs", "channel-hub.mjs", "channel-layers.mjs",
        "receipts.test.mjs", "channel.test.mjs",
        "tickets.mjs", "queue.json", "demo.mjs", "checks.test.mjs",
        "desk.json", "project.json", "workflow.mjs",
        "README.md", "ANLEITUNG.md", "verify.py", "test_verify.py", "requirements.txt",
        "HANDOFF.md", "UEBERGABE.md", "handoff.mjs", "handoff.test.mjs", "handoff-args.test.mjs",
        "source.mjs", "source.test.mjs", "team.mjs", "team.test.mjs", "stage.mjs", "stage.test.mjs",
        "fixture.mjs", "fixture.test.mjs",
        "reviewer-policy.mjs", "reviewer-policy.test.mjs", "HISTORY.md", "VERLAUF.md",
        "history.json", "history-reference.json", "history-suite.mjs", "history-suite.test.mjs",
        "history-channel.mjs", "history-channel.py", "history-channel.test.mjs",
        "history-demo.mjs", "history-publish.mjs", "history-layers.mjs",
        "history-cutover.mjs", "history-hub.mjs", "history-export.mjs", "compare.mjs",
    )
}
ADDON["LICENSE"] = "LICENSE"


def tracked_files():
    raw = subprocess.check_output(
        ["git", "-c", "core.autocrlf=false", "archive", "--format=zip", "HEAD",
         "--", *sorted(ADDON)], cwd=REPO
    )
    tracked = files(raw)
    if tracked.keys() != ADDON.keys():
        raise ValueError("Git archive differs from the adapter checks allowlist")
    return {ADDON[path]: (0o755 if mode & 0o111 else 0o644, data)
            for path, (mode, data) in tracked.items()}


def build(runtime, destination):
    raw = runtime.read_bytes()
    if sha256(raw) != RUNTIME_SHA256:
        raise ValueError("Runtime ZIP SHA-256 mismatch")
    entries = files(raw)
    if not entries or any(not name.startswith(RUNTIME + "/") for name in entries):
        raise ValueError("Unexpected runtime directory")
    entries.update(tracked_files())
    checksums = "".join(f"{sha256(data)}  {path}\n" for path, (_, data) in sorted(entries.items()))
    entries["SHA256SUMS.txt"] = (0o644, checksums.encode("utf-8"))

    # Keep timestamps, ordering and file modes independent of the build machine.
    bundle = io.BytesIO()
    with ZipFile(bundle, "w") as archive:
        for path, (mode, data) in sorted(entries.items()):
            info = ZipInfo(f"{ROOT}/{path}", date_time=(1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = (stat.S_IFREG | mode) << 16
            archive.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=6)

    payload = bundle.getvalue()
    if files(payload) != {f"{ROOT}/{path}": entry for path, entry in entries.items()}:
        raise ValueError("Adapter checks ZIP verification failed")
    destination.mkdir(parents=True, exist_ok=True)
    output = destination / (ROOT + ".zip")
    with output.open("xb") as target:
        target.write(payload)
    if output.read_bytes() != payload:
        raise ValueError("Written adapter checks ZIP differs from verified archive")
    return output


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: python -B scripts/adapter_checks.py <runtime.zip> <destination-directory>")
    result = build(Path(sys.argv[1]), Path(sys.argv[2]))
    print(f"{sha256(result.read_bytes())}  {result.name}")
