/**
 * Reads the 25 numbers off a flattened photo of a bingo card.
 *
 * The Tesseract engine is vendored under vendor/ so scanning works with no
 * signal, which matters in a hall with bad wifi. It's several megabytes, so
 * it's only loaded when a card is actually scanned — typing a card in by hand
 * never pays for it. If the local copy is missing, the CDN is tried instead.
 */

import { isFreeSpace } from './card.js';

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

  const grey = new Uint8Array(side * side);
  for (let i = 0; i < grey.length; i++) {
    const p = i * 4;
    grey[i] = (data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114) | 0;
  }

  const threshold = otsuThreshold(grey);

  // Paper is whatever most of the cell is made of, which holds whether the
  // card is printed dark-on-light or light-on-dark.
  let below = 0;
  for (const value of grey) if (value <= threshold) below++;
  const inkIsDark = below <= grey.length / 2;

  const ink = new Uint8Array(side * side);
  for (let i = 0; i < ink.length; i++) {
    ink[i] = (inkIsDark ? grey[i] <= threshold : grey[i] > threshold) ? 1 : 0;
  }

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
  if (maxX < 0) return { canvas: null, empty: true };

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

  return { canvas: out, empty: false };
}

/** Keeps only digits, and rejects readings that can't be a bingo number. */
function cleanReading(text) {
  const digits = String(text || '').replace(/\D/g, '');
  if (!digits || digits.length > 2) return null;
  const value = parseInt(digits, 10);
  return value >= 1 && value <= 75 ? value : null;
}

/**
 * Reads all 25 squares.
 *
 * @param {HTMLCanvasElement} warped square, straight-on image of the grid
 * @param {(done:number, total:number, note:string) => void} [onProgress]
 * @returns {Promise<{cells:(number|null)[][], confidence:number[][]}>}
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

  const cells = Array.from({ length: 5 }, () => Array(5).fill(null));
  const confidence = Array.from({ length: 5 }, () => Array(5).fill(0));

  try {
    await worker.setParameters({
      tessedit_char_whitelist: '0123456789',
      tessedit_pageseg_mode: '8', // a single word
      user_defined_dpi: '300',
      classify_bln_numeric_mode: '1',
    });

    let done = 0;
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 5; col++) {
        if (isFreeSpace(row, col)) {
          confidence[row][col] = 100;
          done++;
          onProgress(done, 25, 'Free space');
          continue;
        }

        const { canvas, empty } = prepareCell(warped, row, col);
        if (!empty && canvas) {
          const { data } = await worker.recognize(canvas);
          let value = cleanReading(data.text);
          let score = data.confidence || 0;

          // A lone digit sometimes needs the single-character mode.
          if (value === null) {
            await worker.setParameters({ tessedit_pageseg_mode: '10' });
            const retry = await worker.recognize(canvas);
            value = cleanReading(retry.data.text);
            score = value === null ? 0 : (retry.data.confidence || 0) * 0.9;
            await worker.setParameters({ tessedit_pageseg_mode: '8' });
          }

          cells[row][col] = value;
          confidence[row][col] = value === null ? 0 : score;
        }

        done++;
        onProgress(done, 25, `Reading square ${done} of 25…`);
      }
    }
  } finally {
    await worker.terminate();
  }

  return { cells, confidence };
}

export { loadTesseract };
