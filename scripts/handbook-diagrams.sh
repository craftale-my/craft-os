#!/bin/sh
# Redraws the Handbook diagrams and renders each SVG to PNG with headless Chrome.
set -e
cd "$(dirname "$0")/.."
python3 scripts/handbook-diagrams.py
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
for f in docs/handbook/images/*.svg; do
  w=$(sed -E 's/.* width="([0-9]+)".*/\1/' "$f" | head -1)
  h=$(sed -E 's/.* height="([0-9]+)" font-family.*/\1/' "$f" | head -1)
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
    --window-size="$w,$h" --screenshot="$PWD/${f%.svg}.png" "file://$PWD/$f" >/dev/null 2>&1
done
ls -la docs/handbook/images/*.png
