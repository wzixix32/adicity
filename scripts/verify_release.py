#!/usr/bin/env python3
"""Verify release version fields, packaged extension archives, and an optional release tag."""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import zipfile
from pathlib import Path

SEMVER_RE = re.compile(r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$")
ZIP_TARGETS = (("adicity.zip", "manifest.json"), ("adicity-firefox.zip", "manifest.firefox.json"))
REQUIRED_ZIP_ENTRIES = (
    "manifest.json",
    "background.js",
    "approval.js",
    "content.js",
    "inpage.js",
    "popup.html",
    "popup.js",
    "approval.html",
)


def load_json(path: Path, errors: list[str]) -> dict | None:
    if not path.is_file():
        errors.append(f"Missing {path.name}")
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        errors.append(f"Unable to read {path.name}: {error}")
        return None
    if not isinstance(data, dict):
        errors.append(f"{path.name} must contain a JSON object")
        return None
    return data


def check_versions(root: Path) -> tuple[str | None, list[str]]:
    errors: list[str] = []
    package = load_json(root / "package.json", errors)
    if package is None:
        return None, errors
    version = package.get("version")
    if not isinstance(version, str) or not SEMVER_RE.match(version):
        errors.append("package.json version must be valid semantic version")
        return None, errors

    for filename in ("manifest.json", "manifest.firefox.json"):
        manifest = load_json(root / filename, errors)
        if manifest is not None and manifest.get("version") != version:
            errors.append(f"{filename} version {manifest.get('version')!r} does not match package.json {version!r}")

    lock = load_json(root / "package-lock.json", errors)
    if lock is not None:
        if lock.get("version") != version:
            errors.append(f"package-lock.json version {lock.get('version')!r} does not match package.json {version!r}")
        packages = lock.get("packages")
        if isinstance(packages, dict):
            root_package = packages.get("")
            if isinstance(root_package, dict) and root_package.get("version") != version:
                errors.append(
                    f"package-lock.json packages[''].version {root_package.get('version')!r} does not match package.json {version!r}"
                )

    return version, errors


def check_archives(root: Path, version: str) -> list[str]:
    errors: list[str] = []
    for filename, manifest_name in ZIP_TARGETS:
        archive_path = root / filename
        if not archive_path.is_file():
            errors.append(f"Missing {filename}; run npm run package first")
            continue
        expected_manifest = load_json(root / manifest_name, errors)
        try:
            with zipfile.ZipFile(archive_path) as archive:
                names = set(archive.namelist())
                for entry in REQUIRED_ZIP_ENTRIES:
                    if entry not in names:
                        errors.append(f"{filename} is missing {entry}")
                if "manifest.json" not in names:
                    errors.append(f"{filename} is missing manifest.json")
                    continue
                try:
                    packaged_manifest = json.loads(archive.read("manifest.json").decode("utf-8"))
                except (UnicodeDecodeError, json.JSONDecodeError) as error:
                    errors.append(f"{filename} has an invalid manifest.json: {error}")
                    continue
                if not isinstance(packaged_manifest, dict):
                    errors.append(f"{filename} manifest.json must contain a JSON object")
                    continue
                if packaged_manifest.get("version") != version:
                    errors.append(
                        f"{filename} manifest.json version {packaged_manifest.get('version')!r} does not match package.json {version!r}"
                    )
                if expected_manifest is not None and packaged_manifest != expected_manifest:
                    errors.append(f"{filename} manifest.json does not match {manifest_name}")
        except zipfile.BadZipFile:
            errors.append(f"{filename} is not a valid zip archive")
    return errors


def git_output(root: Path, args: list[str]) -> str | None:
    result = subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True, check=False)
    if result.returncode != 0:
        return None
    return result.stdout.strip()


def check_tag(root: Path, version: str) -> list[str]:
    errors: list[str] = []
    tag = f"v{version}"
    if git_output(root, ["rev-parse", "--is-inside-work-tree"]) != "true":
        return ["--tag requires a git working tree"]

    status = git_output(root, ["status", "--porcelain"])
    if status is None:
        errors.append("Unable to read git working tree status")
    elif status:
        errors.append("Working tree is not clean")

    tags = git_output(root, ["tag", "--list", tag])
    if tags is None:
        errors.append("Unable to list git tags")
        return errors
    if tag not in tags.splitlines():
        errors.append(f"Missing release tag {tag}")
        return errors

    tag_commit = git_output(root, ["rev-parse", "--verify", f"{tag}^{{commit}}"])
    head_commit = git_output(root, ["rev-parse", "HEAD"])
    if not tag_commit or not head_commit:
        errors.append(f"Unable to resolve {tag} or HEAD")
    elif tag_commit != head_commit:
        errors.append(f"Release tag {tag} does not point at HEAD")
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parent.parent, help="Repository root")
    parser.add_argument("--tag", action="store_true", help="Require a clean working tree and v<version> tag at HEAD")
    args = parser.parse_args()
    root = args.root.resolve()

    version, errors = check_versions(root)
    if version is not None:
        errors.extend(check_archives(root, version))
        if args.tag:
            errors.extend(check_tag(root, version))
    if errors:
        print("Release verification failed:", file=sys.stderr)
        for error in errors:
            print(f"- {error}", file=sys.stderr)
        return 1
    suffix = " and release tag" if args.tag else ""
    print(f"Release verification passed for {version}{suffix}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
