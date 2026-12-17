"""Offline reporting and trial isolation checks."""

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


def report():
    samples = {mode: [dict.fromkeys(b.METRICS, 100) for _ in range(3)] for mode in b.MODES}
    for row in samples["Off"]:
        row["definition_ms"] = None
    return dict(conditions=dict(pairs=3, idle_seconds=2), samples=samples,
                source=dict(lite="a" * 40, tree="b" * 40, upstream=None, dirty=False))


class Benchmark(unittest.TestCase):
    def test_median_and_both_thresholds(self):
        current, old = report(), report()
        for a, z in zip(current["samples"]["Off"], old["samples"]["Off"]):
            a.update(edit_ms=130, file_ms=29, git_ms=135, memory_mib=131, cpu_ms=10)
            z.update(file_ms=10, git_ms=110, cpu_ms=0)
        current["samples"]["Off"][0].update(edit_ms=1, file_ms=5000, memory_mib=400)
        table = "\n".join(b.summary(current, old))
        self.assertEqual(table.count("Investigate"), 1)
        self.assertIn("+30.0 (+30.0%) **Investigate**", table)
        self.assertIn("131.0 | 100.0 | +31.0", table)
        self.assertIn("10.0 | 0.0 | —", table)

    def test_unavailable(self):
        data = report()
        data["samples"]["Off"][1]["cpu_ms"] = None
        b.validate(data, data["conditions"])
        self.assertIn("Off | Startup CPU (ms) | — | 100.0 | —", b.summary(data, report()))
        self.assertIn("No compatible baseline", "\n".join(b.summary(data, None)))

    def test_invalid_samples(self):
        for change in ({"git_ms": -1}, {"edit_ms": None}, {"file_ms": float("nan")},
                       {"memory_mib": False}, {"definition_ms": None}, {"path": "/private"}):
            data = report()
            data["samples"]["Automatic"][0].update(change)
            with self.assertRaises(ValueError):
                b.validate(data, data["conditions"])

    def test_newest_compatible(self):
        with tempfile.TemporaryDirectory() as folder:
            files = [Path(folder) / str(i) for i in range(6)]
            cfg = report()["conditions"]
            files[1].write_text("{")
            other = report()
            other["conditions"]["idle_seconds"] = 600
            files[2].write_text(json.dumps(other))
            broken = report()
            broken["samples"]["Off"].pop()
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
