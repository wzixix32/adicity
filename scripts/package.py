#!/usr/bin/env python3
"""Create the Chromium and Firefox extension packages from the staged dist directories."""

from pathlib import Path
import os
import zipfile


def main() -> None:
    root = Path(__file__).resolve().parent.parent
    for source_name, zip_name in (("dist-chromium", "adicity.zip"), ("dist-firefox", "adicity-firefox.zip")):
        source = root / source_name
        if not source.is_dir():
            raise SystemExit(f"Missing {source_name}; run `npm run build` first")
        target = root / zip_name
        if target.exists():
            target.unlink()
        with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
            for directory, dirnames, filenames in os.walk(source):
                dirnames.sort()
                for filename in sorted(filenames):
                    path = Path(directory) / filename
                    archive.write(path, path.relative_to(source))
        print(target)


if __name__ == "__main__":
    main()
