#!/bin/zsh
set -eu
cd "$(dirname "$0")/.."
export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"
echo "仅供本机演练。三个模拟身份，关闭后清空，使用虚构数据。"
if [[ ! -f dist/server/index.js || ! -f dist/version.js ]]; then
  npm run build:worker
fi
node tests/preview.mjs "$@"
