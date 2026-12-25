import argparse
import hashlib
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

parser = argparse.ArgumentParser(description="Package a production local GeoClock web release.")
parser.add_argument("sequence", type=int)
args = parser.parse_args()
if not 0 < args.sequence < 2**53:
    parser.error("sequence must be a positive integer below 2^53")

root = Path(__file__).resolve().parents[1]
dist = root / "dist"
out = root / "build" / "web-release"
out.mkdir(parents=True, exist_ok=True)
entry = (dist / "index.html").read_text(encoding="utf-8")
if "<head>" not in entry:
    raise ValueError("Production entry point has no head element")
files = [p for p in sorted(dist.rglob("*")) if p.is_file() and p.name != "sw.js"]
max_bytes = 64 * 1024 * 1024
if sum(p.stat().st_size for p in files) >= max_bytes or len(files) > 1000:
    raise ValueError("Production app exceeds the launcher archive limits")
bundle = out / "geoclock-web.zip"
with ZipFile(bundle, "w", compression=ZIP_DEFLATED) as archive:
    for path in files:
        name = path.relative_to(dist).as_posix()
        if name == "index.html":
            archive.writestr(name, entry.replace("<head>", '<head>\n    <meta name="geoclock-edition" content="local">', 1))
        else:
            archive.write(path, name)
raw = bundle.read_bytes()
if len(raw) > max_bytes:
    raise ValueError("Compressed app exceeds the launcher archive limit")
(out / "geoclock-web.json").write_text(json.dumps({
    "sequence": args.sequence, "protocol": 1, "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest(),
}, separators=(",", ":")) + "\n", encoding="utf-8")
