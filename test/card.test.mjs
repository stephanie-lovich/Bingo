import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createCard, validateCells, callNumber, undoLastCall, resetGame,
  winningLines, isBlackout, columnIndexForNumber, letterForNumber,
  emptyCells, newMarks, orientationScore,
} from '../js/card.js';

/** A valid card: column c holds c*15 + 1 .. c*15 + 5 down the rows. */
function sampleCells() {
  const cells = emptyCells();
  for (let col = 0; col < 5; col++) {
    for (let row = 0; row < 5; row++) {
      cells[row][col] = col * 15 + row + 1;
    }
  }
  cells[2][2] = null; // free space
  return cells;
}

test('numbers map to the right column', () => {
  assert.equal(letterForNumber(1), 'B');
  assert.equal(letterForNumber(15), 'B');
  assert.equal(letterForNumber(16), 'I');
  assert.equal(letterForNumber(45), 'N');
  assert.equal(letterForNumber(75), 'O');
  assert.equal(letterForNumber(76), null);
  assert.equal(columnIndexForNumber(0), -1);
});

test('a well-formed card has no issues', () => {
  assert.deepEqual(validateCells(sampleCells()), []);
});

test('flags a number in the wrong column', () => {
  const cells = sampleCells();
  cells[0][0] = 60; // 60 is a G number sitting in the B column
  const issues = validateCells(cells);
  assert.equal(issues.length, 1);
  assert.match(issues[0].message, /can't be in the B column/);
});

test('flags duplicates and blanks', () => {
  const cells = sampleCells();
  cells[1][0] = cells[0][0];
  cells[3][4] = null;
  const messages = validateCells(cells).map((i) => i.message);
  assert.equal(messages.filter((m) => /appears twice/.test(m)).length, 1);
  assert.equal(messages.filter((m) => /is empty/.test(m)).length, 1);
});

test('the free space starts daubed and is never an issue', () => {
  assert.equal(newMarks()[2][2], true);
  assert.deepEqual(validateCells(sampleCells()), []);
});

test('orientation scoring rewards the upright reading', () => {
  const upright = sampleCells();
  assert.equal(orientationScore(upright), 24);

  // The same card read a quarter turn out: every column holds numbers from
  // some other column's range.
  const sideways = Array.from({ length: 5 }, (_, row) =>
    Array.from({ length: 5 }, (_, col) => upright[4 - col][row]));
  assert.ok(orientationScore(sideways) < 8, `sideways scored ${orientationScore(sideways)}`);
});

test('orientation scoring ignores squares that could not be read', () => {
  const cells = sampleCells();
  cells[0][0] = null;
  cells[1][1] = null;
  assert.equal(orientationScore(cells), 22);
});

test('calling a number daubs it', () => {
  const card = createCard(sampleCells());
  const result = callNumber(card, 1);
  assert.equal(result.accepted, true);
  assert.deepEqual(result.hits, [[0, 0]]);
  assert.equal(card.marks[0][0], true);
  assert.deepEqual(card.called, [1]);
});

test('a number that is not on the card is still recorded', () => {
  const card = createCard(sampleCells());
  const result = callNumber(card, 14); // valid B number, not printed here
  assert.equal(result.accepted, true);
  assert.deepEqual(result.hits, []);
  assert.deepEqual(card.called, [14]);
});

test('the same number twice is a no-op', () => {
  const card = createCard(sampleCells());
  callNumber(card, 1);
  const second = callNumber(card, 1);
  assert.equal(second.accepted, false);
  assert.equal(second.duplicate, true);
  assert.deepEqual(card.called, [1]);
});

test('rejects numbers off the 75-ball board', () => {
  const card = createCard(sampleCells());
  for (const bad of [0, -3, 76, 1.5, NaN]) {
    assert.equal(callNumber(card, bad).accepted, false);
  }
  assert.deepEqual(card.called, []);
});

test('completing a row wins, and the win is reported once', () => {
  const card = createCard(sampleCells());
  // Row 0 across all five columns.
  for (const n of [1, 16, 31, 46]) assert.deepEqual(callNumber(card, n).wins, []);
  const last = callNumber(card, 61);
  assert.equal(last.wins.length, 1);
  assert.equal(last.wins[0].type, 'row');
  assert.equal(last.wins[0].index, 0);
});

test('the free space counts toward the middle column', () => {
  const card = createCard(sampleCells());
  // N column: rows 0,1,3,4 — the centre is free.
  for (const n of [31, 32, 34]) callNumber(card, n);
  const last = callNumber(card, 35);
  assert.equal(last.wins.length, 1);
  assert.equal(last.wins[0].type, 'column');
  assert.equal(last.wins[0].index, 2);
});

test('the second win names the line that actually completed', () => {
  const card = createCard(sampleCells());
  // Win the B column first, which sorts after every row in the line list.
  for (const n of [1, 2, 3, 4, 5]) callNumber(card, n);
  assert.equal(winningLines(card.marks).length, 1);

  // Now finish row 0. The new line is that row, not the column already won.
  for (const n of [16, 31, 46]) callNumber(card, n);
  const last = callNumber(card, 61);
  assert.equal(last.wins.length, 1);
  assert.equal(last.wins[0].type, 'row');
  assert.equal(last.wins[0].index, 0);
});

test('a diagonal wins through the free space', () => {
  const card = createCard(sampleCells());
  for (const n of [1, 17, 49]) callNumber(card, n);
  const last = callNumber(card, 65);
  assert.ok(last.wins.some((line) => line.type === 'diagonal'));
});

test('blackout is detected when every square is daubed', () => {
  const card = createCard(sampleCells());
  assert.equal(isBlackout(card.marks), false);
  for (const number of card.cells.flat().filter(Boolean)) callNumber(card, number);
  assert.equal(isBlackout(card.marks), true);
  assert.equal(winningLines(card.marks).length, 12);
});

test('undo takes back the last call and its daub', () => {
  const card = createCard(sampleCells());
  callNumber(card, 1);
  callNumber(card, 16);
  assert.equal(undoLastCall(card), 16);
  assert.equal(card.marks[0][1], false);
  assert.equal(card.marks[0][0], true, 'earlier calls stay daubed');
  assert.deepEqual(card.called, [1]);
});

test('undo on an untouched card returns null', () => {
  const card = createCard(sampleCells());
  assert.equal(undoLastCall(card), null);
});

test('a new game clears the board but keeps the free space', () => {
  const card = createCard(sampleCells());
  callNumber(card, 1);
  resetGame(card);
  assert.deepEqual(card.called, []);
  assert.equal(card.marks[0][0], false);
  assert.equal(card.marks[2][2], true);
});
