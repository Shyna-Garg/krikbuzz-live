#!/bin/sh
set -eu
mkdir -p models
curl -fL --retry 3 -o models/qwen.tmp https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/9217f5db79a29953eb74d5343926648285ec7e67/qwen2.5-0.5b-instruct-q4_k_m.gguf
echo '74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db  models/qwen.tmp' | if command -v sha256sum >/dev/null; then sha256sum -c -; else shasum -a 256 -c -; fi
mv models/qwen.tmp models/qwen.gguf
