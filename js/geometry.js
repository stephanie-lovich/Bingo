/**
 * Perspective correction: flattens a photo of a card taken at an angle into
 * a straight-on square so the grid can be cut into even cells.
 */

/**
 * Solves a linear system by Gaussian elimination with partial pivoting.
 * @param {number[][]} matrix n x n
 * @param {number[]} vector length n
 * @returns {number[]|null} solution, or null if the system is degenerate
 */
function solve(matrix, vector) {
  const n = vector.length;
  const a = matrix.map((row, i) => [...row, vector[i]]);

  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    }
    if (Math.abs(a[pivot][col]) < 1e-10) return null;
    [a[col], a[pivot]] = [a[pivot], a[col]];

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = a[row][col] / a[col][col];
      if (factor === 0) continue;
      for (let k = col; k <= n; k++) a[row][k] -= factor * a[col][k];
    }
  }

  return a.map((row, i) => row[n] / row[i]);
}

/**
 * The 3x3 homography taking four `from` points to four `to` points.
 * Points are [x, y] and must be given in the same order (e.g. clockwise
 * from the top-left).
 * @returns {number[]|null} nine coefficients, row-major, with h8 == 1
 */
export function computeHomography(from, to) {
  const rows = [];
  const values = [];

  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i];
    const [u, v] = to[i];
    rows.push([x, y, 1, 0, 0, 0, -x * u, -y * u]);
    values.push(u);
    rows.push([0, 0, 0, x, y, 1, -x * v, -y * v]);
    values.push(v);
  }

  const h = solve(rows, values);
  return h ? [...h, 1] : null;
}

/** Applies a homography to a point. */
export function applyHomography(h, x, y) {
  const w = h[6] * x + h[7] * y + h[8];
  return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
}

/**
 * Warps the quadrilateral `corners` out of `source` into a `size` x `size`
 * canvas, sampling bilinearly.
 *
 * @param {HTMLCanvasElement|HTMLImageElement} source
 * @param {Array<[number, number]>} corners four points, clockwise from top-left
 * @param {number} size edge length of the output
 * @returns {HTMLCanvasElement}
 */
export function warpToSquare(source, corners, size) {
  const width = source.naturalWidth || source.width;
  const height = source.naturalHeight || source.height;

  const read = document.createElement('canvas');
  read.width = width;
  read.height = height;
  const readCtx = read.getContext('2d', { willReadFrequently: true });
  readCtx.drawImage(source, 0, 0, width, height);
  const src = readCtx.getImageData(0, 0, width, height);

  const out = document.createElement('canvas');
  out.width = size;
  out.height = size;
  const outCtx = out.getContext('2d');
  const dst = outCtx.createImageData(size, size);

  // Map destination pixels back into the photo, so every output pixel is filled.
  const h = computeHomography(
    [[0, 0], [size - 1, 0], [size - 1, size - 1], [0, size - 1]],
    corners,
  );
  if (!h) {
    outCtx.drawImage(source, 0, 0, size, size);
    return out;
  }

  const srcData = src.data;
  const dstData = dst.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [fx, fy] = applyHomography(h, x, y);
      const di = (y * size + x) * 4;

      if (fx < 0 || fy < 0 || fx > width - 1 || fy > height - 1) {
        dstData[di] = dstData[di + 1] = dstData[di + 2] = 255;
        dstData[di + 3] = 255;
        continue;
      }

      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const x1 = Math.min(x0 + 1, width - 1);
      const y1 = Math.min(y0 + 1, height - 1);
      const tx = fx - x0;
      const ty = fy - y0;

      for (let c = 0; c < 3; c++) {
        const p00 = srcData[(y0 * width + x0) * 4 + c];
        const p10 = srcData[(y0 * width + x1) * 4 + c];
        const p01 = srcData[(y1 * width + x0) * 4 + c];
        const p11 = srcData[(y1 * width + x1) * 4 + c];
        const top = p00 + (p10 - p00) * tx;
        const bottom = p01 + (p11 - p01) * tx;
        dstData[di + c] = top + (bottom - top) * ty;
      }
      dstData[di + 3] = 255;
    }
  }

  outCtx.putImageData(dst, 0, 0);
  return out;
}

/** Rotates an image or canvas by a multiple of 90 degrees. */
export function rotate90(source, turns) {
  const t = ((turns % 4) + 4) % 4;
  const width = source.naturalWidth || source.width;
  const height = source.naturalHeight || source.height;
  const swap = t % 2 === 1;

  const out = document.createElement('canvas');
  out.width = swap ? height : width;
  out.height = swap ? width : height;

  const ctx = out.getContext('2d');
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((t * Math.PI) / 2);
  ctx.drawImage(source, -width / 2, -height / 2);
  return out;
}

/**
 * Shrinks an image so its longest edge is at most `maxEdge`, which keeps the
 * warp and OCR fast on a phone. Returns a canvas either way.
 */
export function downscale(source, maxEdge) {
  const width = source.naturalWidth || source.width;
  const height = source.naturalHeight || source.height;
  const scale = Math.min(1, maxEdge / Math.max(width, height));

  const out = document.createElement('canvas');
  out.width = Math.round(width * scale);
  out.height = Math.round(height * scale);
  out.getContext('2d').drawImage(source, 0, 0, out.width, out.height);
  return out;
}
