import test from 'node:test';
import assert from 'node:assert/strict';

import { parseCalls, tokenize, typeTokens } from '../js/parse.js';

const numbers = (text, options) => parseCalls(text, options).map((call) => call.number);

test('tokenize splits digits away from letters', () => {
  assert.deepEqual(tokenize('B12'), ['b', '12']);
  assert.deepEqual(tokenize('  O-68!  '), ['o', '68']);
});

test('typeTokens joins tens and ones into one number', () => {
  assert.deepEqual(typeTokens(['sixty', 'five']), [{ kind: 'number', value: 65 }]);
  assert.deepEqual(typeTokens(['forty', 'seven']), [{ kind: 'number', value: 47 }]);
  assert.deepEqual(typeTokens(['sixty']), [{ kind: 'number', value: 60 }]);
});

test('reads the plain letter-and-number forms', () => {
  assert.deepEqual(numbers('B 12'), [12]);
  assert.deepEqual(numbers('b12'), [12]);
  assert.deepEqual(numbers('bee twelve'), [12]);
  assert.deepEqual(numbers('N 31'), [31]);
  assert.deepEqual(numbers('G sixty'), [60]);
});

test('reads conversational calls', () => {
  assert.deepEqual(numbers('under the O, sixty-eight'), [68]);
  assert.deepEqual(numbers("okay folks, next up it's I twenty-two"), [22]);
  assert.deepEqual(numbers('and the number is G fifty-one'), [51]);
});

test('a bare number with no letter still counts', () => {
  assert.deepEqual(numbers('forty seven'), [47]);
  assert.deepEqual(numbers('75'), [75]);
});

test('the letter disambiguates digit-by-digit calls', () => {
  // 6 is not an O number, so "O six eight" has to mean 68.
  assert.deepEqual(numbers('O six eight'), [68]);
  assert.deepEqual(numbers('G five two'), [52]);
  // B 1-15, so "B one two" is 12 rather than 1 then 2.
  assert.deepEqual(numbers('B one two'), [12]);
});

test('the card breaks ties when no letter is given', () => {
  const onCard = new Set([65, 12, 40]);
  assert.deepEqual(numbers('six five', { onCard }), [65]);
  // Without the card there is nothing to argue for the combined reading.
  assert.deepEqual(numbers('six five'), [6, 5]);
});

test('a single square is preferred when it is the one on the card', () => {
  const onCard = new Set([6, 5]);
  assert.deepEqual(numbers('six five', { onCard }), [6, 5]);
});

test('handles several calls in one breath', () => {
  assert.deepEqual(numbers('B 7, I 20, and O 70'), [7, 20, 70]);
});

test('recovers from common mishearings', () => {
  assert.deepEqual(numbers('B for'), [4]);
  assert.deepEqual(numbers('N thirty ate'), [38]);
  assert.deepEqual(numbers('I twenty to'), [22]);
  assert.deepEqual(numbers('B free'), [3]);
});

test('drops numbers outside 1-75', () => {
  assert.deepEqual(numbers('99'), []);
  assert.deepEqual(numbers('B 0'), []);
  assert.deepEqual(numbers('one hundred'), [1]); // "hundred" is not a bingo word
});

test('ignores chatter with no numbers in it', () => {
  assert.deepEqual(numbers('good luck everyone'), []);
  assert.deepEqual(numbers(''), []);
  assert.deepEqual(numbers('bingo!'), []);
});

test('a letter only applies to the number right after it', () => {
  // The G must not drag the following 20 into the G column.
  assert.deepEqual(numbers('G 50. 20.'), [50, 20]);
});

test('reports the letter that was heard', () => {
  const [call] = parseCalls('under the O sixty-eight');
  assert.equal(call.letter, 'O');
  assert.equal(call.number, 68);
});
