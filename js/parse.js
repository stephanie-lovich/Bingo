/**
 * Turns a speech-recognition transcript into called bingo numbers.
 *
 * Real callers say the same number half a dozen ways:
 *   "B 12" · "b twelve" · "under the O, sixty-eight" · "O, six eight" · "47"
 * and the recogniser mishears small words constantly ("for" for "four",
 * "ate" for "eight"). This module normalises all of that down to integers.
 */

import { MIN_NUMBER, MAX_NUMBER, rangeForLetter } from './card.js';

const ONES = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19,
};

const TENS = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70,
  eighty: 80, ninety: 90,
};

/** Things the recogniser hands back instead of the word that was said. */
const HOMOPHONES = {
  won: 'one', wun: 'one', juan: 'one',
  to: 'two', too: 'two', tu: 'two', tue: 'two',
  tree: 'three', free: 'three', thee: 'three',
  for: 'four', fore: 'four', foure: 'four',
  fife: 'five',
  sicks: 'six', sics: 'six', sax: 'six',
  seven: 'seven',
  ate: 'eight', ait: 'eight',
  nein: 'nine', niner: 'nine',
  tin: 'ten', tenn: 'ten',
  elven: 'eleven', eleve: 'eleven',
  twelfe: 'twelve', twelth: 'twelve',
  fourty: 'forty', fourteen: 'fourteen',
  thirtee: 'thirty',
};

/** Tokens that name a column. */
const LETTERS = {
  b: 'B', bee: 'B', be: 'B', bea: 'B', bi: 'B',
  i: 'I', eye: 'I', aye: 'I', ai: 'I',
  n: 'N', en: 'N', in: 'N', an: 'N', ehn: 'N',
  g: 'G', gee: 'G', jee: 'G', ji: 'G', je: 'G',
  o: 'O', oh: 'O', owe: 'O', ohh: 'O',
};

/** Words that carry no information and shouldn't break up a call. */
const FILLER = new Set([
  'under', 'the', 'letter', 'is', 'it', 'its', "it's", 'a', 'as', 'at',
  'number', 'next', 'up', 'now', 'we', 'have', 'got', 'call', 'called',
  'calling', 'ball', 'and', 'ok', 'okay', 'alright', 'right', 'here',
  'comes', 'come', 'that', 'this', 'one-', 'um', 'uh', 'er', 'well',
  'your', 'you', 'all', 'players', 'folks', 'everyone', 'please',
]);

/**
 * Splits a raw transcript into lowercase tokens, separating digits from
 * letters so "b12" becomes ["b", "12"].
 */
export function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[-–—_/]/g, ' ')
    .replace(/[^a-z0-9\s']/g, ' ')
    .replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/([a-z])(\d)/g, '$1 $2')
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Typed token stream: {kind:'letter', value:'B'} or {kind:'number', value:12}.
 * Unknown words become {kind:'break'} so they can't glue two calls together.
 */
export function typeTokens(tokens) {
  const out = [];

  for (let i = 0; i < tokens.length; i++) {
    let token = tokens[i];

    if (FILLER.has(token)) continue;
    if (token === 'bingo') { out.push({ kind: 'break' }); continue; }

    token = HOMOPHONES[token] || token;

    if (/^\d+$/.test(token)) {
      out.push({ kind: 'number', value: parseInt(token, 10) });
      continue;
    }

    if (token in TENS) {
      let value = TENS[token];
      const next = HOMOPHONES[tokens[i + 1]] || tokens[i + 1];
      // "sixty five" is one number; "sixty, five" from the recogniser looks
      // identical, and the combined reading is nearly always what was meant.
      if (next in ONES && ONES[next] >= 1 && ONES[next] <= 9) {
        value += ONES[next];
        i++;
      }
      out.push({ kind: 'number', value });
      continue;
    }

    if (token in ONES) {
      out.push({ kind: 'number', value: ONES[token] });
      continue;
    }

    if (token in LETTERS) {
      out.push({ kind: 'letter', value: LETTERS[token] });
      continue;
    }

    out.push({ kind: 'break' });
  }

  return out;
}

function inRange(value) {
  return Number.isInteger(value) && value >= MIN_NUMBER && value <= MAX_NUMBER;
}

/**
 * Ranks one possible reading of the token stream.
 *
 * Two signals decide between "O six eight" meaning 6-then-8 versus 68:
 * whether the reading fits the called letter's column, and whether it's a
 * number actually printed on the player's card.
 */
function score(value, { letter, onCard, isPair }) {
  if (!inRange(value)) return -Infinity;

  let points = 0;

  if (letter) {
    const range = rangeForLetter(letter);
    points += range && value >= range[0] && value <= range[1] ? 4 : -3;
  }

  if (onCard && onCard.has(value)) points += 2;

  if (letter) {
    // A caller announces one letter per ball, so two digits after a letter are
    // two halves of one number: "B one two" is 12, not 1 and then 2.
    if (isPair) points += 1;
  } else if (!isPair) {
    // With no letter to go on, keep the literal reading: a bare "six five"
    // stays 6 and 5 unless the card argues for 65.
    points += 0.5;
  }

  return points;
}

/**
 * Extracts every number called in a transcript.
 *
 * @param {string} text        transcript from the recogniser
 * @param {object} [options]
 * @param {Set<number>} [options.onCard] numbers printed on the card, used to
 *        disambiguate readings like "six five"
 * @returns {Array<{number:number, letter:(string|null), pair:boolean}>}
 */
export function parseCalls(text, options = {}) {
  const { onCard = null } = options;
  const typed = typeTokens(tokenize(text));
  const calls = [];

  let letter = null;
  let i = 0;

  while (i < typed.length) {
    const token = typed[i];

    if (token.kind === 'break') { letter = null; i++; continue; }
    if (token.kind === 'letter') { letter = token.value; i++; continue; }

    const first = token.value;
    const second = typed[i + 1]?.kind === 'number' ? typed[i + 1].value : null;

    const candidates = [{ value: first, consume: 1, isPair: false }];

    // "six eight" can be a single 68 when both halves are single digits.
    if (first >= 1 && first <= 9 && second !== null && second >= 0 && second <= 9) {
      candidates.push({ value: first * 10 + second, consume: 2, isPair: true });
    }

    let best = null;
    let bestScore = -Infinity;
    for (const candidate of candidates) {
      const points = score(candidate.value, { letter, onCard, isPair: candidate.isPair });
      if (points > bestScore) { bestScore = points; best = candidate; }
    }

    if (best && bestScore > -Infinity) {
      calls.push({ number: best.value, letter, pair: best.isPair });
      i += best.consume;
    } else {
      i += 1;
    }

    // A letter applies to the number right after it, not to everything that follows.
    letter = null;
  }

  return calls;
}
