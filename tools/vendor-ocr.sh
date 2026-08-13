#!/usr/bin/env bash
#
# Downloads the Tesseract OCR engine into vendor/ so the app can scan a card
# with no network. Run from the repo root; the results are committed.
#
#   ./tools/vendor-ocr.sh
#
set -euo pipefail

TESSERACT_VERSION=5.1.1
CORE_VERSION=5.1.1
DATA_VERSION=1.0.0

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

echo "Fetching packages into $work"
cd "$work"
npm pack "tesseract.js@${TESSERACT_VERSION}" >/dev/null
npm pack "tesseract.js-core@${CORE_VERSION}" >/dev/null
npm pack "@tesseract.js-data/eng@${DATA_VERSION}" >/dev/null

for archive in *.tgz; do
  mkdir -p "${archive%.tgz}"
  tar xzf "$archive" -C "${archive%.tgz}" --strip-components=1
done

mkdir -p "$root/vendor/tesseract" "$root/vendor/tessdata"

cp "tesseract.js-${TESSERACT_VERSION}/dist/tesseract.min.js"  "$root/vendor/tesseract/"
cp "tesseract.js-${TESSERACT_VERSION}/dist/worker.min.js"     "$root/vendor/tesseract/"
cp "tesseract.js-${TESSERACT_VERSION}/LICENSE"                "$root/vendor/tesseract/LICENSE" 2>/dev/null || true

# The LSTM + SIMD core matches the engine mode the app asks for (oem 1). The
# .wasm.js file carries the WebAssembly inline, so there's no second request.
cp "tesseract.js-core-${CORE_VERSION}/tesseract-core-simd-lstm.wasm.js" "$root/vendor/tesseract/"
cp "tesseract.js-core-${CORE_VERSION}/LICENSE" "$root/vendor/tesseract/CORE-LICENSE" 2>/dev/null || true

# 4.0.0_best_int is what tesseract.js itself defaults to for LSTM-only mode:
# far smaller than the full model, with the same accuracy on printed digits.
cp "tesseract.js-data-eng-${DATA_VERSION}/4.0.0_best_int/eng.traineddata.gz" "$root/vendor/tessdata/"

echo "Vendored:"
du -h "$root/vendor/tesseract/"* "$root/vendor/tessdata/"*
