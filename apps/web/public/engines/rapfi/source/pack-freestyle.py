"""Build the GameHall freestyle-only Rapfi asset pack from rapfi-wasm v0.1.0.

    python pack-freestyle.py OUTPUT_DIR [--release-dir ORIGINAL_RELEASE_DIR]

The optional directory can also be the dist/ produced by upstream's build.sh.
"""
import argparse
import hashlib
from pathlib import Path
import re
from urllib.request import urlopen

BASE = "https://github.com/brianhliou/rapfi-wasm/releases/download/v0.1.0/"
STEM = "rapfi-single-simd128"
INPUT_SHA256 = {
    "js": "d0987108ee8cb1133b9624a789130fddb5f9ff0747dca9ee8a2b027985986592",
    "wasm": "6d07362503d344c01734c98640f66a2d599dfe6cb6f7df76b70f1426d9cb3bcf",
    "data": "f61d31b4d98fc53fb43a31a4f0b4357a8b64053bb5762a0967250b873cc9a57e",
}
FILES = ("/config.toml", "/model210901.bin", "/mix9svqfreestyle_bsmix.bin.lz4")
MANIFEST = re.compile(rb"\{files:\[(.*?)\],remote_package_size:(\d+)\}", re.DOTALL)
ENTRY = re.compile(rb'\{filename:"(/[^"]+)",\s*start:(\d+),end:(\d+)\}')
NOTICE = b"// GameHall 2026-11-24: limited the preload manifest to freestyle files. Rapfi is GPL-3.0.\n"


def read_release(extension, release_dir):
    filename = f"{STEM}.{extension}"
    if release_dir is None:
        with urlopen(BASE + filename, timeout=90) as response:
            data = response.read()
    else:
        data = (release_dir / filename).read_bytes()
    if hashlib.sha256(data).hexdigest() != INPUT_SHA256[extension]:
        raise ValueError(f"Unexpected SHA-256 for {filename}")
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--release-dir", type=Path)
    args = parser.parse_args()
    if args.release_dir and args.release_dir.resolve() == args.output.resolve():
        parser.error("Use a separate output directory to preserve the release files.")

    js, wasm, data = (read_release(ext, args.release_dir) for ext in ("js", "wasm", "data"))
    manifest, = MANIFEST.finditer(js)
    if int(manifest[2]) != len(data):
        raise ValueError("Unexpected preload package size")
    original = {name.decode(): data[int(start):int(end)]
                for name, start, end in ENTRY.findall(manifest[1])}
    subset = bytearray()
    entries = []
    for name in FILES:
        start = len(subset)
        subset.extend(original[name])
        entries.append(f'{{filename:"{name}",start:{start},end:{len(subset)}}}')
    manifest_text = "{files:[" + ",".join(entries) + "],remote_package_size:" + str(len(subset)) + "}"
    output_js = NOTICE + js[:manifest.start()] + manifest_text.encode("ascii") + js[manifest.end():]

    args.output.mkdir(parents=True, exist_ok=True)
    for ext, content in (("js", output_js), ("wasm", wasm), ("data", subset)):
        output = args.output / f"{STEM}.{ext}"
        output.write_bytes(content)
        print(f"{hashlib.sha256(content).hexdigest()}  {output.name} ({len(content)} bytes)")


if __name__ == "__main__":
    main()
