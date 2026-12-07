#!/usr/bin/env bash
# 설치용 zip 생성: out/zzz_ijalki_sheet_decky.zip
set -euo pipefail
cd "$(dirname "$0")"

NAME=zzz_ijalki_sheet_decky

npm run build
rm -rf out
mkdir -p "out/$NAME"
cp -R dist py_modules main.py plugin.json package.json README.md "out/$NAME/"
(cd out && zip -qr "$NAME.zip" "$NAME" -x '*/__pycache__/*' '*.DS_Store' '*.map')
echo "out/$NAME.zip"
