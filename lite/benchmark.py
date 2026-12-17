"""Run paired, headless Lite trials from the repository root. See BENCHMARKS.md."""

import argparse
import json
import math
import os
from pathlib import Path
import platform
import re
import signal
from statistics import median
import subprocess
import tempfile

MODES = ("Off", "Automatic")
METRICS = {"edit_ms": "First edit", "file_ms": "Filename hit", "cpu_ms": "Startup CPU",
           "git_ms": "Git status", "definition_ms": "Definition", "memory_mib": "Memory"}


def output(*args):
    return subprocess.check_output(args, text=True).strip()


def build():
    lines = subprocess.check_output([
        "cargo", "test", "--locked", "-p", "openidea", "-p", "ide-host", "-p", "ide-workspace",
        "-p", "ide-index", "--lib", "--test", "lite_perf", "--no-run", "--message-format=json-render-diagnostics",
    ], env=dict(os.environ, OPENIDEA_UPDATE_ENDPOINT="https://invalid.example"))
    artifact, = (item for item in map(json.loads, lines.splitlines()) if item.get("executable")
                 and item["target"]["name"] == "lite_perf")
    return artifact["executable"], artifact["profile"]


def provision(prefix):
    pins = dict(line.split("=", 1) for line in Path(".github/tool-versions.env").read_text().splitlines()
                if line.startswith(("VTSLS=", "TYPESCRIPT=")))
    packages = {"@vtsls/language-server": pins["VTSLS"], "typescript": pins["TYPESCRIPT"]}
    subprocess.run(["npm", "install", "--prefix", prefix, "--ignore-scripts", "--no-audit", "--no-fund",
                    "--no-save", "--prefer-offline", *(f"{k}@{v}" for k, v in packages.items())],
                   check=True, stdout=subprocess.DEVNULL, timeout=90)
    modules = prefix / "node_modules"
    for package, version in packages.items():
        if json.loads((modules / package / "package.json").read_text())["version"] != version:
            raise ValueError("unexpected language tool version")
    if not os.access(modules / ".bin/vtsls", os.X_OK) or not (modules / "typescript/lib/tsserver.js").is_file():
        raise ValueError("incomplete language tool installation")
    return modules, packages


def fixture(repo, env):
    repo.mkdir()
    (repo / "tsconfig.json").write_text('{"compilerOptions":{"noEmit":true,"target":"ES2020"}}')
    (repo / "target.ts").write_text("export function answer() { return 42; }\n")
    (repo / "main.ts").write_text('import { answer } from "./target";\nanswer();\n')
    for i in range(1998):
        (repo / f"file{i}.ts").write_text(f"export const value{i} = {i};\n")
    for args in (["init", "-q", "--template="], ["add", "."], ["-c", "user.name=Fixture", "-c",
                 "user.email=test@example.invalid", "commit", "-qm", "fixture"]):
        subprocess.run(["git", *args], cwd=repo, env=env, check=True, timeout=30)
    (repo / "file0.ts").write_text("// changed\n")


def isolated(command, home, env, timeout):
    # Git and language servers can start new process groups within our session.
    with tempfile.TemporaryFile() as log:
        child = subprocess.Popen(command, cwd=home, env=env, start_new_session=True, stdout=log)
        try:
            if child.wait(timeout):
                raise RuntimeError("headless trial failed")
        finally:
            if child.poll() is None:
                child.kill()
            child.wait()
            for pid in map(int, output("/bin/ps", "-A", "-o", "pid=").split()):
                try:
                    if os.getsid(pid) == child.pid:
                        os.kill(pid, signal.SIGKILL)
                except (ProcessLookupError, PermissionError):
                    pass
        log.seek(0)
        return log.read().decode()


def trial(binary, modules, mode, idle):
    with tempfile.TemporaryDirectory() as temp:
        home = Path(temp).resolve()
        env = dict(PATH=f"{modules}/.bin:{os.environ['PATH']}", HOME=str(home), TMPDIR=str(home),
                   GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull, GIT_TERMINAL_PROMPT="0",
                   RAYON_NUM_THREADS="2", LITE_AUTOMATIC=str(mode == "Automatic").lower(),
                   LITE_IDLE=str(idle), LITE_TSDK=str(modules / "typescript/lib"))
        fixture(home / "repo", env)
        log = isolated([binary, "--ignored", "--exact", "lite_perf", "--nocapture"], home, env, 90 + idle)
        sample, = [json.loads(line.removeprefix("LITE_PERF ")) for line in log.splitlines() if line.startswith("LITE_PERF ")]
        return sample


def cpu_class():
    if platform.system() == "Darwin":
        return output("sysctl", "-n", "machdep.cpu.brand_string")
    for line in Path("/proc/cpuinfo").read_text().splitlines():
        if line.startswith("model name"):
            return line.split(":", 1)[1].strip()
    raise RuntimeError("unknown CPU class")


