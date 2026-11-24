# Rapfi in GameHall

The solo Gomoku worker runs the standalone GPLv3 Rapfi engine and sends it Gomocup commands. This build supports freestyle on a 15 × 15 board. It uses a single WASM SIMD thread, the mix9svq freestyle network, a 64 MiB search memory setting and a 1,200 ms turn budget.

The complete engine source for the distributed WASM is included in [rapfi-source.tar.gz](rapfi-source.tar.gz). The loader's preload manifest was changed on 2026-11-24 to package only the freestyle network, base model and configuration. The WASM itself is unmodified.

| Component | Revision | License |
| --- | --- | --- |
| [Rapfi](https://github.com/dotb1ue/rapfi/tree/1387d11312190ec66665d361ff07a7c70221b78a) | `1387d113` | [GPLv3](GPL-3.0.txt), [authors](AUTHORS.txt) |
| [Weights and configuration](https://github.com/dotb1ue/rapfi-networks/tree/7eeb19b55219a48138756293f92211a1539bab4d) | `7eeb19b5` | [CC0](CC0-1.0.txt) |
| [WebAssembly build](https://github.com/brianhliou/rapfi-wasm/releases/tag/v0.1.0) | v0.1.0, Emscripten 6.0.13 | [GPLv3](GPL-3.0.txt), [Emscripten notices](EMSCRIPTEN-LICENSE.txt) |

Copy [build-upstream.sh](build-upstream.sh) and [pack-freestyle.py](pack-freestyle.py) to a working directory outside the web root. Run the following commands there with Bash, Git, CMake and Python 3 installed.

```sh
bash build-upstream.sh
python3 pack-freestyle.py freestyle --release-dir dist
```

To reproduce the subset directly from the published release, run `python3 pack-freestyle.py freestyle`. The script checks the upstream file hashes before repacking.
