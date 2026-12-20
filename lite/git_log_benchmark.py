"""Advisory macOS Git Log measurements. See BENCHMARKS.md."""

import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import platform
from statistics import median

from benchmark import cpu_class, output


MODES = ("off", "on")
METRICS = ("cpu_ms", "load_ms")
PAIRS = 6


def conditions():
    # Bump the protocol when the fixture, sampling or compilation profile changes.
    return dict(protocol=1, arch=platform.machine(), macos=platform.mac_ver()[0].split(".")[0],
                cpu=cpu_class(), cores=os.cpu_count(), rust=output("rustc", "--version"),
                git=output("git", "--version"), node=output("node", "--version"))


def compatible_key(cfg):
    return hashlib.sha256(json.dumps(cfg, sort_keys=True).encode()).hexdigest()


def positive(value):
    return type(value) in (int, float) and math.isfinite(value) and value > 0


def collect(rows):
    """Check every trial, including warmup, before admitting a complete timing sample."""
    samples = {mode: [] for mode in MODES}
    alerts = []
    seen = set()
    for row in rows:
        i, enabled = row["round"], row["powerSaveMode"]
        if type(i) is not int or not 0 <= i <= PAIRS or type(enabled) is not bool or (i, enabled) in seen:
            raise ValueError("invalid trial")
        seen.add((i, enabled))
        if row["rows"] != 600 or row["unique"] != 600 or row["ordered"] is not True or row["matches"] is not True:
            alerts.append("Git Log did not return the same 600 unique commits in fixture order.")
            break
        peak = row["peak"]
        if type(peak) is not int or peak <= 0:
            raise ValueError("invalid concurrency")
        if enabled and peak > 2:
            alerts.append(f"Power Save reached {peak} concurrent Git reads (limit 2).")
            break
        stats = row["stats"]
        if not all(positive(stats[k]) for k in ("ms", "backend", "git")):
            raise ValueError("invalid timing")
        if i:
            samples["on" if enabled else "off"].append(
                dict(cpu_ms=stats["backend"] + stats["git"], load_ms=stats["ms"], peak=peak))
    if alerts:
        return None, alerts
    if len(seen) != 2 * (PAIRS + 1):
        raise ValueError("incomplete trials")
    return samples, []


def medians(samples):
    result = {}
    for mode in MODES:
        rows = samples[mode]
        if len(rows) != PAIRS or any(type(r["peak"]) is not int or r["peak"] < 1 or
                                     (mode == "on" and r["peak"] > 2) for r in rows):
            raise ValueError("invalid samples")
        for key in METRICS:
            values = [row[key] for row in rows]
            if not all(map(positive, values)):
                raise ValueError("invalid times")
            result[f"{mode}_{key}"] = median(values)
    return result


def history(directory):
    """Pass only numeric medians, run numbers and condition digests to the build job."""
    reports = []
    for path in directory.glob("*/lite-git-log.json"):
        try:
            run = int(path.parent.name)
            if run <= 0 or path.is_symlink() or path.stat().st_size > 32_768:
                continue
            report = json.loads(path.read_bytes())
            if report["run"] == run:
                reports.append(dict(run=run, key=compatible_key(report["conditions"]),
                                    metrics=medians(report["samples"])))
        except (OSError, KeyError, TypeError, ValueError, OverflowError, RecursionError):
            continue
    return sorted(reports, key=lambda r: r["run"], reverse=True)


def compare(report, earlier):
    """Keep both candidate nights out of their shared rolling baseline."""
    key = compatible_key(report["conditions"])
    previous = [r for r in earlier if r["key"] == key and r["run"] < report["run"]][:6]
    table = ["Power Save | Metric | Current (ms) | Previous | Baseline", "---|---|---:|---:|---:"]
    alerts = []
    for metric, current in medians(report["samples"]).items():
        mode, name, _ = metric.split("_")
        values = [r["metrics"][metric] for r in previous]
        prior = values[0] if values else None
        baseline = median(values[1:]) if len(values) > 1 else None
        label = "CPU" if name == "cpu" else "Load"
        if baseline and min(current, prior) >= max(baseline * 1.30, baseline + 100):
            alerts.append(f"Power Save {mode}, {label} exceeded both thresholds on two runs "
                          f"({prior:.1f} and {current:.1f} ms vs {baseline:.1f} ms).")
        cells = [f"{n:.1f}" if n is not None else "—" for n in (current, prior, baseline)]
        table.append(f"{mode} | {label} | " + " | ".join(cells))
    peak = max(row["peak"] for row in report["samples"]["on"])
    table.append(f"\nSix measured pairs · 600 unique commits in fixture order · Power Save peak {peak} reads.")
    if previous:
        table.append("\nEarlier compatible runs, newest first · " + ", ".join(f"#{r['run']}" for r in previous))
    if len(previous) < 2:
        table.append("\nCollecting a baseline and a second observation.")
    return table, alerts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--history", type=Path)
    parser.add_argument("--samples", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--failed", action="store_true")
    args = parser.parse_args()
    if args.history:
        print("reports=" + json.dumps(history(args.history), separators=(",", ":")))
        return

    table = []
    alerts = []
    try:
        samples, alerts = collect(json.loads(line) for line in args.samples.read_bytes().splitlines())
        if samples and not args.failed:
            report = dict(conditions=conditions(), run=int(os.environ["GITHUB_RUN_NUMBER"]),
                          lite=os.environ["GITHUB_SHA"], samples=samples)
            table, alerts = compare(report, json.loads(os.getenv("GIT_LOG_HISTORY") or "[]"))
            args.output.write_text(json.dumps(report, indent=2) + "\n")
    except (OSError, KeyError, TypeError, ValueError, OverflowError) as exc:
        print(f"Git Log measurement unavailable ({type(exc).__name__}).")
    if not table and not alerts:
        table = ["Measurement unavailable. Check the helper build and Vitest output. No timings recorded."]
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as summary:
        print("### Git Log on macOS\n", *table, sep="\n", file=summary)
        for message in alerts:
            print(f"\n**Investigate** {message}", file=summary)
            print(f"::warning title=Git Log::{message}")


if __name__ == "__main__":
    main()
