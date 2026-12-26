#!/bin/sh
set -eu
mkdir -p models
curl -fL --retry 3 -o models/smol.tmp https://huggingface.co/bartowski/SmolLM2-135M-Instruct-GGUF/resolve/09816acd5d99df7be770d85ea30822623dab342c/SmolLM2-135M-Instruct-Q5_K_M.gguf
echo '731d0c9cf598dada9712242ceddcca88aa0502fc8f9b8f773917df9f9113463a  models/smol.tmp' | if command -v sha256sum >/dev/null; then sha256sum -c -; else shasum -a 256 -c -; fi
mv models/smol.tmp models/smol.gguf
