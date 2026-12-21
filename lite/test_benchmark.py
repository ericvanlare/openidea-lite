"""Offline reporting and trial isolation checks."""

import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

import benchmark as b
import git_log_benchmark as gl


def report():
    samples = {mode: [dict.fromkeys(b.METRICS, 100) for _ in range(3)] for mode in b.MODES}
    return dict(conditions=dict(trials=3, idle_seconds=2), samples=samples,
                source=dict(lite="a" * 40, tree="b" * 40, upstream=None, dirty=False))


class Benchmark(unittest.TestCase):
    def test_median_and_both_thresholds(self):
        current, old = report(), report()
        for a, z in zip(current["samples"]["Lite"], old["samples"]["Lite"]):
            a.update(edit_ms=130, file_ms=29, git_ms=135, memory_mib=131, cpu_ms=10)
            z.update(file_ms=10, git_ms=110, cpu_ms=0)
        current["samples"]["Lite"][0].update(edit_ms=1, file_ms=5000, memory_mib=400)
        table = "\n".join(b.summary(current, old))
        self.assertEqual(table.count("Investigate"), 1)
        self.assertIn("+30.0 (+30.0%) **Investigate**", table)
        self.assertIn("131.0 | 100.0 | +31.0", table)
        self.assertIn("10.0 | 0.0 | —", table)

    def test_unavailable(self):
        data = report()
        data["samples"]["Lite"][1]["cpu_ms"] = None
        b.validate(data, data["conditions"])
        self.assertIn("Lite | Startup CPU (ms) | — | 100.0 | —", b.summary(data, report()))
        self.assertIn("No compatible baseline", "\n".join(b.summary(data, None)))

    def test_invalid_samples(self):
        for change in ({"git_ms": -1}, {"edit_ms": None}, {"file_ms": float("nan")},
                       {"memory_mib": False}, {"definition_ms": None}, {"path": "/private"}):
            data = report()
            data["samples"]["Lite"][0].update(change)
            with self.assertRaises(ValueError):
                b.validate(data, data["conditions"])

    def test_retired_paired_reports_are_not_baselines(self):
        old = report()
        old["samples"] = {"Off": [], "Automatic": []}
        with self.assertRaises(ValueError):
            b.validate(old, report()["conditions"])

    def test_newest_compatible(self):
        with tempfile.TemporaryDirectory() as folder:
            files = [Path(folder) / str(i) for i in range(6)]
            cfg = report()["conditions"]
            files[1].write_text("{")
            other = report()
            other["conditions"]["idle_seconds"] = 600
            files[2].write_text(json.dumps(other))
            broken = report()
            broken["samples"]["Lite"].pop()
            files[3].write_text(json.dumps(broken))
            self.assertIsNone(b.previous(files, cfg))
            files[4].write_text(json.dumps(report()))
            files[5].write_text(json.dumps(dict(report(), source=dict(report()["source"], lite="d" * 40))))
            self.assertEqual(b.previous(files, cfg), report())
            with patch.object(sys, "argv", ["bench", "--baseline", str(files[4]), "--output", str(files[4])]):
                with patch("sys.stderr"), self.assertRaises(SystemExit):
                    b.main()

    def test_timeout_cleans_nested_process_group(self):
        code = """
import os, time
if os.fork() == 0:
    os.setpgrp()
    with open('nested', 'w') as f:
        f.write(str(os.getpid()))
time.sleep(15)
"""
        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaises(subprocess.TimeoutExpired):
                b.isolated([sys.executable, "-c", code], folder, {}, 1)
            pid = int((Path(folder) / "nested").read_text())
            for _ in range(40):
                try:
                    os.kill(pid, 0)
                except ProcessLookupError:
                    return
                time.sleep(0.05)
            self.fail("nested child survived timeout")


