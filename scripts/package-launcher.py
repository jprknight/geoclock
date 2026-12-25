import argparse
from pathlib import Path
import shutil
import subprocess
import tempfile

parser = argparse.ArgumentParser(description="Build a native GeoClock packaging candidate.")
parser.add_argument("platform", choices=("darwin", "linux"))
parser.add_argument("arch", choices=("amd64", "arm64"))
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
build = root / "build"
out = build / "installers"
out.mkdir(parents=True, exist_ok=True)


def install(source, target, mode=0o644):
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)
    target.chmod(mode)


with tempfile.TemporaryDirectory(prefix="geoclock-package-") as scratch:
    staging = Path(scratch)
    if args.platform == "darwin":
        app = staging / "GeoClock.app" / "Contents"
        install(build / "geoclock", app / "MacOS" / "geoclock", 0o755)
        install(root / "packaging" / "Info.plist", app / "Info.plist")
        install(root / "README.md", app / "Resources" / "README.md")
        install(build / "THIRD-PARTY-NOTICES.txt", app / "Resources" / "THIRD-PARTY-NOTICES.txt")
        subprocess.run(["hdiutil", "create", "-fs", "HFS+", "-volname", "GeoClock", "-srcfolder", str(staging),
                        "-format", "UDZO", "-ov", str(out / f"GeoClock-macos-{args.arch}.dmg")], check=True)
    else:
        install(build / "geoclock", staging / "usr" / "bin" / "geoclock", 0o755)
        share = staging / "usr" / "share"
        install(root / "packaging" / "geoclock.desktop", share / "applications" / "geoclock.desktop")
        icon = share / "icons" / "hicolor" / "scalable" / "apps" / "geoclock.svg"
        install(root / "public" / "icon.svg", icon)
        install(root / "README.md", share / "doc" / "geoclock" / "README.md")
        install(build / "THIRD-PARTY-NOTICES.txt", share / "doc" / "geoclock" / "copyright")
        controls = staging / "DEBIAN"
        controls.mkdir()
        (controls / "control").write_text(
            f"Package: geoclock\nVersion: 0.1.0\nArchitecture: {args.arch}\n"
            "Maintainer: GeoClock contributors <https://github.com/jprknight/geoclock>\n"
            "Depends: xdg-utils\nSection: education\nPriority: optional\n"
            "Description: A fullscreen Earth visualization and world clock\n", encoding="utf-8")
        subprocess.run(["dpkg-deb", "--root-owner-group", "--build", str(staging),
                        str(out / f"geoclock_0.1.0_{args.arch}.deb")], check=True)
