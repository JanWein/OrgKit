"""Build the portable runtime from a reviewed Git HEAD, without using local build output."""

import json
import re
import shutil
import stat
import subprocess
import sys
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

REPO = Path(__file__).resolve().parents[1]
POSIX = b'#!/bin/sh\nexec node "$(dirname "$0")/bin/orgkit.js" "$@"\n'
WINDOWS = b'@echo off\r\nnode "%~dp0bin\\orgkit.js" %*\r\n'


def check_path(path):
    for part in path.split("/"):
        if (not part or part.endswith((" ", ".")) or re.search(r'[<>:"\\|?*\x00-\x1f]', part)
                or re.fullmatch(r'(?i)(aux|nul|prn|con|com\d|lpt\d)(\..*)?', part)
                or part.lower().startswith(".env")
                or part.lower() in {".git", ".orgkit", ".npmrc", ".bin", "__pycache__"}
                or re.search(r'(?i)\.(key|pem|token|secret|pfx|sqlite\d*|node|dll|so|exe|dylib)$', part)):
            raise ValueError(f"Unexpected runtime path: {path}")


def build(destination):
    npm = shutil.which("npm")
    if not npm:
        raise RuntimeError("Building the ZIP requires npm on PATH")
    with tempfile.TemporaryDirectory(prefix="orgkit-build-") as directory:
        base = Path(directory)
        src, prod = base / "src", base / "prod"
        prod.mkdir()
        source = base / "tree.zip"
        subprocess.run(["git", "archive", "--format=zip", "-o", str(source), "HEAD"],
                       cwd=REPO, check=True)
        with ZipFile(source) as tracked:
            for info in tracked.infolist():
                if info.is_dir():
                    continue
                check_path(info.filename)
                if (stat.S_ISLNK(info.external_attr >> 16)
                        or info.filename.split("/")[0] in {"dist", "node_modules", "releases"}):
                    raise ValueError(f"Unexpected source entry: {info.filename}")
            tracked.extractall(src)

        for name in ("package.json", "package-lock.json"):
            shutil.copyfile(src / name, prod / name)
        version = json.loads((src / "package.json").read_bytes())["version"]
        if not re.fullmatch(r"\d+\.\d+\.\d+", version):
            raise ValueError("Expected a stable version")
        root = f"orgkit-runtime-{version}"
        output = destination / (root + ".zip")
        if output.exists():
            raise FileExistsError(output)
        packages = json.loads((prod / "package-lock.json").read_bytes())["packages"]
        for name, entry in packages.items():
            if name and (not entry.get("integrity", "").startswith("sha512-")
                         or not entry.get("resolved", "").startswith("https://registry.npmjs.org/")):
                raise ValueError(f"Expected a pinned npm tarball: {name}")

        ci = [npm, "ci", "--ignore-scripts", "--no-audit", "--no-fund"]
        subprocess.run([*ci, "--include=dev"], cwd=src, check=True)
        subprocess.run([npm, "run", "build"], cwd=src, check=True)
        subprocess.run([*ci, "--omit=dev", "--no-bin-links"], cwd=prod, check=True)
        subprocess.run([npm, "ls", "--omit=dev", "--all", "--silent"], cwd=prod,
                       stdout=subprocess.DEVNULL, check=True)

        # Only the tracked commit, freshly built assets and lockfile installation can enter the ZIP.
        archive = base / "runtime.zip"
        seen = set()
        with ZipFile(archive, "x") as bundle:
            def add(name, data, mode=0o644):
                check_path(name)
                if name.casefold() in seen:
                    raise ValueError(f"Duplicate path on a case-insensitive system: {name}")
                seen.add(name.casefold())
                info = ZipInfo(f"{root}/{name}", date_time=(1980, 1, 1, 0, 0, 0))
                info.create_system = 3
                info.external_attr = (stat.S_IFREG | mode) << 16
                bundle.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=6)

            with ZipFile(source) as tracked:
                for info in tracked.infolist():
                    if not info.is_dir():
                        add(info.filename, tracked.read(info),
                            0o755 if info.external_attr >> 16 & 0o111 else 0o644)
            add("orgkit", POSIX, 0o755)
            add("orgkit.cmd", WINDOWS)
            for parent, tree in ((src, "dist"), (prod, "node_modules")):
                for file in sorted((parent / tree).rglob("*"), key=lambda f: f.as_posix()):
                    name = file.relative_to(parent).as_posix()
                    if file.is_symlink():
                        raise ValueError(f"Unexpected symlink: {name}")
                    if file.is_dir() or name == "node_modules/.package-lock.json":
                        continue
                    if not file.is_file():
                        raise ValueError(f"Not a regular file: {name}")
                    if re.fullmatch(r"(?:node_modules/(?:@[^/]+/)?[^/]+/)+package\.json", name):
                        entry = packages[name.removesuffix("/package.json")]
                        if (entry.get("dev") or entry.get("cpu") or entry.get("os")
                                or entry["version"] != json.loads(file.read_bytes())["version"]):
                            raise ValueError(f"Unexpected production dependency: {name}")
                    add(name, file.read_bytes())
        required = {"start.md", "bin/orgkit.js", "dist/index.html", "dist/assets/licenses.txt"}
        required.update((name + "/package.json").casefold() for name, entry in packages.items()
                        if name and not entry.get("dev") and not entry.get("optional"))
        if not required <= seen:
            raise ValueError(f"Missing files: {required - seen}")
        destination.mkdir(parents=True, exist_ok=True)
        with archive.open("rb") as data, output.open("xb") as target:
            shutil.copyfileobj(data, target)
        print(f"{output.name} · {len(seen)} files · {output.stat().st_size} bytes")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python scripts/portable.py <output-directory>")
    build(Path(sys.argv[1]).resolve())