class GitLogBenchmark(unittest.TestCase):
    def setUp(self):
        self.rows = [
            dict(round=i, powerSaveMode=enabled, stats=dict(ms=200, backend=100, git=400),
                 peak=2 if enabled else 113, rows=600, unique=600, ordered=True, matches=True)
            for i in range(7) for enabled in (False, True)
        ]
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)

    def report(self, run, *, cpu=500, load=200, arch="arm64"):
        samples, alerts = gl.collect(self.rows)
        self.assertFalse(alerts)
        for row in samples["on"]:
            row.update(cpu_ms=cpu, load_ms=load)
        return dict(run=run, conditions=dict(arch=arch), samples=samples)

    def save(self, report):
        directory = self.root / str(report["run"])
        directory.mkdir(exist_ok=True)
        path = directory / "lite-git-log.json"
        path.write_text(json.dumps(report))
        return path

    def warnings(self, **changes):
        return gl.compare(self.report(20, **changes), gl.history(self.root))[1]

    def test_exclude_warmup_and_use_median_backend_plus_git(self):
        for row in self.rows[:4]:
            row["stats"] = dict(ms=8000, backend=4000, git=5000)
        samples, alerts = gl.collect(self.rows)
        self.assertFalse(alerts)
        self.assertEqual(len(samples["on"]), 6)
        self.assertEqual(gl.medians(samples), dict(on_cpu_ms=500, off_cpu_ms=500, on_load_ms=200, off_load_ms=200))

    def test_both_thresholds_twice_in_same_metric_and_mode(self):
        self.save(self.report(10))
        self.assertFalse(self.warnings(cpu=900))  # Only one slow night.
        self.save(self.report(11, cpu=650, load=300))
        self.assertFalse(self.warnings(cpu=649, load=299))  # Less than 30% CPU, less than 100 ms load.
        alerts = self.warnings(cpu=650, load=300)
        self.assertEqual(len(alerts), 2)
        self.assertIn("on, CPU", alerts[0])
        self.assertIn("on, Load", alerts[1])
        self.save(self.report(12, cpu=710))
        self.assertFalse(self.warnings(load=500))
        self.save(self.report(13))
        self.assertFalse(self.warnings(cpu=950))  # Recovery breaks the streak.

    def test_rolling_history_ignores_other_hosts_bad_reports_and_reruns(self):
        for i in range(1, 10):
            self.save(self.report(i, cpu=2000 if i <= 6 else 500))
        self.save(self.report(10, cpu=650))
        self.save(self.report(11, arch="x86_64"))
        self.save(self.report(12)).write_text("{")
        self.save(self.report(13, cpu=float("nan")))
        self.save(self.report(14)).write_text(json.dumps(self.report(10)))
        self.save(self.report(20))
        self.save(self.report(21))
        self.assertEqual(len(self.warnings(cpu=650)), 1)
        self.assertFalse(self.warnings(cpu=800, arch="x86_64"))

    def test_immediate_invariants_even_in_warmup_and_partial_trials(self):
        for change in [dict(rows=599), dict(unique=599), dict(ordered=False), dict(matches=False), dict(peak=3)]:
            samples, alerts = gl.collect([dict(self.rows[1], **change)])
            self.assertIsNone(samples)
            self.assertEqual(len(alerts), 1)
        for rows in [self.rows[:-1], self.rows + self.rows[:1], [dict(self.rows[0], peak=True)],
                     [dict(self.rows[0], stats=dict(ms=-1, backend=1, git=3))]]:
            with self.assertRaises(ValueError):
                gl.collect(rows)

    def test_workflow_annotations_and_artifact_eligibility(self):
        source = self.root / "measurements"
        dest = self.root / "output"
        summary = self.root / "summary"
        env = dict(GITHUB_RUN_NUMBER="40", GITHUB_SHA="b" * 40, GITHUB_STEP_SUMMARY=str(summary))
        with patch.dict(os.environ, env), patch.object(gl, "conditions", return_value={"arch": "arm64"}):
            def run(rows, failed=False):
                dest.unlink(missing_ok=True)
                summary.unlink(missing_ok=True)
                source.write_text("".join(json.dumps(row) + "\n" for row in rows))
                argv = ["bench", "--samples", str(source), "--output", str(dest)]
                if failed:
                    argv.append("--failed")
                with patch.object(sys, "argv", argv), patch("sys.stdout", new_callable=io.StringIO) as stdout:
                    gl.main()
                    return stdout.getvalue().count("::warning"), dest.exists()

            self.save(self.report(30, cpu=300, load=100))
            self.save(self.report(31))
            os.environ["GIT_LOG_HISTORY"] = json.dumps(gl.history(self.root))
            self.assertEqual(run(self.rows), (2, True))
            self.assertIn("Investigate", summary.read_text())
            os.environ["GIT_LOG_HISTORY"] = ""
            self.assertEqual(run(self.rows), (0, True))
            self.assertEqual(run(self.rows, failed=True), (0, False))
            self.assertEqual(run(self.rows[:-1]), (0, False))
            self.assertIn("unavailable", summary.read_text())
            self.assertEqual(run([dict(self.rows[0], ordered=False)], failed=True), (1, False))
            self.assertEqual(run([dict(self.rows[1], peak=3)]), (1, False))
