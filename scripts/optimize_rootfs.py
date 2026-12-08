#!/usr/bin/env python3
"""
StrataOS Zero-Bloat 64-Bit Rootfs Optimizer (`scripts/optimize_rootfs.py`)

Enforces the StrataOS Zero-Bloat Policy on extracted Ubuntu 26.04 rootfs trees:
1. Parses `<rootfs>/var/lib/dpkg/status` (if present) and aborts if any forbidden
   bloat package is installed (`snapd`, `libreoffice*`, `firefox*`, `thunderbird*`,
   `cups*`, `cloud-init`, `plymouth*`, `ubuntu-advantage-tools`).
2. Purges documentation, man-pages, groff, info, lintian, unused non-English locales,
   apt lists/archives, logs, tmp dirs, and Python `__pycache__` bytecode.
3. Prints reclaimed bytes and total remaining rootfs size (and optional JSON report).
"""

import argparse
import json
import os
import shutil
import sys
from pathlib import Path

FORBIDDEN_EXACT = {
    "snapd",
    "cloud-init",
    "ubuntu-advantage-tools",
    "ubuntu-pro-client",
}

FORBIDDEN_PREFIXES = (
    "libreoffice",
    "firefox",
    "thunderbird",
    "cups",
    "plymouth",
)

KEEP_LOCALES = {"en", "en_us", "en_gb", "c", "c.utf-8", "locale.alias"}
VIRTUAL_ROOT_DIRS = {"proc", "sys", "dev", "run"}


def get_dir_size(root: Path) -> int:
    total = 0
    for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
        dp = Path(dirpath)
        if dp == root:
            dirnames[:] = [d for d in dirnames if d not in VIRTUAL_ROOT_DIRS]
        for fname in filenames:
            fp = dp / fname
            try:
                if not fp.is_symlink():
                    total += fp.stat().st_size
            except OSError:
                pass
    return total


def check_forbidden_dpkg_packages(rootfs: Path) -> list[str]:
    status_path = rootfs / "var" / "lib" / "dpkg" / "status"
    if not status_path.is_file():
        return []

    violations: list[str] = []
    cur_pkg: str | None = None
    cur_installed = False

    def evaluate_stanza() -> None:
        if not cur_pkg or not cur_installed:
            return
        low = cur_pkg.lower()
        if low in FORBIDDEN_EXACT or low.startswith(FORBIDDEN_PREFIXES):
            violations.append(cur_pkg)

    with status_path.open("r", encoding="utf-8", errors="replace") as fh:
        for raw_line in fh:
            line = raw_line.rstrip("\r\n")
            if not line:
                evaluate_stanza()
                cur_pkg = None
                cur_installed = False
                continue
            if line.startswith("Package: "):
                cur_pkg = line[len("Package: ") :].strip()
            elif line.startswith("Status: "):
                status_val = line[len("Status: ") :].lower()
                cur_installed = "installed" in status_val and "not-installed" not in status_val

    evaluate_stanza()
    return sorted(set(violations))


def remove_path(target: Path, dry_run: bool) -> int:
    if not target.exists() and not target.is_symlink():
        return 0
    size = 0
    if target.is_symlink():
        if not dry_run:
            target.unlink(missing_ok=True)
        return 0
    if target.is_file():
        try:
            size = target.stat().st_size
        except OSError:
            size = 0
        if not dry_run:
            target.unlink(missing_ok=True)
        return size
    if target.is_dir():
        size = get_dir_size(target)
        if not dry_run:
            shutil.rmtree(target, ignore_errors=True)
        return size
    return 0


def purge_doc_tree_keep_copyright(doc_dir: Path, dry_run: bool) -> int:
    if not doc_dir.is_dir():
        return 0
    reclaimed = 0
    for dirpath, dirnames, filenames in os.walk(doc_dir, topdown=False, followlinks=False):
        dp = Path(dirpath)
        for fname in filenames:
            if fname == "copyright":
                continue
            fp = dp / fname
            reclaimed += remove_path(fp, dry_run)
        for dname in dirnames:
            sub = dp / dname
            try:
                if sub.is_dir() and not any(sub.iterdir()) and not dry_run:
                    sub.rmdir()
            except OSError:
                pass
    return reclaimed


