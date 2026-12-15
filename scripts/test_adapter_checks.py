"""Offline packaging checks. The simulated Git archive never reads the working tree."""

import hashlib
import io
import stat
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile, ZipInfo

if __package__:
    from . import adapter_checks as kit
else:
    import adapter_checks as kit


def archive(entries):
    buffer = io.BytesIO()
    with ZipFile(buffer, "w") as bundle:
        for path, (mode, content) in entries.items():
            info = ZipInfo(path)
            info.external_attr = mode << 16
            bundle.writestr(info, content)
    return buffer.getvalue()


class AdapterChecks(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.runtime = Path(work.name) / "runtime.zip"
        self.destination = Path(work.name) / "new release"
        self.entries = {
            "orgkit-runtime-1.36.0/orgkit": (0o100755, b"#!/bin/sh\n"),
            "orgkit-runtime-1.36.0/bin/orgkit.js": (0o100755, b"// CLI\n"),
            "orgkit-runtime-1.36.0/assets/data": (0o100644, b"\x00\xff\r\n"),
            "orgkit-runtime-1.36.0/LICENSE": (0o100644, b"runtime license"),
        }
        self.runtime.write_bytes(archive(self.entries))
        self.source = {path: (0o100644, path.encode()) for path in kit.ADDON}

    def pin_fixture(self):
        return patch.object(kit, "RUNTIME_SHA256", hashlib.sha256(self.runtime.read_bytes()).hexdigest())

    def test_handoff_entry_points_and_guides_bundled(self):
        for name in ("handoff.mjs", "team.mjs", "stage.mjs", "source.mjs", "fixture.mjs",
                     "HANDOFF.md", "UEBERGABE.md", "handoff.test.mjs", "handoff-args.test.mjs"):
            self.assertEqual(kit.ADDON["examples/adapter-checks/" + name], name)
        self.assertEqual(len(set(kit.ADDON.values())), len(kit.ADDON))

    def test_channel_history_and_reviewer_policy_bundled(self):
        for name in (
            "history.json", "history-reference.json", "history-suite.mjs", "history-suite.test.mjs",
            "history-channel.py", "history-channel.mjs", "history-channel.test.mjs",
            "history-demo.mjs", "history-publish.mjs", "history-layers.mjs", "history-hub.mjs",
            "history-cutover.mjs", "history-export.mjs", "compare.mjs",
            "reviewer-policy.mjs", "reviewer-policy.test.mjs",
            "HISTORY.md", "VERLAUF.md",
        ):
            self.assertEqual(kit.ADDON["examples/adapter-checks/" + name], name)

    def test_pinned_input_required_before_git_access(self):
        with patch.object(kit.subprocess, "check_output") as git:
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                kit.build(self.runtime, self.destination)
            git.assert_not_called()
        self.assertFalse(self.destination.exists())

    def test_exact_inventory_checksums_and_repeatability(self):
        self.assertEqual(len(kit.ADDON), 62)
        self.assertTrue({"channel.py", "channel.mjs", "channel.json", "git.mjs", "channel-demo.mjs",
                         "channel-hub.mjs", "channel-layers.mjs"} <= set(kit.ADDON.values()))
        self.assertTrue({"project.json", "desk.json", "workflow.mjs"} <= set(kit.ADDON.values()))
        with self.pin_fixture(), patch.object(kit.subprocess, "check_output",
                                              return_value=archive(self.source)) as git:
            first = kit.build(self.runtime, self.destination)
            git.assert_called_once_with(
                ["git", "-c", "core.autocrlf=false", "archive", "--format=zip", "HEAD",
                 "--", *sorted(kit.ADDON)], cwd=kit.REPO
            )
            # Entry order and Git's serialization of non-executable files may differ.
            git.return_value = archive({p: (0, data) for p, (_, data) in reversed(self.source.items())})
            second = kit.build(self.runtime, self.destination / "second")
            with self.assertRaises(FileExistsError):
                kit.build(self.runtime, self.destination)
            self.assertEqual(first.read_bytes(), second.read_bytes())
        root = "orgkit-adapter-checks-1.3.0"
        self.assertEqual(first.name, root + ".zip")
        expected = {**self.entries, **{kit.ADDON[p]: entry for p, entry in self.source.items()}}
        checksums = "".join(hashlib.sha256(data).hexdigest() + "  " + name + "\n"
                            for name, (_, data) in sorted(expected.items()))
        expected["SHA256SUMS.txt"] = (0o100644, checksums.encode())
        with ZipFile(first) as bundle:
            self.assertEqual(bundle.namelist(), [root + "/" + path for path in sorted(expected)])
            for name, (mode, data) in expected.items():
                info = bundle.getinfo(root + "/" + name)
                self.assertEqual(info.external_attr >> 16, mode)
                self.assertEqual(info.date_time, (1980, 1, 1, 0, 0, 0))
                self.assertEqual(bundle.read(info), data)

    def test_partial_extra_or_unsafe_git_archive_rejected(self):
        name = "examples/adapter-checks/verify.py"
        for source in (
            {path: entry for path, entry in self.source.items() if path != name},
            {**self.source, "examples/adapter-checks/other.py": (0o100644, b"extra")},
            {**self.source, name: (stat.S_IFLNK | 0o777, b"elsewhere")},
            {**self.source, "../outside": (0o100644, b"bad")},
        ):
            with self.subTest(paths=list(source)), self.pin_fixture(), \
                    patch.object(kit.subprocess, "check_output", return_value=archive(source)):
                with self.assertRaises(ValueError):
                    kit.build(self.runtime, self.destination)
                self.assertFalse(self.destination.exists())

    def test_wrong_root_empty_or_ambiguous_runtime_rejected(self):
        for entries in (
            {},
            {**self.entries, "outside": (0o100644, b"bad")},
            {**self.entries, "orgkit-runtime-1.36.0/OrgKit": (0o100644, b"conflict")},
        ):
            self.runtime.write_bytes(archive(entries))
            with self.subTest(paths=list(entries)), self.pin_fixture(), \
                    patch.object(kit.subprocess, "check_output") as git:
                with self.assertRaises(ValueError):
                    kit.build(self.runtime, self.destination)
                git.assert_not_called()
                self.assertFalse(self.destination.exists())


if __name__ == "__main__":
    unittest.main()
