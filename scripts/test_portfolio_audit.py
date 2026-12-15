"""Verify the standalone reader package without local keys or a working installation."""

import importlib
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

if __package__:
    from .test_portfolio import archive
else:
    from test_portfolio import archive


kit = importlib.import_module(".portfolio-audit" if __package__ else "portfolio-audit", __package__)


class PortfolioAudit(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.destination = Path(work.name) / "new kit"
        self.paths = sorted("examples/portfolio-audit/" + name if name != "LICENSE" else name
                            for name in kit.FILES)
        self.entries = [(path, path.encode() + b"\n", 0o100644) for path in self.paths]

    def test_committed_files_and_reproducible_zip(self):
        self.assertEqual(len(set(kit.FILES)), 23)
        self.assertTrue({"readers.mjs", "READERS.md", "LESEKONTEN.md", "accounts.html",
                         "audit.mjs", "stages.mjs", "witness-policy.mjs"} <= set(kit.FILES))
        with patch.object(kit.subprocess, "check_output", return_value=archive(self.entries)) as git:
            target = kit.build(self.destination)
            git.assert_called_once_with(
                ["git", "-c", "core.autocrlf=false", "archive", "--format=zip", "HEAD",
                 "--", *self.paths], cwd=kit.ROOT
            )
            git.return_value = archive((path, data, 0o100755)
                                       for path, data, _ in reversed(self.entries))
            second = kit.build(self.destination / "repeat")
            self.assertEqual(target.read_bytes(), second.read_bytes())
            with self.assertRaises(FileExistsError):
                kit.build(self.destination)
        root = "orgkit-portfolio-audit-1.3.0"
        self.assertEqual(target.name, root + ".zip")
        with ZipFile(target) as bundle:
            self.assertEqual(bundle.namelist(), [root + "/" + name for name in sorted(kit.FILES)])
            for path, data, _ in self.entries:
                info = bundle.getinfo(root + "/" + Path(path).name)
                self.assertEqual(bundle.read(info), data)
                self.assertEqual(info.external_attr >> 16, stat.S_IFREG | 0o644)
                self.assertEqual(info.date_time, (1980, 1, 1, 0, 0, 0))

    def test_reject_incomplete_extra_or_unsafe_files_before_output(self):
        path = "examples/portfolio-audit/readers.mjs"
        incomplete = [entry for entry in self.entries if entry[0] != path]
        for entries in (
            incomplete,
            [*self.entries, ("examples/portfolio-audit/access.json", b"private", 0o100644)],
            [*self.entries, (path.upper(), b"duplicate", 0o100644)],
            [*incomplete, (path, b"elsewhere", stat.S_IFLNK | 0o777)],
            [*self.entries, ("../outside", b"bad", 0o100644)],
        ):
            with self.subTest(paths=[e[0] for e in entries]), \
                    patch.object(kit.subprocess, "check_output", return_value=archive(entries)):
                with self.assertRaises(ValueError):
                    kit.build(self.destination)
                self.assertFalse(self.destination.exists())


if __name__ == "__main__":
    unittest.main()
