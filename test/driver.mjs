/** Shared browser driving for the scan flow. */

/** Opens the app with the Web Speech API stubbed out. */
export async function openApp(browser, base) {
  const page = await browser.newPage({
    viewport: { width: 414, height: 896 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });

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

  await page.goto(base);
  await page.waitForSelector('#screen-cards:not([hidden])');
  return page;
}

/**
 * Pushes one photo through capture → crop → scan and returns what the verify
 * screen shows.
 *
 * @returns {Promise<{grid:(number|null)[][], chips:boolean[][], notice:string}>}
 */
export async function scanCard(page, { photo, corners, width }) {
  await page.getByRole('button', { name: /Scan a card/ }).click();
  await page.locator('#file-camera').setInputFiles({
    name: 'card.png', mimeType: 'image/png', buffer: photo,
  });
  await page.waitForSelector('#screen-crop:not([hidden])');

  const view = await page.evaluate(() => {
    const rect = document.getElementById('crop-canvas').getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  });

  const scale = view.width / width;
  const toClient = ([x, y]) => [view.left + x * scale, view.top + y * scale];

  // The app parks its four handles at a 12% inset when a photo loads.
  const handles = [[0.12, 0.12], [0.88, 0.12], [0.88, 0.88], [0.12, 0.88]]
    .map(([fx, fy]) => [view.left + view.width * fx, view.top + view.height * fy]);

  for (let i = 0; i < 4; i++) {
    const [fromX, fromY] = handles[i];
    const [toX, toY] = toClient(corners[i]);
    await page.mouse.move(fromX, fromY);
    await page.mouse.down();
    await page.mouse.move(toX, toY, { steps: 8 });
    await page.mouse.up();
  }

  await page.getByRole('button', { name: 'Scan numbers' }).click();
  await page.waitForSelector('#screen-verify:not([hidden])', { timeout: 240000 });

  const read = await page.evaluate(() => ({
    cells: [...document.querySelectorAll('#verify-grid .cell')].map((c) => ({
      text: c.textContent,
      chip: c.classList.contains('chip'),
    })),
    notice: document.getElementById('toast').hidden
      ? ''
      : document.getElementById('toast').textContent,
  }));

  const grid = [];
  const chips = [];
  for (let row = 0; row < 5; row++) {
    const slice = read.cells.slice(row * 5, row * 5 + 5);
    grid.push(slice.map((c) =>
      (c.text === 'FREE' || c.text === '·' || c.text === '⬤' ? null : parseInt(c.text, 10))));
    chips.push(slice.map((c) => c.chip));
  }

  return { grid, chips, notice: read.notice };
}

/** Returns to the cards list from wherever the flow currently is. */
export async function backToCards(page) {
  for (let i = 0; i < 4; i++) {
    if (await page.locator('#screen-cards').isVisible()) return;
    await page.locator('#btn-back').click();
    await page.waitForTimeout(80);
  }
}

/** Types known-good numbers into any square the scan got wrong or couldn't see. */
export async function repairGrid(page, expected) {
  await page.evaluate((want) => {
    const cells = [...document.querySelectorAll('#verify-grid .cell')];
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 5; col++) {
        const value = want[row][col];
        if (value === null) continue;
        const cell = cells[row * 5 + col];
        if (cell.textContent === String(value)) continue;
        cell.click();
        const dialog = document.getElementById('pad-dialog');
        dialog.querySelector('[data-k="clear"]').click();
        for (const digit of String(value)) dialog.querySelector(`[data-k="${digit}"]`).click();
        document.getElementById('pad-ok').click();
      }
    }
  }, expected);
}

export function scoreGrid(grid, expected) {
  let correct = 0;
  const wrong = [];
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      if (grid[row][col] === expected[row][col]) correct++;
      else wrong.push(`r${row}c${col}: read ${grid[row][col]} want ${expected[row][col]}`);
    }
  }
  return { correct, wrong };
}

export function printGrid(grid, expected) {
  for (let row = 0; row < 5; row++) {
    const got = grid[row].map((v) => String(v ?? '·').padStart(4)).join('');
    const want = expected[row].map((v) => String(v ?? '·').padStart(4)).join('');
    console.log(`   ${got}    ${want}`);
  }
}
