"""Build with portable source names. Check artifacts with python3 -B -m lite.privacy FILE ..."""

import base64
import os
from pathlib import Path
import re
import shlex
import stat
import sys
import tarfile
import zipfile


def remap(env, root):
    # Last matching prefix wins. Keep paths with spaces as one compiler argument.
    roots = {Path.home(): "host", Path(env.get("CARGO_HOME", Path.home() / ".cargo")): "cargo", root: "source"}
    for key in ("RUNNER_TEMP", "TMPDIR", "RUSTUP_HOME", "CARGO_TARGET_DIR"):
        if env.get(key):
            roots[Path(env[key])] = key.lower()
    paths = {p: name for path, name in roots.items() for p in (path.absolute(), path.resolve())}
    maps = [f"{path}=/build/{paths[path]}" for path in sorted(paths, key=lambda p: len(p.parts))]
    rust = env.get("CARGO_ENCODED_RUSTFLAGS", "\x1f".join(env.get("RUSTFLAGS", "").split()))
    flags = ["--remap-path-prefix=" + m for m in maps]
    env["CARGO_ENCODED_RUSTFLAGS"] = "\x1f".join(([rust] if rust else []) + flags)
    env["CC_SHELL_ESCAPED_FLAGS"] = "1"
    native = shlex.join(["-ffile-prefix-map=" + m for m in maps])
    for key in ("CFLAGS", "CXXFLAGS"):
        env[key] = (env.get(key, "") + " " + native).strip()


PATH_MARKERS = (
    (b"/Users/", "macOS home"),
    (b"\\Users\\", "Windows home"),
    (b"/home/runner/", "Linux runner"),
    (b"/var/folders/", "macOS temporary directory"),
    (b"/private/tmp/", "macOS private temp"),
    (b"/opt/hostedtoolcache/", "hosted tool cache"),
    (b"/.cargo/registry/src/", "Cargo registry"),
    (b"/.cargo/git/checkouts/", "Cargo Git checkout"),
    (b"/Users/runner/work/", "runner workspace"),
    (b"/Users/runner/work/_temp/", "runner temp"),
    (b"/Users/runner/.rustup/", "Rust toolchain"),
)
FILE_URL = re.compile(r"file:///[^/\x00-\x20\x7f-\x9f\udc80-\udcff]+/", re.ASCII | re.I)
KEY_LABELS = [b"untrusted comment: " + tool + b" encrypted secret key" for tool in (b"minisign", b"rsign")]
SECRET = re.compile(rb"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----\s+[A-Za-z0-9+/=\r\n]{64}|"
                    rb"gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{82}|" +
                    b"|".join(KEY_LABELS + [base64.b64encode(k[:len(k) // 3 * 3]) for k in KEY_LABELS]))
PRIVATE = re.compile(r"(^|/)(?:\.git|\.ssh|\.npmrc|\.env(?:\.[^/]*)?|\.DS_Store|__MACOSX|"
                     r"[^/]+\.(?:dSYM|p8|p12|key|map))(/|$)|(^|/)\._", re.I)


def file_url_label(data, text, metadata):
    # Removing NULs can join a URI prefix to an unrelated constant. Decode actual
    # strings instead. Wide strings can start at any byte alignment in a binary.
    if b"file:/" not in text.lower():
        return None
    lower = data.lower()
    if metadata:
        return "file URL" if b"file:/" in lower and b"\0" not in data else "file URL (normalized)"
    raw = data.decode("utf-8", errors="surrogateescape")
    if FILE_URL.search(raw):
        return "file URL"
    if FILE_URL.search(raw.replace("\\/", "/")):
        return "file URL (normalized)"
    for encoding in ("utf-16le", "utf-16be", "utf-32le", "utf-32be"):
        if "file:".encode(encoding) in lower:
            for offset in range(len("f".encode(encoding))):
                decoded = data[offset:].decode(encoding, errors="replace")
                if FILE_URL.search(decoded.replace("\\/", "/")):
                    return "file URL (normalized)"


def path_labels(data, text, metadata):
    # Only fixed labels may reach the public log. A block can contain several distinct causes.
    for marker, label in PATH_MARKERS:
        if marker in text:
            yield label if marker in data else label + " (normalized)"
    if b"/tmp/" in data and re.search(rb"/tmp/[\w.-]+/", data):
        yield "temporary directory"
    if b"/home/" in data and re.search(rb"(?<![\w/])/home/[\w.-]+/", data):
        yield "Linux home"
    if label := file_url_label(data, text, metadata):
        yield label


def check(data, metadata=False):
    # Also catch UTF-16 paths and escaped JSON separators. The IDE embeds URI and PEM parsers.
    text = data.replace(b"\0", b"").replace(b"\\/", b"/")
    labels = ", ".join(path_labels(data, text, metadata))
    if labels:
        raise SystemExit(f"Release privacy check failed (local path or URL) [{labels}]")
    if SECRET.search(text):
        raise SystemExit("Release privacy check failed (possible credential)")


def member(name, stream=None):
    if PRIVATE.search(name) or name.startswith("/") or ".." in name.split("/"):
        raise SystemExit("Release privacy check failed (private or unexpected package entry)")
    check(os.fsencode(name), True)
    if stream is None:
        return
    tail = b""
    while chunk := stream.read(4 * 1024 * 1024):
        data = tail + chunk
        check(data, name.lower().endswith((".rb", ".json", ".plist", ".txt")))
        tail = data[-1024:]


def scan(path):
    """Read the actual compressed members without extracting anything to the filesystem."""
    if path.is_symlink() or not path.is_file():
        raise SystemExit("Release privacy check requires a regular file")
    if path.suffix == ".dmg":
        # Check the mounted payload, never treat a compressed disk image as plain bytes.
        from lite.package_macos import mounted, verify_layout

        with mounted(path) as root:
            verify_layout(root, disk=True)
    elif path.suffix == ".zip":
        with zipfile.ZipFile(path) as archive:
            check(archive.comment, True)
            for entry in archive.infolist():
                if stat.S_ISLNK(entry.external_attr >> 16):
                    raise SystemExit("Release privacy check failed (unexpected ZIP link)")
                check(entry.comment + entry.extra, True)
                with archive.open(entry) as stream:
                    member(entry.filename, stream)
    elif path.name.endswith(".tar.gz"):
        with tarfile.open(path, "r:gz") as archive:
            for entry in archive:
                if not (entry.isdir() or entry.isfile()):
                    raise SystemExit("Release privacy check failed (unexpected tar entry)")
                check(str(entry.pax_headers).encode(), True)
                member(entry.name, archive.extractfile(entry))
    else:
        with path.open("rb") as stream:
            member(path.name, stream)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit("Expected a release file")
    for arg in sys.argv[1:]:
        scan(Path(arg))
