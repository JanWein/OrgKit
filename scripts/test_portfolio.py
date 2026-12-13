"""Offline packaging checks using tiny in-memory runtime and Git archives."""

import hashlib
import io
import stat
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile, ZipInfo

if __package__:
    from . import portfolio
else:
    import portfolio


def archive(entries):
    buffer = io.BytesIO()
    with ZipFile(buffer, "w") as bundle:
        for path, data, mode in entries:
            info = ZipInfo(path)
            info.external_attr = mode << 16
            bundle.writestr(info, data)
    return buffer.getvalue()


class Portfolio(unittest.TestCase):
    def test_allowlist_modes_checksums_and_repeatability(self):
        source = archive((path, path.encode(), 0o100644) for path in portfolio.ADDON)
        name = portfolio.RUNTIME + "/orgkit"
        data = b"#!/bin/sh\n\x00\xff"
        raw = archive([(name, data, 0o100755)])
        with tempfile.TemporaryDirectory() as folder:
            base = Path(folder)
            runtime = base / "runtime.zip"
            runtime.write_bytes(raw)
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                portfolio.build(runtime, base)
            with patch.object(portfolio, "RUNTIME_SHA256", hashlib.sha256(raw).hexdigest()), \
                    patch.object(portfolio.subprocess, "check_output", return_value=source) as git:
                first = portfolio.build(runtime, base)
                git.assert_called_once_with(
                    ["git", "-c", "core.autocrlf=false", "archive", "--format=zip", "HEAD",
                     "--", *sorted(portfolio.ADDON)],
                    cwd=portfolio.REPO,
                )
                with self.assertRaises(FileExistsError):
                    portfolio.build(runtime, base)
                second = portfolio.build(runtime, base / "second")
                self.assertEqual(first.read_bytes(), second.read_bytes())
            prefix = portfolio.ROOT + "/"
            paths = sorted([*portfolio.ADDON.values(), name])
            with ZipFile(first) as bundle:
                self.assertEqual(bundle.read(prefix + name), data)
                self.assertEqual(bundle.getinfo(prefix + name).external_attr >> 16, 0o100755)
                self.assertEqual(bundle.namelist(),
                                 [prefix + path for path in sorted([*paths, "SHA256SUMS.txt"])])
                expected = "".join(hashlib.sha256(bundle.read(prefix + path)).hexdigest()
                                   + "  " + path + "\n" for path in paths)
                self.assertEqual(bundle.read(prefix + "SHA256SUMS.txt"), expected.encode())

    def test_unsafe_archive_members(self):
        for names in (["../parent"], ["/root"], ["C:/drive"], ["CON.txt"],
                      ["x", "X"], ["file", "FILE/child"]):
            with self.subTest(names=names), self.assertRaises(ValueError):
                portfolio.files(archive((name, b"", 0o100644) for name in names))
        # Windows ZipInfo normalizes backslashes on creation. Alter the raw member names.
        bad = archive([("dir/entry", b"", 0o100644)]).replace(b"dir/entry", b"dir\\entry")
        with self.assertRaises(ValueError):
            portfolio.files(bad)
        with self.assertRaises(ValueError):
            portfolio.files(archive([("link", b"elsewhere", stat.S_IFLNK | 0o777)]))


if __name__ == "__main__":
    unittest.main()
