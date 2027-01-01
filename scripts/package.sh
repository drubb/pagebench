#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

command -v node >/dev/null 2>&1 || { echo "Error: node is required" >&2; exit 1; }
command -v zip >/dev/null 2>&1 || { echo "Error: zip is required" >&2; exit 1; }
command -v unzip >/dev/null 2>&1 || { echo "Error: unzip is required" >&2; exit 1; }

# Validate manifest, CSP, docs sync, and JS syntax before packaging
node scripts/check.mjs "$@"

VERSION="$(node -p "require('./manifest.json').version")"
OUT_DIR="dist"
OUTPUT="${OUT_DIR}/pagebench-v${VERSION}.zip"
MAX_BYTES=$((10 * 1024 * 1024)) # 10 MB sanity limit (CWS cap is 2 GB)

mkdir -p "$OUT_DIR"
rm -f "$OUTPUT"

# Package only runtime extension files in deterministic sorted order with normalized mtimes
STAGE_DIR="$(mktemp -d)"
trap 'rm -rf "$STAGE_DIR"' EXIT

while IFS= read -r rel; do
  mkdir -p "${STAGE_DIR}/$(dirname "$rel")"
  cp -p "$rel" "${STAGE_DIR}/${rel}"
done < <(
  find manifest.json service-worker.js _locales icons popup preview content \
    -type f \
    ! -name ".DS_Store" \
    ! -name "Thumbs.db" \
    ! -name "*.map" \
    | LC_ALL=C sort
)

# Normalize permissions and UTC timestamps so identical file contents always produce the same ZIP & SHA-256 across timezones
find "$STAGE_DIR" -type d -exec chmod 0755 {} +
find "$STAGE_DIR" -type f -exec chmod 0644 {} +
TZ=UTC find "$STAGE_DIR" -exec touch -t 202601010000.00 {} +

(
  cd "$STAGE_DIR"
  find . -type f | sed 's|^\./||' | LC_ALL=C sort | TZ=UTC zip -X -q -@ "${ROOT_DIR}/${OUTPUT}"
)

# Verify archive integrity and size
unzip -t -q "$OUTPUT"
BYTES="$(wc -c < "$OUTPUT" | tr -d ' ')"
if [ "$BYTES" -gt "$MAX_BYTES" ]; then
  echo "Error: package exceeds 10 MB sanity limit (${BYTES} bytes)" >&2
  exit 1
fi

SIZE="$(du -h "$OUTPUT" | cut -f1)"
COUNT="$(zipinfo -1 "$OUTPUT" | wc -l | tr -d ' ')"
echo "Packaged: ${OUTPUT} (${SIZE}, ${COUNT} files)"
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$OUTPUT"
elif command -v shasum >/dev/null 2>&1; then
  shasum -a 256 "$OUTPUT"
fi
