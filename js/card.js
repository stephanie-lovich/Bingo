/**
 * Bingo card model: layout, validation, daubing and win detection.
 *
 * Cells are stored row-major: cells[row][col], row 0 at the top,
 * col 0..4 == B I N G O. The centre square (2,2) is the free space and
 * is stored as null.
 */

export const COLUMNS = ['B', 'I', 'N', 'G', 'O'];

/** Inclusive number range printed under each letter on a 75-ball card. */
export const COLUMN_RANGES = {
  B: [1, 15],
  I: [16, 30],
  N: [31, 45],
  G: [46, 60],
  O: [61, 75],
};

export const FREE_ROW = 2;
export const FREE_COL = 2;

export const MIN_NUMBER = 1;
export const MAX_NUMBER = 75;

/** The column index (0..4) a number belongs in, or -1 if out of range. */
export function columnIndexForNumber(n) {
  if (!Number.isInteger(n) || n < MIN_NUMBER || n > MAX_NUMBER) return -1;
  return Math.floor((n - 1) / 15);
}

/** The letter a number is called under, or null if out of range. */
export function letterForNumber(n) {
  const i = columnIndexForNumber(n);
  return i === -1 ? null : COLUMNS[i];
}

/** Inclusive [lo, hi] for a letter, or null if not a bingo letter. */
export function rangeForLetter(letter) {
  return COLUMN_RANGES[String(letter || '').toUpperCase()] || null;
}

export function isFreeSpace(row, col) {
  return row === FREE_ROW && col === FREE_COL;
}

/** A 5x5 grid of nulls with the free space already in place. */
export function emptyCells() {
  return Array.from({ length: 5 }, () => Array(5).fill(null));
}

/** A fresh mark grid — only the free space starts daubed. */
export function newMarks() {
  const marks = Array.from({ length: 5 }, () => Array(5).fill(false));
  marks[FREE_ROW][FREE_COL] = true;
  return marks;
}

let idCounter = 0;
function makeId() {
  return `card-${Date.now().toString(36)}-${(idCounter++).toString(36)}`;
}

export function createCard(cells, name) {
  return {
    id: makeId(),
    name: name || 'Card',
    createdAt: Date.now(),
    cells: cells.map((row) => row.slice()),
    marks: newMarks(),
    called: [],
  };
}

/**
 * Everything wrong with a grid, as a list of human-readable problems.
 * Each issue carries the coordinates so the UI can highlight the square.
 */
export function validateCells(cells) {
  const issues = [];
  const seen = new Map();

  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      const value = cells[row]?.[col];

      if (isFreeSpace(row, col)) continue;

      if (value === null || value === undefined || value === '') {
        issues.push({ row, col, message: `${COLUMNS[col]} column, row ${row + 1} is empty.` });
        continue;
      }

      if (!Number.isInteger(value)) {
        issues.push({ row, col, message: `${COLUMNS[col]} column, row ${row + 1} isn't a whole number.` });
        continue;
      }

      const [lo, hi] = COLUMN_RANGES[COLUMNS[col]];
      if (value < lo || value > hi) {
        issues.push({
          row, col,
          message: `${value} can't be in the ${COLUMNS[col]} column (${COLUMNS[col]} is ${lo}–${hi}).`,
        });
      }

      if (seen.has(value)) {
        issues.push({ row, col, message: `${value} appears twice on the card.` });
      } else {
        seen.set(value, [row, col]);
      }
    }
  }
  return issues;
}

/** All 12 possible winning lines as lists of [row, col]. */
export function allLines() {
  const lines = [];
  for (let row = 0; row < 5; row++) {
    lines.push({ type: 'row', index: row, cells: Array.from({ length: 5 }, (_, col) => [row, col]) });
  }
  for (let col = 0; col < 5; col++) {
    lines.push({ type: 'column', index: col, cells: Array.from({ length: 5 }, (_, row) => [row, col]) });
  }
  lines.push({ type: 'diagonal', index: 0, cells: [[0, 0], [1, 1], [2, 2], [3, 3], [4, 4]] });
  lines.push({ type: 'diagonal', index: 1, cells: [[0, 4], [1, 3], [2, 2], [3, 1], [4, 0]] });
  return lines;
}

/** How many numbers sit in a column whose printed range they could belong to. */
export function orientationScore(cells) {
  let score = 0;
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      const value = cells[row]?.[col];
      if (!Number.isInteger(value)) continue;
      const [lo, hi] = COLUMN_RANGES[COLUMNS[col]];
      if (value >= lo && value <= hi) score++;
    }
  }
  return score;
}

/** Stable identity for a line, so two snapshots can be compared. */
function lineKey(line) {
  return `${line.type}:${line.index}`;
}

/** Lines that are fully daubed right now. */
export function winningLines(marks) {
  return allLines().filter((line) => line.cells.every(([row, col]) => marks[row][col]));
}

export function isBlackout(marks) {
  return marks.every((row) => row.every(Boolean));
}

export function describeLine(line) {
  if (line.type === 'row') return `row ${line.index + 1}`;
  if (line.type === 'column') return `the ${COLUMNS[line.index]} column`;
  return line.index === 0 ? 'the top-left diagonal' : 'the top-right diagonal';
}

/**
 * Daub every square holding `number`.
 * Returns the positions that changed from undaubed to daubed.
 */
export function markNumber(card, number) {
  const hits = [];
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      if (card.cells[row][col] === number && !card.marks[row][col]) {
        card.marks[row][col] = true;
        hits.push([row, col]);
      }
    }
  }
  return hits;
}

/**
 * Record a called number and daub it.
 * Returns { accepted, duplicate, hits, wins, blackout }.
 * A number already called is reported back as a duplicate and changes nothing,
 * since a number is only ever drawn once per game.
 */
export function callNumber(card, number) {
  const result = { accepted: false, duplicate: false, hits: [], wins: [], blackout: false, number };

  if (!Number.isInteger(number) || number < MIN_NUMBER || number > MAX_NUMBER) return result;

  if (card.called.includes(number)) {
    result.duplicate = true;
    return result;
  }

  // Compare lines by identity, not by count: a column can complete while an
  // earlier-listed row is already won, and the new line must still be named
  // correctly.
  const before = new Set(winningLines(card.marks).map(lineKey));
  card.called.push(number);
  result.accepted = true;
  result.hits = markNumber(card, number);

  result.wins = winningLines(card.marks).filter((line) => !before.has(lineKey(line)));
  result.blackout = isBlackout(card.marks);
  return result;
}

/** Undo the most recent call, re-deriving marks from what's left. */
export function undoLastCall(card) {
  const number = card.called.pop();
  if (number === undefined) return null;
  card.marks = newMarks();
  for (const n of card.called) markNumber(card, n);
  return number;
}

export function resetGame(card) {
  card.called = [];
  card.marks = newMarks();
}