def optimize_rootfs(rootfs: Path, dry_run: bool = False) -> dict[str, int | list[str]]:
    if not rootfs.is_dir():
        raise FileNotFoundError(f"Rootfs path does not exist or is not a directory: {rootfs}")

    violations = check_forbidden_dpkg_packages(rootfs)
    if violations:
        raise RuntimeError(
            "Zero-Bloat Policy Violation! Forbidden packages installed: " + ", ".join(violations)
        )

    before_bytes = get_dir_size(rootfs)
    reclaimed_bytes = 0

    reclaimed_bytes += purge_doc_tree_keep_copyright(rootfs / "usr" / "share" / "doc", dry_run)

    for rel in (
        "usr/share/man",
        "usr/share/groff",
        "usr/share/info",
        "usr/share/lintian",
        "usr/share/linda",
        "var/lib/apt/lists",
        "var/cache/apt/archives",
    ):
        target = rootfs / rel
        if target.is_dir():
            for child in list(target.iterdir()):
                if rel == "var/cache/apt/archives" and child.name == "partial":
                    continue
                reclaimed_bytes += remove_path(child, dry_run)

    # Trim non-English locales while retaining en*, C*, and locale.alias
    locale_dir = rootfs / "usr" / "share" / "locale"
    if locale_dir.is_dir():
        for entry in list(locale_dir.iterdir()):
            name_low = entry.name.lower()
            keep = (
                name_low in KEEP_LOCALES
                or name_low.startswith("en_")
                or name_low.startswith("en@")
                or name_low == "en"
            )
            if not keep:
                reclaimed_bytes += remove_path(entry, dry_run)

    # Clear volatile logs (preserving directory structure) and tmp/pycache
    var_log = rootfs / "var" / "log"
    if var_log.is_dir():
        for dirpath, _, filenames in os.walk(var_log, followlinks=False):
            dp = Path(dirpath)
            for fname in filenames:
                fp = dp / fname
                reclaimed_bytes += remove_path(fp, dry_run)

    for tmp_rel in ("tmp", "var/tmp"):
        tmp_dir = rootfs / tmp_rel
        if tmp_dir.is_dir():
            for child in list(tmp_dir.iterdir()):
                if child.name in {".X11-unix", "optimize_rootfs.py"}:
                    continue
                reclaimed_bytes += remove_path(child, dry_run)

    for dirpath, dirnames, _ in os.walk(rootfs, followlinks=False):
        dp = Path(dirpath)
        if dp == rootfs:
            dirnames[:] = [d for d in dirnames if d not in VIRTUAL_ROOT_DIRS]
        if "__pycache__" in dirnames:
            cache_dir = dp / "__pycache__"
            reclaimed_bytes += remove_path(cache_dir, dry_run)
            dirnames.remove("__pycache__")

    after_bytes = before_bytes - reclaimed_bytes if dry_run else get_dir_size(rootfs)

    return {
        "rootfs": str(rootfs),
        "beforeBytes": before_bytes,
        "afterBytes": after_bytes,
        "reclaimedBytes": reclaimed_bytes,
        "violations": [],
    }


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Enforce StrataOS Zero-Bloat 64-bit Ubuntu 26.04 rootfs policy and strip docs/caches."
    )
    parser.add_argument(
        "--rootfs",
        default="/",
        help="Path to extracted rootfs directory (default: /)",
    )
    parser.add_argument(
        "--report",
        default=None,
        help="Optional output path for JSON optimization metrics report",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Scan and compute reclaimable bytes without deleting files",
    )
    args = parser.parse_args()

    try:
        stats = optimize_rootfs(Path(args.rootfs), dry_run=args.dry_run)
    except Exception as exc:
        print(f"[optimize_rootfs] ERROR: {exc}", file=sys.stderr)
        return 1

    reclaimed_mib = int(stats["reclaimedBytes"]) / (1024 * 1024)
    remaining_mib = int(stats["afterBytes"]) / (1024 * 1024)
    print(
        f"[optimize_rootfs] Zero-Bloat verified. Reclaimed {reclaimed_mib:.2f} MiB; "
        f"remaining rootfs size: {remaining_mib:.2f} MiB"
    )

    if args.report:
        report_path = Path(args.report)
        report_path.parent.mkdir(parents=True, exist_ok=True)
        report_path.write_text(json.dumps(stats, indent=2) + "\n", encoding="utf-8")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
