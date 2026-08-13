/**
 * Saved cards, kept in localStorage so a scanned card survives a reload
 * (and a game survives the phone locking mid-session).
 */

import { newMarks } from './card.js';

const KEY = 'bingo.cards.v1';

function safeParse(raw) {
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

/** Fills in anything a card saved by an older build might be missing. */
function hydrate(card) {
  return {
    id: String(card.id),
    name: card.name || 'Card',
    createdAt: card.createdAt || Date.now(),
    cells: Array.isArray(card.cells) ? card.cells : [],
    marks: Array.isArray(card.marks) && card.marks.length === 5 ? card.marks : newMarks(),
    called: Array.isArray(card.called) ? card.called : [],
  };
}

export function loadCards() {
  try {
    return safeParse(localStorage.getItem(KEY)).map(hydrate);
  } catch {
    return [];
  }
}

export function saveCards(cards) {
  try {
    localStorage.setItem(KEY, JSON.stringify(cards));
    return true;
  } catch {
    return false; // private mode, or the quota is full
  }
}

export function upsertCard(card) {
  const cards = loadCards();
  const index = cards.findIndex((c) => c.id === card.id);
  if (index === -1) cards.push(card);
  else cards[index] = card;
  saveCards(cards);
  return cards;
}

export function deleteCard(id) {
  const cards = loadCards().filter((c) => c.id !== id);
  saveCards(cards);
  return cards;
}