def source():
    hosted = os.environ.get("GITHUB_ACTIONS") == "true"
    return dict(lite=output("git", "rev-parse", "HEAD"),
                tree=os.environ["OPENIDEA_BUILD"] if hosted else output("git", "rev-parse", "HEAD^{tree}"),
                upstream=os.environ["UPSTREAM"] if hosted else None,
                dirty=not hosted and bool(output("git", "status", "--porcelain")))


def validate(data, conditions):
    samples = data["samples"]
    if data["conditions"] != conditions or not isinstance(samples, dict) or set(samples) != set(MODES):
        raise ValueError("incompatible benchmark")
    src = data["source"]
    for revision in [src["lite"], src["tree"]] + ([src["upstream"]] if src["upstream"] is not None else []):
        if not re.fullmatch("[0-9a-f]{40}", revision):
            raise ValueError("invalid source")
    if type(src["dirty"]) is not bool:
        raise ValueError("invalid build status")
    for mode, rows in samples.items():
        if not isinstance(rows, list) or len(rows) != conditions["pairs"]:
            raise ValueError("incomplete trials")
        for row in rows:
            if set(row) != set(METRICS) or (row["definition_ms"] is None) != (mode == "Off"):
                raise ValueError("incorrect metrics for mode")
            for key, value in row.items():
                if value is None and key in ("cpu_ms", "memory_mib", "definition_ms"):
                    continue
                if type(value) not in (int, float) or not math.isfinite(value) or value < 0:
                    raise ValueError("invalid reading")


def previous(files, conditions):
    for path in files:
        try:
            data = json.loads(path.read_bytes())
            validate(data, conditions)
            return data
        except (OSError, KeyError, TypeError, ValueError, OverflowError, RecursionError):
            continue


def reading(report, mode, key):
    if not report:
        return None
    values = [row[key] for row in report["samples"][mode]]
    return median(values) if None not in values else None


def summary(current, baseline):
    def label(report):
        src = report["source"]
        return f"`{src['lite'][:10]}` tree `{src['tree'][:10]}`" + (" (dirty)" if src["dirty"] else "")

    cfg = current["conditions"]
    yield "### Lite headless performance"
    yield f"{cfg['pairs']} pairs · {cfg['idle_seconds']} s idle · {label(current)}"
    yield f"\nPrevious · {label(baseline)}" if baseline else "\nNo compatible baseline available."
    yield "\nMode | Median | Current | Previous | Change"
    yield "---|---|---:|---:|---:"
    for mode in MODES:
        for key, name in METRICS.items():
            now, old = reading(current, mode, key), reading(baseline, mode, key)
            unit, floor = ("MiB", 32) if key == "memory_mib" else ("ms", 20)
            change = "—"
            if now is not None and old:
                change = f"{now - old:+.1f} ({(now / old - 1):+.1%})"
                if now - old >= floor and now >= old * 1.3:
                    change += " **Investigate**"
            cells = [f"{v:.1f}" if v is not None else "—" for v in (now, old)]
            yield f"{mode} | {name} ({unit}) | {cells[0]} | {cells[1]} | {change}"
    yield "\nBackend CPU only. Memory includes children. Definition requires Automatic. Changes are advisory."


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path("target/lite-perf.json"))
    parser.add_argument("--baseline", type=Path, nargs="*", default=[], help="Newest first")
    parser.add_argument("--pairs", type=int, default=3)
    parser.add_argument("--idle-seconds", type=int, default=2)
    args = parser.parse_args()
    if args.pairs < 1 or args.idle_seconds < 0:
        parser.error("need positive pairs and nonnegative idle time")
    if any(p.resolve() == args.output.resolve() or
           (p.exists() and args.output.exists() and args.output.samefile(p)) for p in args.baseline):
        parser.error("choose a different output file from the baseline")
    binary, profile = build()
    samples = {mode: [] for mode in MODES}
    with tempfile.TemporaryDirectory() as temp:
        modules, packages = provision(Path(temp).resolve())
        cfg = dict(protocol=1, fixture="typescript-2000-v1", pairs=args.pairs, idle_seconds=args.idle_seconds,
                   os=platform.system(), arch=platform.machine(), cpu=cpu_class(), cores=os.cpu_count(),
                   profile=profile, packages=packages, node=output("node", "-v"), rust=output("rustc", "-V"),
                   git=output("git", "--version"))
        data = dict(conditions=cfg, source=source(), samples=samples)
        for i in range(args.pairs):
            for mode in (MODES if i % 2 == 0 else reversed(MODES)):
                samples[mode].append(trial(binary, modules, mode, args.idle_seconds))
    validate(data, cfg)
    baseline = previous(args.baseline, cfg)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(data, indent=2, allow_nan=False) + "\n")
    print("\n".join(summary(data, baseline)))


if __name__ == "__main__":
    main()
