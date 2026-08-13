/**
 * End-to-end check in a real browser.
 *
 * Renders synthetic bingo cards — one flat, one photographed at an angle —
 * and drives the real scan → verify → play flow against them.
 *
 * Not part of `npm test`: it needs Chromium.
 *   node test/e2e.mjs [baseUrl]
 */

import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const BASE = process.argv[2] || 'http://localhost:8080';

const EXPECTED = [
  [3, 22, 44, 51, 68],
  [11, 18, 31, 60, 75],
  [7, 30, null, 47, 61],
  [15, 25, 39, 55, 72],
  [1, 16, 45, 49, 66],
];

const failures = [];
function check(name, fn) {
  try { fn(); console.log(`  ✓ ${name}`); }
  catch (error) { failures.push(name); console.log(`  ✗ ${name}\n    ${error.message}`); }
}

/**
 * Renders a bingo card and returns a PNG of it plus the four grid corners in
 * image pixels. With `transform` set, the card is drawn in 3D so the result
 * looks like a photo taken from off to one side.
 */
async function renderCard(browser, { transform = '', width = 1100, height = 1320 } = {}) {
  const rows = EXPECTED.map(
    (row) => `<tr>${row.map((v) => `<td>${v === null ? 'FREE' : v}</td>`).join('')}</tr>`,
  ).join('');

  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(`<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    body { margin: 0; background: #6b6f7a; }
    .stage { width: ${width}px; height: ${height}px; display: grid; place-items: center;
             perspective: 1600px; overflow: hidden; }
    .card { width: 900px; background: #fff; padding: 20px 0 30px;
            font-family: Arial, Helvetica, sans-serif; transform: ${transform || 'none'};
            box-shadow: 0 20px 60px rgba(0,0,0,.5); }
    h1 { margin: 0 0 14px; text-align: center; font-size: 110px; letter-spacing: 46px;
         color: #c1121f; text-indent: 46px; }
    table { border-collapse: collapse; margin: 0 auto; }
    td { width: 160px; height: 150px; border: 4px solid #111; text-align: center;
         font-size: 76px; font-weight: 700; color: #111; }
    .mark { position: absolute; width: 0; height: 0; }
  </style></head><body>
    <div class="stage"><div class="card">
      <h1>BINGO</h1><table>${rows}</table>
    </div></div>
  </body></html>`);

  // Drop zero-size markers on the grid corners; their projected screen
  // positions survive the 3D transform, which a bounding box would not.
  const corners = await page.evaluate(() => {
    const table = document.querySelector('table');
    const spots = [[0, 0], [1, 0], [1, 1], [0, 1]];
    return spots.map(([fx, fy]) => {
      const marker = document.createElement('div');
      marker.className = 'mark';
      marker.style.left = `${fx * 100}%`;
      marker.style.top = `${fy * 100}%`;
      table.style.position = 'relative';
      table.append(marker);
      const rect = marker.getBoundingClientRect();
      marker.remove();
      return [rect.left, rect.top];
    });
  });

  const photo = await page.locator('.stage').screenshot();
  await page.close();
  return { photo, corners };
}

/** Runs one photo through the crop and scan screens; returns the read grid. */
async function scanCard(page, photo, corners, photoWidth) {
  await page.getByRole('button', { name: /Scan a card/ }).click();
  await page.locator('#file-camera').setInputFiles({
    name: 'card.png', mimeType: 'image/png', buffer: photo,
  });
  await page.waitForSelector('#screen-crop:not([hidden])');

  const view = await page.evaluate(() => {
    const rect = document.getElementById('crop-canvas').getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  });

  // Grid coordinates are in source-photo pixels; the canvas shows a scaled copy.
  const scale = view.width / photoWidth;
  const toClient = ([x, y]) => [view.left + x * scale, view.top + y * scale];

  // The app parks the four handles at a 12% inset when a photo loads.
  const defaults = [
    [0.12, 0.12], [0.88, 0.12], [0.88, 0.88], [0.12, 0.88],
  ].map(([fx, fy]) => [view.left + view.width * fx, view.top + view.height * fy]);

  for (let i = 0; i < 4; i++) {
    const [fromX, fromY] = defaults[i];
    const [toX, toY] = toClient(corners[i]);
    await page.mouse.move(fromX, fromY);
    await page.mouse.down();
    await page.mouse.move(toX, toY, { steps: 8 });
    await page.mouse.up();
  }

  await page.getByRole('button', { name: 'Scan numbers' }).click();
  await page.waitForSelector('#screen-verify:not([hidden])', { timeout: 180000 });

  const text = await page.evaluate(() =>
    [...document.querySelectorAll('#verify-grid .cell')].map((c) => c.textContent));

  const grid = [];
  for (let row = 0; row < 5; row++) {
    grid.push(text.slice(row * 5, row * 5 + 5)
      .map((t) => (t === 'FREE' || t === '·' ? null : parseInt(t, 10))));
  }
  return grid;
}

