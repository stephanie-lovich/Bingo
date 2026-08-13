import test from 'node:test';
import assert from 'node:assert/strict';

import { computeHomography, applyHomography } from '../js/geometry.js';

const close = (actual, expected, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} ≉ ${expected}`);

test('maps the four reference corners exactly', () => {
  const from = [[0, 0], [100, 0], [100, 100], [0, 100]];
  const to = [[12, 30], [180, 5], [200, 190], [30, 210]];

  const h = computeHomography(from, to);
  assert.ok(h);

  from.forEach((point, i) => {
    const [x, y] = applyHomography(h, point[0], point[1]);
    close(x, to[i][0], 1e-6);
    close(y, to[i][1], 1e-6);
  });
});

test('a pure scale behaves like a scale', () => {
  const h = computeHomography(
    [[0, 0], [1, 0], [1, 1], [0, 1]],
    [[0, 0], [2, 0], [2, 2], [0, 2]],
  );
  const [x, y] = applyHomography(h, 0.5, 0.5);
  close(x, 1);
  close(y, 1);
});

test('a perspective map keeps the quad centre inside the quad', () => {
  const corners = [[0, 0], [400, 40], [380, 300], [20, 260]];
  const h = computeHomography([[0, 0], [100, 0], [100, 100], [0, 100]], corners);
  const [x, y] = applyHomography(h, 50, 50);
  assert.ok(x > 0 && x < 400, `x ${x} inside`);
  assert.ok(y > 0 && y < 300, `y ${y} inside`);
});

test('degenerate corners are rejected rather than returning nonsense', () => {
  const h = computeHomography(
    [[0, 0], [0, 0], [0, 0], [0, 0]],
    [[0, 0], [1, 0], [1, 1], [0, 1]],
  );
  assert.equal(h, null);
});
