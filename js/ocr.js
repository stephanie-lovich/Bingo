/**
 * Reads the 25 numbers off a flattened photo of a bingo card.
 *
 * The Tesseract engine is vendored under vendor/ so scanning works with no
 * signal, which matters in a hall with bad wifi. It's several megabytes, so
 * it's only loaded when a card is actually scanned — typing a card in by hand
 * never pays for it. If the local copy is missing, the CDN is tried instead.
 */

import { isFreeSpace, orientationScore, COLUMNS, COLUMN_RANGES } from './card.js';
import { rotate90 } from './geometry.js';

const VERSION = '5.1.1';

const LOCAL = {
  script: 'vendor/tesseract/tesseract.min.js',
  workerPath: 'vendor/tesseract/worker.min.js',
  corePath: 'vendor/tesseract/tesseract-core-simd-lstm.wasm.js',
  langPath: 'vendor/tessdata',
};

const REMOTE = {
  script: `https://cdn.jsdelivr.net/npm/tesseract.js@${VERSION}/dist/tesseract.min.js`,
  workerPath: `https://cdn.jsdelivr.net/npm/tesseract.js@${VERSION}/dist/worker.min.js`,
  corePath: `https://cdn.jsdelivr.net/npm/tesseract.js-core@${VERSION}/tesseract-core-simd-lstm.wasm.js`,
  langPath: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int',
};

let loader = null;