function reportGrid(label, grid) {
  let correct = 0;
  const wrong = [];
  console.log(`\n${label}`);
  for (let row = 0; row < 5; row++) {
    const got = grid[row].map((v) => String(v ?? '·').padStart(4)).join('');
    const want = EXPECTED[row].map((v) => String(v ?? '·').padStart(4)).join('');
    console.log(`  ${got}   expected ${want}`);
    for (let col = 0; col < 5; col++) {
      if (grid[row][col] === EXPECTED[row][col]) correct++;
      else wrong.push(`r${row}c${col}: read ${grid[row][col]} want ${EXPECTED[row][col]}`);
    }
  }
  console.log(`  ${correct}/25 squares correct`);
  for (const line of wrong) console.log(`    ${line}`);
  return correct;
}

/** Types the known-good numbers into any square the scan got wrong. */
async function repairGrid(page) {
  await page.evaluate((expected) => {
    const cells = [...document.querySelectorAll('#verify-grid .cell')];
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 5; col++) {
        const want = expected[row][col];
        if (want === null) continue;
        const cell = cells[row * 5 + col];
        if (cell.textContent === String(want)) continue;
        cell.click();
        const dialog = document.getElementById('pad-dialog');
        dialog.querySelector('[data-k="clear"]').click();
        for (const digit of String(want)) dialog.querySelector(`[data-k="${digit}"]`).click();
        document.getElementById('pad-ok').click();
      }
    }
  }, EXPECTED);
}

