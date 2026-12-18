#!/usr/bin/env bash
# Render the link-preview card (web/og/og.html) to web/public/icons/og.png
# with headless Chrome or Edge, so it uses the site's real fonts and Hindi shaping.
set -euo pipefail
cd "$(dirname "$0")/../web"
BROWSER="${BROWSER:-}"
for b in "/c/Program Files/Google/Chrome/Application/chrome.exe" "/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" "$(command -v google-chrome || true)" "$(command -v chromium || true)"; do
  [ -z "$BROWSER" ] && [ -n "$b" ] && [ -x "$b" ] && BROWSER="$b"
done
SRC="$(cd og && pwd -W 2>/dev/null || pwd)/og.html"
OUT="$(cd public/icons && pwd -W 2>/dev/null || pwd)/og-v2.png"
"$BROWSER" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
  --window-size=1200,630 --virtual-time-budget=3000 --screenshot="$OUT" "file:///$SRC" 2>/dev/null
echo "wrote $OUT"
