/**
 * End-to-end check in a real browser: scan a card, verify it, play a game.
 *
 * For scan accuracy across print colours, rotations and chips, see
 * test/scan-cards.mjs.
 *
 *   node test/e2e.mjs [baseUrl]
 */

import { chromium } from 'playwright';
import assert from 'node:assert/strict';

import { renderCard, EXPECTED } from './fixtures.mjs';
import {
  openApp, scanCard, backToCards, repairGrid, scoreGrid, printGrid,
} from './driver.mjs';

const BASE = process.argv[2] || 'http://localhost:8080';

const failures = [];
function check(name, fn) {
  try { fn(); console.log(`  ✓ ${name}`); }
  catch (error) { failures.push(name); console.log(`  ✗ ${name}\n    ${error.message}`); }
}

async function main() {
  const browser = await chromium.launch();
  const page = await openApp(browser, BASE);
  page.on('pageerror', (error) => console.log(`  [pageerror] ${error.message}`));

  // ── Scan ──────────────────────────────────────────────────────
  console.log('\nscan flow');
  const card = await renderCard(browser, { theme: 'orange', transform: 'rotateY(-16deg)' });
  const { grid } = await scanCard(page, card);
  printGrid(grid, EXPECTED);

  const { correct, wrong } = scoreGrid(grid, EXPECTED);
  console.log(`  ${correct}/25 squares correct`);
  for (const line of wrong) console.log(`    ${line}`);
  check('an angled photo scans cleanly (>=23/25)', () =>
    assert.ok(correct >= 23, `only ${correct}`));

  await repairGrid(page, EXPECTED);
  const saveDisabled = await page.locator('#btn-save-card').isDisabled();
  check('save unlocks once every square is valid', () => assert.equal(saveDisabled, false));

  await page.locator('#btn-save-card').click();
  await page.waitForSelector('#screen-play:not([hidden])');

  // ── Play ──────────────────────────────────────────────────────
  console.log('\nplay flow');

  const freeMarked = await page.evaluate(() =>
    document.querySelectorAll('#play-grid .cell')[12].classList.contains('marked'));
  check('the free space starts daubed', () => assert.equal(freeMarked, true));

  // Row 1 of this card is 12, 25, 40, 46, 72.
  for (const number of [12, 25, 40, 46]) {
    await page.locator('#manual-number').fill(String(number));
    await page.locator('#btn-manual-add').click();
  }
  const bannerHidden = await page.locator('#win-banner').isHidden();
  check('no bingo before the row is complete', () => assert.equal(bannerHidden, true));

  await page.locator('#manual-number').fill('72');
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

  await speak('under the O, seventy');            // 70, row 2 of the O column
  const daubed70 = await page.evaluate(() =>
    document.querySelectorAll('#play-grid .cell')[9].classList.contains('marked'));
  check('a spoken call daubs the square', () => assert.equal(daubed70, true));

  await speak('G five nine');                     // must be 59, not 5 then 9
  const daubed59 = await page.evaluate(() =>
    document.querySelectorAll('#play-grid .cell')[8].classList.contains('marked'));
  check('digit-by-digit calls resolve against the column', () => assert.equal(daubed59, true));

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
  await page.locator('.card-row button.primary').first().click();
  await page.waitForSelector('#screen-play:not([hidden])');
  const restored = await page.evaluate(() =>
    document.querySelectorAll('#play-grid .cell.marked').length);
  check('daubs survive a reload', () => assert.equal(restored, beforeReload));

  // ── A card photographed mid-game ──────────────────────────────
  console.log('\nchips already on the card');

  await backToCards(page);
  const chipped = await renderCard(browser, {
    theme: 'green',
    chips: [[0, 3], [1, 1], [1, 2], [3, 2], [4, 4]],
  });
  const scan = await scanCard(page, chipped);

  const chipCount = scan.chips.flat().filter(Boolean).length;
  check('squares under chips are spotted', () => assert.equal(chipCount, 5));

  const chipNotice = await page.locator('.issues li.todo').textContent();
  check('the verify screen explains the covered squares', () =>
    assert.match(chipNotice, /covered by a chip/));

  await repairGrid(page, EXPECTED);
  await page.locator('#btn-save-card').click();
  await page.waitForSelector('#screen-play:not([hidden])');

  const carried = await page.evaluate(() =>
    document.querySelectorAll('#play-grid .cell.marked').length);
  check('chips carry over as daubs, plus the free space', () => assert.equal(carried, 6));

  await browser.close();
  console.log(failures.length ? `\nFAILED: ${failures.join(', ')}` : '\nall e2e checks passed');
  process.exit(failures.length ? 1 : 0);
}

main().catch((error) => { console.error(error); process.exit(1); });
