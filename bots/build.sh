#!/usr/bin/env bash
# Rebuilds the bots. Only needed after changing the files in bots/src.
#   bash bots/build.sh wasm            compiles brain.wasm   (pip install ziglang)
#   bash bots/build.sh train 120       trains for 120 minutes and writes blueprint.bin.br
set -euo pipefail
cd "$(dirname "$0")"
case "${1:-}" in
  wasm)
    python3 -m ziglang cc -target wasm32-wasi -mcpu=generic+simd128 -O3 -ffast-math -mexec-model=reactor \
      -Wl,--stack,8388608 -Wl,--strip-all -o brain.wasm src/wasm.c -lm
    ls -la brain.wasm ;;
  train)
    mkdir -p /tmp/train
    gcc -O3 -march=native -ffast-math -fopenmp -D_GNU_SOURCE -o /tmp/train/train src/train.c -lm -lpthread
    gcc -O3 -march=native -ffast-math -o /tmp/train/match src/match.c -lm
    T=/tmp/train/train
    for s in 0 1; do $T street $s -1; $T street $s 0 & $T street $s 1; wait; done
    $T run "${2:-60}"
    $T pack /tmp/train/blueprint.bin
    node -e 'const z=require("zlib"),f=require("fs");const b=f.readFileSync("/tmp/train/blueprint.bin");f.writeFileSync("blueprint.bin.br",z.brotliCompressSync(b,{params:{[z.constants.BROTLI_PARAM_QUALITY]:11,[z.constants.BROTLI_PARAM_LGWIN]:24}}))'
    ls -la blueprint.bin.br ;;
  *) sed -n '2,4p' "$0"; exit 1 ;;
esac
