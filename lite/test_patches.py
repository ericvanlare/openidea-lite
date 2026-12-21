"""Local Git fixtures for the optional patch report."""

import contextlib
import io
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import patches
from test_sync import CONFIG, change, git


class PatchReport(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(temp.name)
        self.output = self.enterContext(contextlib.redirect_stdout(io.StringIO()))
        git("init", "-q", "-b", "lite")
        git("config", "user.name", "Fixture")
        git("config", "user.email", "test@example.invalid")
        git("config", "commit.gpgSign", "false")
        self.base = change(**{CONFIG: "old"})
        git("branch", "main")

    def test_advisory_uses_both_tips_and_reports_renames_away(self):
        path = "src/features/vcs/logStore.ts"
        ours = change(**{path: "shared"})
        git("switch", "-q", "main")
        git("mv", CONFIG, "other.json")
        theirs = change(**{path: "shared"})
        patches.report(ours, theirs)
        report = self.output.getvalue()
        self.assertIn("same at both tips  " + path, report)
        self.assertIn("different  " + CONFIG, report)
        self.assertNotIn("[index]", report)
        self.assertEqual(git("status", "--porcelain"), "")
        self.assertEqual(git("rev-parse", "HEAD"), theirs)

    def test_advisory_never_fetches_missing_commits(self):
        git("config", "remote.origin.promisor", "true")
        git("config", "remote.origin.url", Path.cwd().as_uri())
        trace = Path.cwd() / "trace"
        with patch.dict(os.environ, GIT_TRACE=str(trace)), self.assertRaises(SystemExit):
            patches.report(self.base, "0" * 40)
        self.assertNotIn("git fetch", trace.read_text())
        with self.assertRaises(SystemExit):
            patches.report("HEAD", self.base)
