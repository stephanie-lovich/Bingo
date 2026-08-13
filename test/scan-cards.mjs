/**
 * Scan accuracy across the kinds of card people actually own: five print
 * colours, held sideways, with chips already on the board.
 *
 *   node test/scan-cards.mjs [baseUrl]
 */

import { chromium } from 'playwright';
import { renderCard, EXPECTED, THEMES } from './fixtures.mjs';
import { openApp, scanCard, backToCards, scoreGrid, printGrid } from './driver.mjs';

const BASE = process.argv[2] || 'http://localhost:8080';

// Matches the chips on the sample card: 46, 20, 45, 32 and 69.
const CHIPS = [[0, 3], [1, 1], [1, 2], [3, 2], [4, 4]];

const CASES = [
  ...Object.keys(THEMES).map((theme) => ({ name: `${theme} print, flat`, options: { theme } })),
  { name: 'orange, sideways (90° left)', options: { theme: 'orange', rotate: 3 } },
  { name: 'blue, sideways (90° right)', options: { theme: 'blue', rotate: 1 } },
  { name: 'orange, chips on 5 squares', options: { theme: 'orange', chips: CHIPS } },
  {
    name: 'red, sideways + angled + chips',
    options: {
      theme: 'red', rotate: 3, chips: CHIPS,
      transform: 'rotateY(-18deg) rotateX(9deg)',
    },
  },
];

async function main() {
  const browser = await chromium.launch();
  const page = await openApp(browser, BASE);
  page.on('pageerror', (error) => console.log(`  [pageerror] ${error.message}`));

  let worstReadable = 25;
  const results = [];

  for (const testCase of CASES) {
    const card = await renderCard(browser, testCase.options);
    await backToCards(page);
    const { grid, chips } = await scanCard(page, card);

    const expectedChips = new Set((testCase.options.chips || []).map(([r, c]) => `${r},${c}`));
    // A covered square can't be read, so only score the ones that were visible.
    const readable = [];
    let chipsFound = 0;

    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 5; col++) {
        if (chips[row][col]) chipsFound++;
        if (!expectedChips.has(`${row},${col}`)) readable.push([row, col]);
      }
    }

    const { correct, wrong } = scoreGrid(grid, EXPECTED);
    const readableCorrect = readable
      .filter(([r, c]) => grid[r][c] === EXPECTED[r][c]).length;

    console.log(`\n${testCase.name}`);
    printGrid(grid, EXPECTED);
    console.log(`   ${readableCorrect}/${readable.length} visible squares correct` +
      (expectedChips.size ? `, ${chipsFound}/${expectedChips.size} chips detected` : ''));
    for (const line of wrong.slice(0, 4)) console.log(`     ${line}`);

    worstReadable = Math.min(worstReadable, readableCorrect / readable.length);
    results.push({
      name: testCase.name,
      readableCorrect,
      readable: readable.length,
      chipsFound,
      chipsExpected: expectedChips.size,
      correct,
    });
  }

  await browser.close();

  console.log('\nsummary');
  for (const r of results) {
    const pct = Math.round((r.readableCorrect / r.readable) * 100);
    const chipNote = r.chipsExpected ? `  chips ${r.chipsFound}/${r.chipsExpected}` : '';
    console.log(`  ${String(pct).padStart(3)}%  ${r.readableCorrect}/${r.readable}  ${r.name}${chipNote}`);
  }
  console.log(`\nworst case: ${Math.round(worstReadable * 100)}% of visible squares`);
}

main().catch((error) => { console.error(error); process.exit(1); });