function loadScript(url) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Could not load ${url}`));
    document.head.appendChild(script);
  });
}

/**
 * Resolves to { Tesseract, paths }. Prefers the vendored engine and falls back
 * to the CDN so a deploy that skipped `tools/vendor-ocr.sh` still works.
 */
function loadTesseract() {
  if (loader) return loader;

  loader = (async () => {
    for (const paths of [LOCAL, REMOTE]) {
      if (window.Tesseract) return { Tesseract: window.Tesseract, paths };
      try {
        await loadScript(paths.script);
        if (window.Tesseract) return { Tesseract: window.Tesseract, paths };
      } catch {
        // try the next source
      }
    }
    throw new Error('Could not load the number reader. Type the card in instead.');
  })().catch((error) => {
    loader = null;
    throw error;
  });

  return loader;
}

/** Otsu's method: the grey level that best separates ink from paper. */
function otsuThreshold(grey) {
  const histogram = new Array(256).fill(0);
  for (const value of grey) histogram[value]++;

  const total = grey.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * histogram[i];

  let sumBackground = 0;
  let weightBackground = 0;
  let best = 0;
  let bestVariance = -1;

  for (let t = 0; t < 256; t++) {
    weightBackground += histogram[t];
    if (weightBackground === 0) continue;
    const weightForeground = total - weightBackground;
    if (weightForeground === 0) break;

    sumBackground += t * histogram[t];
    const meanBackground = sumBackground / weightBackground;
    const meanForeground = (sum - sumBackground) / weightForeground;
    const variance = weightBackground * weightForeground *
      (meanBackground - meanForeground) ** 2;

    if (variance > bestVariance) { bestVariance = variance; best = t; }
  }
  return best;
}

/**
 * How strongly each pixel reads as print rather than paper.
 *
 * Shop-bought bingo cards are printed in orange, red, purple, green or blue,
 * not black, so plain brightness is a weak signal — mid-orange is far from
 * dark. Paper is the one thing that is both bright and colourless, so a pixel
 * counts as ink when it is dark *or* saturated, whichever is stronger. That
 * covers black print and every coloured card with one measure.
 */
function inkScore(data, count) {
  const score = new Uint8Array(count);

  for (let i = 0; i < count; i++) {
    const p = i * 4;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];

    const value = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const saturation = value === 0 ? 0 : ((value - min) / value) * 255;

    score[i] = Math.max(255 - value, saturation) | 0;
  }

  return score;
}

/**
 * Fraction of the middle of the square that is covered in ink. Digits leave
 * most of the square as paper; a chip or dauber blots nearly all of it.
 */
function centreCoverage(ink, side) {
  const from = Math.round(side * 0.15);
  const to = side - from;
  let covered = 0;
  let total = 0;

  for (let y = from; y < to; y++) {
    for (let x = from; x < to; x++) {
      total++;
      covered += ink[y * side + x];
    }
  }

  return total === 0 ? 0 : covered / total;
}

/**
 * Clears every run of ink connected to the edge of the crop — on a bingo card
 * that's the printed rule lines. Mutates `ink` in place.
 */
function eraseBorderComponents(ink, side) {
  const stack = [];

  const visit = (i) => {
    if (ink[i]) { ink[i] = 0; stack.push(i); }
  };

  for (let x = 0; x < side; x++) {
    visit(x);
    visit((side - 1) * side + x);
  }
  for (let y = 0; y < side; y++) {
    visit(y * side);
    visit(y * side + side - 1);
  }

  while (stack.length) {
    const i = stack.pop();
    const x = i % side;
    const y = (i / side) | 0;
    if (x > 0) visit(i - 1);
    if (x < side - 1) visit(i + 1);
    if (y > 0) visit(i - side);
    if (y < side - 1) visit(i + side);
  }
}

/**
 * Cuts one cell out of the warped card and cleans it up for OCR: crop away
 * the printed grid lines, binarise, tighten onto the digits, and blow it up
 * on a white field.
 */
export function prepareCell(warped, row, col, { inset = 0.06, target = 96 } = {}) {
  const size = warped.width / 5;
  const pad = size * inset;
  const side = Math.round(size - pad * 2);

  const crop = document.createElement('canvas');
  crop.width = side;
  crop.height = side;
  crop.getContext('2d', { willReadFrequently: true }).drawImage(
    warped,
    Math.round(col * size + pad), Math.round(row * size + pad), side, side,
    0, 0, side, side,
  );

  const ctx = crop.getContext('2d', { willReadFrequently: true });
  const image = ctx.getImageData(0, 0, side, side);
  const data = image.data;

  const score = inkScore(data, side * side);
  const threshold = otsuThreshold(score);

  const ink = new Uint8Array(side * side);
  for (let i = 0; i < ink.length; i++) ink[i] = score[i] > threshold ? 1 : 0;

  // A plastic chip sitting on the square hides the number completely. Measure
  // before the grid lines are erased, and look at the middle of the square so
  // the printed rules don't count toward the coverage.
  if (centreCoverage(ink, side) > 0.45) return { canvas: null, empty: false, covered: true };

  // Whatever is still touching the edge of the crop is the printed grid line,
  // not a digit, so flood it away. Keeping the inset small and erasing the
  // lines beats insetting far enough to miss them, which clips tall digits.
  const withLines = ink.slice();
  eraseBorderComponents(ink, side);

  let remaining = 0;
  for (const value of ink) remaining += value;

  // If that ate everything, the digits were touching the line — fall back.
  if (remaining < side * side * 0.004) ink.set(withLines);

  let minX = side, minY = side, maxX = -1, maxY = -1;
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      if (!ink[y * side + x]) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }

  // Nothing but paper — an empty square.
  if (maxX < 0) return { canvas: null, empty: true, covered: false };

  const boxWidth = maxX - minX + 1;
  const boxHeight = maxY - minY + 1;

  // A box spanning nearly the whole cell means leftover grid lines rather than
  // digits; fall back to the untrimmed cell.
  const trustBox = boxWidth < side * 0.95 && boxHeight < side * 0.95;
  const bx = trustBox ? minX : 0;
  const by = trustBox ? minY : 0;
  const bw = trustBox ? boxWidth : side;
  const bh = trustBox ? boxHeight : side;

  const margin = Math.round(target * 0.25);
  const scale = Math.min(target / bw, target / bh);
  const drawWidth = Math.max(1, Math.round(bw * scale));
  const drawHeight = Math.max(1, Math.round(bh * scale));

  const out = document.createElement('canvas');
  out.width = drawWidth + margin * 2;
  out.height = drawHeight + margin * 2;
  const outCtx = out.getContext('2d');
  outCtx.fillStyle = '#fff';
  outCtx.fillRect(0, 0, out.width, out.height);

  const binary = outCtx.createImageData(bw, bh);
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const value = ink[(by + y) * side + (bx + x)] ? 0 : 255;
      const p = (y * bw + x) * 4;
      binary.data[p] = binary.data[p + 1] = binary.data[p + 2] = value;
      binary.data[p + 3] = 255;
    }
  }

  const stage = document.createElement('canvas');
  stage.width = bw;
  stage.height = bh;
  stage.getContext('2d').putImageData(binary, 0, 0);

  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';
  outCtx.drawImage(stage, margin, margin, drawWidth, drawHeight);

  return { canvas: out, empty: false, covered: false };
}

/** Keeps only digits, and rejects readings that can't be a bingo number. */
function cleanReading(text) {
  const digits = String(text || '').replace(/\D/g, '');
  if (!digits || digits.length > 2) return null;
  const value = parseInt(digits, 10);
  return value >= 1 && value <= 75 ? value : null;
}

/** Reads one prepared square, with a second go in single-character mode. */
async function readOne(worker, canvas) {
  const { data } = await worker.recognize(canvas);
  let value = cleanReading(data.text);
  let score = data.confidence || 0;

  if (value === null) {
    await worker.setParameters({ tessedit_pageseg_mode: '10' });
    const retry = await worker.recognize(canvas);
    value = cleanReading(retry.data.text);
    score = value === null ? 0 : (retry.data.confidence || 0) * 0.9;
    await worker.setParameters({ tessedit_pageseg_mode: '8' });
  }

  return { value, score };
}

/** Reads all 25 squares of one image. */
async function readGrid(worker, warped, onProgress, offset = 0, total = 25) {
  const cells = Array.from({ length: 5 }, () => Array(5).fill(null));
  const confidence = Array.from({ length: 5 }, () => Array(5).fill(0));
  const covered = Array.from({ length: 5 }, () => Array(5).fill(false));

  let done = 0;
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      if (isFreeSpace(row, col)) {
        confidence[row][col] = 100;
        done++;
        onProgress(offset + done, total, 'Free space');
        continue;
      }

      const cell = prepareCell(warped, row, col);
      covered[row][col] = cell.covered;

      if (!cell.empty && cell.canvas) {
        const { value, score } = await readOne(worker, cell.canvas);
        cells[row][col] = value;
        confidence[row][col] = value === null ? 0 : score;
      }

      done++;
      onProgress(offset + done, total, cell.covered
        ? `Square ${done} is under a chip…`
        : `Reading square ${done} of 25…`);
    }
  }

  return { cells, confidence, covered };
}

// Squares in the G and O columns. Their ranges are 46-60 and 61-75, so a
// misread of a sideways digit — which is nearly always a single digit — can't
// land inside them by accident. That makes them a cheap orientation probe.
const PROBE_CELLS = [[0, 4], [1, 4], [3, 4], [4, 4], [0, 3], [4, 3]];

/** How many probe squares read as a number that could sit in that column. */
async function probeOrientation(worker, warped) {
  let hits = 0;

  for (const [row, col] of PROBE_CELLS) {
    const cell = prepareCell(warped, row, col);
    if (cell.empty || cell.covered || !cell.canvas) continue;

    const { value } = await readOne(worker, cell.canvas);
    if (value === null) continue;

    const [lo, hi] = COLUMN_RANGES[COLUMNS[col]];
    if (value >= lo && value <= hi) hits++;
  }

  return hits;
}

/** Score above which a grid is clearly the right way up. */
const ORIENTED = 16;

/**
 * Reads all 25 squares, working out which way up the card was held.
 *
 * A card photographed sideways has sideways digits, which Tesseract cannot
 * read at all — so the image itself has to be turned before anything is
 * legible. An upright card costs nothing extra: the rotations are only tried
 * when the first pass comes back looking like nonsense.
 *
 * @param {HTMLCanvasElement} warped square, straight-on image of the grid
 * @param {(done:number, total:number, note:string) => void} [onProgress]
 * @returns {Promise<{cells, confidence, covered, turns:number}>}
 */
export async function readCard(warped, onProgress = () => {}) {
  onProgress(0, 25, 'Loading the number reader…');
  const { Tesseract, paths } = await loadTesseract();

  onProgress(0, 25, 'Warming up…');
  const worker = await Tesseract.createWorker('eng', 1, {
    workerPath: paths.workerPath,
    corePath: paths.corePath,
    langPath: paths.langPath,
    logger: ({ status, progress }) => {
      if (status && status !== 'recognizing text') {
        onProgress(Math.min(0.9, progress || 0), 25, 'Warming up the reader…');
      }
    },
  });

  try {
    await worker.setParameters({
      tessedit_char_whitelist: '0123456789',
      tessedit_pageseg_mode: '8', // a single word
      user_defined_dpi: '300',
      classify_bln_numeric_mode: '1',
    });

    let result = await readGrid(worker, warped, onProgress);
    if (orientationScore(result.cells) >= ORIENTED) return { ...result, turns: 0 };

    // Nothing sensible came back. Probe the other three ways up before paying
    // for another full pass.
    onProgress(25, 50, 'Card may be sideways — checking…');
    let bestTurns = 0;
    let bestHits = await probeOrientation(worker, warped);
    let bestImage = warped;

    for (let turns = 1; turns < 4; turns++) {
      const rotated = rotate90(warped, turns);
      const hits = await probeOrientation(worker, rotated);
      onProgress(25 + turns * 3, 50, 'Card may be sideways — checking…');
      if (hits > bestHits) {
        bestHits = hits;
        bestTurns = turns;
        bestImage = rotated;
      }
    }

    if (bestTurns === 0 || bestHits < 2) return { ...result, turns: 0 };

    onProgress(37, 50, 'Turning the card the right way up…');
    const rotatedRead = await readGrid(worker, bestImage, onProgress, 37, 62);

    // Only keep the turn if it genuinely reads better.
    if (orientationScore(rotatedRead.cells) > orientationScore(result.cells)) {
      result = rotatedRead;
      return { ...result, turns: bestTurns };
    }
    return { ...result, turns: 0 };
  } finally {
    await worker.terminate();
  }
}

export { loadTesseract };