async function main() {
  const browser = await chromium.launch();

  const flat = await renderCard(browser);
  const angled = await renderCard(browser, {
    transform: 'rotateY(-22deg) rotateX(10deg) rotate(3deg)',
  });
  console.log(`rendered two cards (${flat.photo.length} and ${angled.photo.length} bytes)`);
  console.log(`angled grid corners: ${angled.corners.map(([x, y]) => `${x.toFixed(0)},${y.toFixed(0)}`).join('  ')}`);

  const page = await browser.newPage({
    viewport: { width: 414, height: 896 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  page.on('pageerror', (error) => console.log(`  [pageerror] ${error.message}`));

  // Expose the working photo size and stub the Web Speech API, which headless
  // Chromium has no microphone for.
  await page.addInitScript(() => {
    window.__recognitions = [];
    class FakeRecognition {
      constructor() { window.__recognitions.push(this); }
      start() {}
      stop() { this.onend?.(); }
      abort() {}
      emit(text, isFinal = true) {
        const result = [{ transcript: text, confidence: 0.9 }];
        result.isFinal = isFinal;
        this.onresult?.({ resultIndex: 0, results: [result] });
      }
    }
    window.SpeechRecognition = FakeRecognition;
    window.webkitSpeechRecognition = FakeRecognition;
  });

  await page.goto(BASE);

  // ── Scan, flat on ─────────────────────────────────────────────
  console.log('\nscan flow — flat photo');
  const flatGrid = await scanCard(page, flat.photo, flat.corners, 1100);
  const flatCorrect = reportGrid('flat photo OCR', flatGrid);
  check('reads a flat photo almost perfectly (>=23/25)', () =>
    assert.ok(flatCorrect >= 23, `only ${flatCorrect}`));

  await repairGrid(page);
  await page.locator('#btn-save-card').click();
  await page.waitForSelector('#screen-play:not([hidden])');

  // ── Scan, at an angle ─────────────────────────────────────────
  console.log('\nscan flow — angled photo');
  await page.locator('#btn-back').click();
  await page.waitForSelector('#screen-cards:not([hidden])');
  const angledGrid = await scanCard(page, angled.photo, angled.corners, 1100);
  const angledCorrect = reportGrid('angled photo OCR', angledGrid);
  check('perspective correction keeps a skewed photo readable (>=20/25)', () =>
    assert.ok(angledCorrect >= 20, `only ${angledCorrect}`));

  await repairGrid(page);
  const saveDisabled = await page.locator('#btn-save-card').isDisabled();
  check('save unlocks once every square is valid', () => assert.equal(saveDisabled, false));

  await page.locator('#btn-save-card').click();
  await page.waitForSelector('#screen-play:not([hidden])');

  // ── Play ──────────────────────────────────────────────────────
  console.log('\nplay flow');

  const freeMarked = await page.evaluate(() =>
    document.querySelectorAll('#play-grid .cell')[12].classList.contains('marked'));
  check('the free space starts daubed', () => assert.equal(freeMarked, true));

  for (const number of [3, 22, 44, 51]) {
    await page.locator('#manual-number').fill(String(number));
    await page.locator('#btn-manual-add').click();
  }
  const bannerHidden = await page.locator('#win-banner').isHidden();
  check('no bingo before the row is complete', () => assert.equal(bannerHidden, true));

  await page.locator('#manual-number').fill('68');
  await page.locator('#btn-manual-add').click();
  await page.waitForSelector('#win-banner:not([hidden])');
  const banner = await page.locator('#win-banner').textContent();
  check('bingo is announced on the completed row', () => assert.match(banner, /BINGO — row 1/));

  const markedCount = await page.evaluate(() =>
    document.querySelectorAll('#play-grid .cell.marked').length);
  check('six squares are daubed (row of five plus free)', () => assert.equal(markedCount, 6));

  // ── Listening ─────────────────────────────────────────────────
  console.log('\nlistening');

  await page.locator('#btn-listen').click();
  const pressed = await page.locator('#btn-listen').getAttribute('aria-pressed');
  check('the listen button reports that it is on', () => assert.equal(pressed, 'true'));

  const speak = (text) => page.evaluate((line) => window.__recognitions.at(-1).emit(line), text);

  await speak('under the O, seventy-five');
  const daubed75 = await page.evaluate(() =>
    document.querySelectorAll('#play-grid .cell')[9].classList.contains('marked'));
  check('a spoken call daubs the square', () => assert.equal(daubed75, true));

  await speak('G five five');
  const daubed55 = await page.evaluate(() =>
    document.querySelectorAll('#play-grid .cell')[18].classList.contains('marked'));
  check('digit-by-digit calls resolve against the column', () => assert.equal(daubed55, true));

  await speak('good luck everybody');
  const afterChatter = await page.locator('#called-count').textContent();
  check('chatter with no numbers is ignored', () => assert.equal(afterChatter, '7'));

  await page.locator('#btn-listen').click();
  const released = await page.locator('#btn-listen').getAttribute('aria-pressed');
  check('the listen button turns back off', () => assert.equal(released, 'false'));

  // ── Undo and persistence ──────────────────────────────────────
  console.log('\nundo and persistence');

  await page.locator('.called summary').click();
  const undoBefore = Number(await page.locator('#called-count').textContent());
  await page.locator('#btn-undo').click();
  const undoAfter = Number(await page.locator('#called-count').textContent());
  check('undo removes the last call', () => assert.equal(undoAfter, undoBefore - 1));

  const beforeReload = await page.evaluate(() =>
    document.querySelectorAll('#play-grid .cell.marked').length);

  await page.reload();
  await page.waitForSelector('#screen-cards:not([hidden])');
  const savedRows = await page.locator('.card-row').count();
  check('both scanned cards are saved', () => assert.equal(savedRows, 2));

  await page.locator('.card-row').nth(1).locator('button.primary').click();
  await page.waitForSelector('#screen-play:not([hidden])');
  const restored = await page.evaluate(() =>
    document.querySelectorAll('#play-grid .cell.marked').length);
  check('daubs survive a reload', () => assert.equal(restored, beforeReload));

  await browser.close();
  console.log(failures.length ? `\nFAILED: ${failures.join(', ')}` : '\nall e2e checks passed');
  process.exit(failures.length ? 1 : 0);
}

main().catch((error) => { console.error(error); process.exit(1); });
