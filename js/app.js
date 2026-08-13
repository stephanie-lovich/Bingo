/**
 * Screen flow and UI wiring.
 *
 * Cards list → Capture → Crop → Verify → Play
 */

import {
  COLUMNS, COLUMN_RANGES, MIN_NUMBER, MAX_NUMBER,
  createCard, emptyCells, isFreeSpace, validateCells,
  callNumber, undoLastCall, resetGame, winningLines, describeLine, letterForNumber,
} from './card.js';
import { parseCalls } from './parse.js';
import { warpToSquare, rotate90, downscale } from './geometry.js';
import { readCard } from './ocr.js';
import { Listener, isSupported as speechSupported } from './speech.js';
import { loadCards, upsertCard, deleteCard } from './storage.js';

const $ = (id) => document.getElementById(id);

/* ── Screen management ─────────────────────────────────────── */

const SCREENS = ['screen-cards', 'screen-capture', 'screen-crop', 'screen-verify', 'screen-play'];
const BACK_TO = {
  'screen-capture': 'screen-cards',
  'screen-crop': 'screen-capture',
  'screen-verify': 'screen-crop',
  'screen-play': 'screen-cards',
};

let currentScreen = 'screen-cards';

function showScreen(id) {
  currentScreen = id;
  for (const screen of SCREENS) $(screen).hidden = screen !== id;
  $('appbar-title').textContent = $(id).dataset.title;
  $('btn-back').hidden = !BACK_TO[id];
  window.scrollTo(0, 0);

  if (id !== 'screen-play') stopListening();
  if (id === 'screen-cards') renderCardList();
}

$('btn-back').addEventListener('click', () => {
  // A hand-typed card has no photo to go back to.
  if (currentScreen === 'screen-verify' && !photo) {
    showScreen('screen-cards');
    return;
  }
  // Leaving the crop screen means the photo is no longer wanted.
  if (currentScreen === 'screen-crop') photo = null;
  showScreen(BACK_TO[currentScreen] || 'screen-cards');
});

let toastTimer = null;
function toast(message) {
  const el = $('toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

/* ── Cards list ────────────────────────────────────────────── */

function renderCardList() {
  const cards = loadCards();
  const list = $('card-list');
  list.textContent = '';
  $('cards-empty').hidden = cards.length > 0;

  for (const card of cards) {
    const row = document.createElement('div');
    row.className = 'card-row';

    const mini = document.createElement('div');
    mini.className = 'mini';
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        const dot = document.createElement('i');
        if (card.marks?.[r]?.[c]) dot.className = 'on';
        mini.append(dot);
      }
    }

    const meta = document.createElement('div');
    meta.className = 'meta';
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = card.name;
    const sub = document.createElement('div');
    sub.className = 'sub';
    const marked = card.called?.length || 0;
    sub.textContent = marked ? `${marked} number${marked === 1 ? '' : 's'} called` : 'Ready to play';
    meta.append(name, sub);

    const play = document.createElement('button');
    play.className = 'primary';
    play.textContent = 'Play';
    play.addEventListener('click', () => openCard(card));

    const remove = document.createElement('button');
    remove.className = 'iconbtn';
    remove.setAttribute('aria-label', `Delete ${card.name}`);
    remove.textContent = '🗑';
    remove.addEventListener('click', () => {
      if (!confirm(`Delete ${card.name}?`)) return;
      deleteCard(card.id);
      renderCardList();
    });

    row.append(mini, meta, play, remove);
    list.append(row);
  }
}

/* ── Capture ───────────────────────────────────────────────── */

$('btn-new-photo').addEventListener('click', () => showScreen('screen-capture'));

$('btn-new-manual').addEventListener('click', () => {
  ocrCells = emptyCells();
  ocrConfidence = null;
  ocrCovered = null;
  showScreen('screen-verify');
  renderVerifyGrid();
});

for (const id of ['file-camera', 'file-library']) {
  $(id).addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) loadPhoto(file);
  });
}

let photo = null;      // canvas holding the (downscaled, rotated) photo
let corners = null;    // four [x, y] in photo pixels, clockwise from top-left
let viewScale = 1;

async function loadPhoto(file) {
  try {
    const bitmap = await fileToImage(file);
    photo = downscale(bitmap, 1400);
    resetCorners();
    showScreen('screen-crop');
    drawCrop();
  } catch {
    toast('That image could not be opened.');
  }
}

function fileToImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode failed')); };
    image.src = url;
  });
}

function resetCorners() {
  const w = photo.width;
  const h = photo.height;
  const ix = w * 0.12;
  const iy = h * 0.12;
  corners = [[ix, iy], [w - ix, iy], [w - ix, h - iy], [ix, h - iy]];
}

/* ── Crop screen ───────────────────────────────────────────── */

const cropCanvas = $('crop-canvas');
let dragIndex = -1;
let dragPoint = null;

function drawCrop() {
  if (!photo) return;

  const wrap = cropCanvas.parentElement;
  const maxWidth = wrap.clientWidth || window.innerWidth - 32;
  const maxHeight = Math.max(240, window.innerHeight * 0.52);
  viewScale = Math.min(maxWidth / photo.width, maxHeight / photo.height);

  const cssWidth = photo.width * viewScale;
  const cssHeight = photo.height * viewScale;
  const dpr = window.devicePixelRatio || 1;

  cropCanvas.style.width = `${cssWidth}px`;
  cropCanvas.style.height = `${cssHeight}px`;
  cropCanvas.width = Math.round(cssWidth * dpr);
  cropCanvas.height = Math.round(cssHeight * dpr);

  const ctx = cropCanvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);
  ctx.drawImage(photo, 0, 0, cssWidth, cssHeight);

  const view = corners.map(([x, y]) => [x * viewScale, y * viewScale]);

  // Dim everything outside the selection.
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,.45)';
  ctx.beginPath();
  ctx.rect(0, 0, cssWidth, cssHeight);
  ctx.moveTo(view[0][0], view[0][1]);
  for (let i = view.length - 1; i > 0; i--) ctx.lineTo(view[i][0], view[i][1]);
  ctx.closePath();
  ctx.fill('evenodd');
  ctx.restore();

  ctx.strokeStyle = '#ff4d7d';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(view[0][0], view[0][1]);
  for (let i = 1; i < 4; i++) ctx.lineTo(view[i][0], view[i][1]);
  ctx.closePath();
  ctx.stroke();

  // Cell guides, so it's obvious when the quad is lined up with the print.
  ctx.strokeStyle = 'rgba(255,255,255,.35)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 5; i++) {
    const t = i / 5;
    const top = lerp(view[0], view[1], t);
    const bottom = lerp(view[3], view[2], t);
    const left = lerp(view[0], view[3], t);
    const right = lerp(view[1], view[2], t);
    ctx.beginPath();
    ctx.moveTo(top[0], top[1]);
    ctx.lineTo(bottom[0], bottom[1]);
    ctx.moveTo(left[0], left[1]);
    ctx.lineTo(right[0], right[1]);
    ctx.stroke();
  }

  for (const [x, y] of view) {
    ctx.beginPath();
    ctx.arc(x, y, 11, 0, Math.PI * 2);
    ctx.fillStyle = '#ff4d7d';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
  }

  if (dragIndex >= 0 && dragPoint) drawLoupe(ctx, cssWidth);
}

function lerp(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** A zoomed circle so the fingertip isn't hiding the corner being placed. */
function drawLoupe(ctx, cssWidth) {
  const radius = 52;
  const zoom = 3;
  const onLeft = dragPoint[0] * viewScale > cssWidth / 2;
  const cx = onLeft ? radius + 12 : cssWidth - radius - 12;
  const cy = radius + 12;

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = '#000';
  ctx.fill();
  ctx.clip();
  ctx.drawImage(
    photo,
    dragPoint[0] - radius / zoom, dragPoint[1] - radius / zoom,
    (radius * 2) / zoom, (radius * 2) / zoom,
    cx - radius, cy - radius, radius * 2, radius * 2,
  );
  ctx.strokeStyle = '#ff4d7d';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - 14, cy); ctx.lineTo(cx + 14, cy);
  ctx.moveTo(cx, cy - 14); ctx.lineTo(cx, cy + 14);
  ctx.stroke();
  ctx.restore();

  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  ctx.stroke();
}

function pointerToImage(event) {
  const rect = cropCanvas.getBoundingClientRect();
  return [
    clamp((event.clientX - rect.left) / viewScale, 0, photo.width),
    clamp((event.clientY - rect.top) / viewScale, 0, photo.height),
  ];
}

function clamp(value, lo, hi) {
  return Math.min(hi, Math.max(lo, value));
}

cropCanvas.addEventListener('pointerdown', (event) => {
  if (!photo) return;
  const point = pointerToImage(event);
  const hitRadius = 34 / viewScale;

  let nearest = -1;
  let nearestDistance = Infinity;
  corners.forEach(([x, y], index) => {
    const distance = Math.hypot(x - point[0], y - point[1]);
    if (distance < nearestDistance) { nearestDistance = distance; nearest = index; }
  });

  if (nearestDistance > hitRadius) return;
  dragIndex = nearest;
  dragPoint = point;
  corners[dragIndex] = point;
  cropCanvas.setPointerCapture(event.pointerId);
  event.preventDefault();
  drawCrop();
});

cropCanvas.addEventListener('pointermove', (event) => {
  if (dragIndex < 0) return;
  dragPoint = pointerToImage(event);
  corners[dragIndex] = dragPoint;
  event.preventDefault();
  drawCrop();
});

for (const type of ['pointerup', 'pointercancel']) {
  cropCanvas.addEventListener(type, () => {
    if (dragIndex < 0) return;
    dragIndex = -1;
    dragPoint = null;
    drawCrop();
  });
}

window.addEventListener('resize', () => {
  if (currentScreen === 'screen-crop') drawCrop();
});

$('btn-rotate').addEventListener('click', () => {
  if (!photo) return;
  photo = rotate90(photo, 1);
  resetCorners();
  drawCrop();
});

$('btn-reset-corners').addEventListener('click', () => {
  if (!photo) return;
  resetCorners();
  drawCrop();
});

/* ── Scanning ──────────────────────────────────────────────── */

let ocrCells = emptyCells();
let ocrConfidence = null;
let ocrCovered = null;   // squares hidden under a chip when the photo was taken

$('btn-scan').addEventListener('click', async () => {
  if (!photo) return;

  const progress = $('ocr-progress');
  progress.hidden = false;
  $('btn-scan').disabled = true;
  setProgress(0, 25, 'Flattening the card…');

  try {
    const warped = warpToSquare(photo, corners, 900);
    // readCard turns the image itself if the card was held sideways, so what
    // comes back is already the right way up.
    const { cells, confidence, covered, turns } = await readCard(warped, setProgress);
    ocrCells = cells;
    ocrConfidence = confidence;
    ocrCovered = covered;

    const found = cells.flat().filter((v) => v !== null).length;
    const chips = covered.flat().filter(Boolean).length;

    if (turns) toast('Card was sideways — turned it the right way up.');
    else if (chips) toast(`${chips} square${chips === 1 ? '' : 's'} hidden under chips — tap to fill in.`);
    else toast(found >= 20
      ? `Read ${found} of 24 numbers. Check them over.`
      : `Only read ${found} numbers — fill in the rest by tapping.`);

    showScreen('screen-verify');
    renderVerifyGrid();
  } catch (error) {
    console.error(error);
    toast(error.message || 'The scan failed. You can type the card in instead.');
    ocrCells = emptyCells();
    ocrConfidence = null;
    ocrCovered = null;
    showScreen('screen-verify');
    renderVerifyGrid();
  } finally {
    progress.hidden = true;
    $('btn-scan').disabled = false;
  }
});

function setProgress(done, total, note) {
  $('ocr-fill').style.width = `${Math.round((done / total) * 100)}%`;
  $('ocr-status').textContent = note;
}

/* ── Verify ────────────────────────────────────────────────── */

function renderVerifyGrid() {
  const grid = $('verify-grid');
  grid.textContent = '';

  $('verify-hint').textContent = ocrConfidence
    ? 'Tap any square to fix it. Squares the scan wasn\'t sure about are outlined.'
    : 'Tap each square and type the number printed on your card.';

  const issues = validateCells(ocrCells);
  // An empty square is just work still to do; a clash is an actual mistake.
  const blanks = issues.filter((i) => /is empty/.test(i.message));
  const conflicts = issues.filter((i) => !/is empty/.test(i.message));
  const flagged = new Set(conflicts.map((i) => `${i.row},${i.col}`));

  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      const cell = document.createElement('button');
      cell.className = 'cell';

      if (isFreeSpace(row, col)) {
        cell.classList.add('free');
        cell.textContent = 'FREE';
        cell.disabled = true;
      } else {
        const value = ocrCells[row][col];
        const isCovered = Boolean(ocrCovered?.[row][col]);
        cell.textContent = value === null ? (isCovered ? '⬤' : '·') : String(value);
        if (flagged.has(`${row},${col}`)) cell.classList.add('bad');
        else if (isCovered && value === null) cell.classList.add('chip');
        else if (value === null) cell.classList.add('blank');
        else if (ocrConfidence && ocrConfidence[row][col] < 70) cell.classList.add('unsure');

        cell.addEventListener('click', async () => {
          const next = await askForNumber(ocrCells[row][col], COLUMNS[col]);
          if (next === undefined) return;
          ocrCells[row][col] = next;
          if (ocrConfidence) ocrConfidence[row][col] = 100;
          renderVerifyGrid();
        });
      }
      grid.append(cell);
    }
  }

  const list = $('verify-issues');
  list.textContent = '';

  for (const issue of conflicts) {
    const li = document.createElement('li');
    li.textContent = issue.message;
    list.append(li);
  }

  // One line of encouragement beats twenty-four identical complaints.
  if (blanks.length) {
    const chips = blanks.filter((i) => ocrCovered?.[i.row][i.col]).length;
    const li = document.createElement('li');
    li.className = 'todo';

    if (blanks.length === 24) {
      li.textContent = 'Tap each square to type in your card.';
    } else if (chips === blanks.length) {
      li.textContent = `${chips} square${chips === 1 ? '' : 's'} covered by a chip — ` +
        'tap to type the number. They\'ll start daubed.';
    } else {
      li.textContent = `${blanks.length} square${blanks.length === 1 ? '' : 's'} still to fill in.`;
    }
    list.append(li);
  }

  $('btn-save-card').disabled = issues.length > 0;
}

$('btn-rescan').addEventListener('click', () => showScreen('screen-capture'));

$('btn-save-card').addEventListener('click', () => {
  const issues = validateCells(ocrCells);
  if (issues.length) { toast('Fix the highlighted squares first.'); return; }

  const count = loadCards().length + 1;
  const card = createCard(ocrCells, `Card ${count}`);

  // Chips on the card when it was photographed are daubs already made.
  let carried = 0;
  if (ocrCovered) {
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 5; col++) {
        if (!ocrCovered[row][col] || isFreeSpace(row, col)) continue;
        const value = card.cells[row][col];
        if (value === null) continue;
        card.marks[row][col] = true;
        card.called.push(value);
        carried++;
      }
    }
  }

  upsertCard(card);
  photo = null;
  openCard(card);
  if (carried) toast(`Started with ${carried} square${carried === 1 ? '' : 's'} daubed from your chips.`);
});

/* ── Number pad ────────────────────────────────────────────── */

const padDialog = $('pad-dialog');
let padResolve = null;
let padValue = '';

function askForNumber(current, letter) {
  padValue = current === null || current === undefined ? '' : String(current);
  const [lo, hi] = COLUMN_RANGES[letter] || [MIN_NUMBER, MAX_NUMBER];
  $('pad-title').textContent = `${letter} column`;
  $('pad-range').textContent = `${letter} numbers run ${lo} to ${hi}`;
  renderPad();
  padDialog.showModal();

  return new Promise((resolve) => { padResolve = resolve; });
}

function renderPad() {
  $('pad-value').textContent = padValue === '' ? '—' : padValue;
}

padDialog.addEventListener('click', (event) => {
  const key = event.target.dataset?.k;
  if (!key) return;

  if (key === 'del') padValue = padValue.slice(0, -1);
  else if (key === 'clear') padValue = '';
  else if (padValue.length < 2) padValue = (padValue + key).replace(/^0+(?=\d)/, '');

  renderPad();
});

$('pad-cancel').addEventListener('click', () => {
  padDialog.close();
  padResolve?.(undefined);
  padResolve = null;
});

$('pad-ok').addEventListener('click', () => {
  padDialog.close();
  padResolve?.(padValue === '' ? null : parseInt(padValue, 10));
  padResolve = null;
});

padDialog.addEventListener('cancel', () => {
  padResolve?.(undefined);
  padResolve = null;
});

/* ── Play ──────────────────────────────────────────────────── */

let activeCard = null;
let announcedWins = 0;

function openCard(card) {
  activeCard = card;
  announcedWins = winningLines(card.marks).length;
  showScreen('screen-play');
  $('appbar-title').textContent = card.name;
  renderPlay();
}

function renderPlay(justHit = []) {
  const grid = $('play-grid');
  grid.textContent = '';

  const wins = winningLines(activeCard.marks);
  const winning = new Set();
  for (const line of wins) for (const [r, c] of line.cells) winning.add(`${r},${c}`);
  const fresh = new Set(justHit.map(([r, c]) => `${r},${c}`));

  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      const cell = document.createElement('button');
      cell.className = 'cell';
      const value = activeCard.cells[row][col];

      if (isFreeSpace(row, col)) {
        cell.classList.add('free');
        cell.textContent = 'FREE';
      } else {
        cell.textContent = value === null ? '·' : String(value);
      }

      if (activeCard.marks[row][col]) cell.classList.add('marked');
      if (winning.has(`${row},${col}`)) cell.classList.add('win');
      if (fresh.has(`${row},${col}`)) cell.classList.add('just');

      cell.addEventListener('click', () => toggleCell(row, col));
      grid.append(cell);
    }
  }

  $('called-count').textContent = String(activeCard.called.length);
  const list = $('called-list');
  list.textContent = '';
  const onCard = new Set(activeCard.cells.flat().filter((v) => v !== null));
  for (const number of [...activeCard.called].reverse()) {
    const chip = document.createElement('span');
    chip.className = onCard.has(number) ? 'chip hit' : 'chip';
    chip.textContent = `${letterForNumber(number)}${number}`;
    list.append(chip);
  }

  const banner = $('win-banner');
  if (wins.length) {
    banner.hidden = false;
    banner.textContent = `BINGO — ${wins.map(describeLine).join(', ')}`;
  } else {
    banner.hidden = true;
  }

  persist();
}

/** Manual daubing, for a call the mic missed or a mis-heard number. */
function toggleCell(row, col) {
  if (isFreeSpace(row, col)) return;
  const value = activeCard.cells[row][col];
  const nowMarked = !activeCard.marks[row][col];
  activeCard.marks[row][col] = nowMarked;

  if (nowMarked && value !== null && !activeCard.called.includes(value)) {
    activeCard.called.push(value);
  } else if (!nowMarked && value !== null) {
    activeCard.called = activeCard.called.filter((n) => n !== value);
  }

  const wins = winningLines(activeCard.marks);
  renderPlay(nowMarked ? [[row, col]] : []);
  if (wins.length > announcedWins) celebrate(wins);
  announcedWins = wins.length;
}

function persist() {
  if (activeCard) upsertCard(activeCard);
}

/** Accepts a called number from any source and updates the board. */
function acceptCall(number, { quiet = false } = {}) {
  const result = callNumber(activeCard, number);

  if (!result.accepted) {
    if (!quiet && result.duplicate) toast(`${number} was already called.`);
    return result;
  }

  renderPlay(result.hits);

  if (result.wins.length) {
    celebrate(result.wins);
    announcedWins += result.wins.length;
  } else if (result.hits.length) {
    buzz(40);
  }

  return result;
}

$('btn-manual-add').addEventListener('click', () => {
  const input = $('manual-number');
  const number = parseInt(input.value, 10);
  if (!Number.isInteger(number) || number < MIN_NUMBER || number > MAX_NUMBER) {
    toast(`Enter a number from ${MIN_NUMBER} to ${MAX_NUMBER}.`);
    return;
  }
  acceptCall(number);
  input.value = '';
});

$('manual-number').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') $('btn-manual-add').click();
});

$('btn-undo').addEventListener('click', () => {
  const number = undoLastCall(activeCard);
  if (number === null) { toast('Nothing to undo.'); return; }
  announcedWins = winningLines(activeCard.marks).length;
  renderPlay();
  toast(`Took back ${number}.`);
});

$('btn-new-game').addEventListener('click', () => {
  if (!confirm('Clear all the daubs and start a new game with this card?')) return;
  resetGame(activeCard);
  announcedWins = 0;
  renderPlay();
});

/* ── Listening ─────────────────────────────────────────────── */

const listener = new Listener({
  onInterim: (text) => { $('heard').textContent = `“${text}”`; },
  onFinal: handleTranscript,
  onState: (listening) => {
    const button = $('btn-listen');
    button.setAttribute('aria-pressed', String(listening));
    $('listen-label').textContent = listening ? 'Listening — tap to stop' : 'Start listening';
    if (listening) requestWakeLock();
    else releaseWakeLock();
  },
  onError: (message) => toast(message),
});

function handleTranscript(text) {
  $('heard').textContent = `“${text.trim()}”`;
  if (!activeCard) return;

  const onCard = new Set(activeCard.cells.flat().filter((v) => v !== null));
  const calls = parseCalls(text, { onCard });
  if (!calls.length) return;

  const marked = [];
  for (const call of calls) {
    const result = acceptCall(call.number, { quiet: true });
    if (result.accepted && result.hits.length) marked.push(call.number);
  }

  if (marked.length) {
    $('heard').textContent = `Daubed ${marked.map((n) => `${letterForNumber(n)}${n}`).join(', ')}`;
  }
}

$('btn-listen').addEventListener('click', () => {
  if (listener.listening) listener.stop();
  else listener.start();
});

function stopListening() {
  if (listener.listening) listener.stop();
}

let wakeLock = null;
async function requestWakeLock() {
  try {
    wakeLock = await navigator.wakeLock?.request('screen');
  } catch { /* not supported, or denied while backgrounded */ }
}
function releaseWakeLock() {
  try { wakeLock?.release(); } catch { /* already gone */ }
  wakeLock = null;
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && listener.listening && !wakeLock) requestWakeLock();
});

/* ── Feedback ──────────────────────────────────────────────── */

function buzz(ms) {
  try { navigator.vibrate?.(ms); } catch { /* unsupported */ }
}

let audioContext = null;
function celebrate(wins) {
  buzz([80, 60, 80, 60, 200]);
  toast(`BINGO on ${wins.map(describeLine).join(' and ')}!`);

  try {
    audioContext = audioContext || new (window.AudioContext || window.webkitAudioContext)();
    if (audioContext.state === 'suspended') audioContext.resume();

    const now = audioContext.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((frequency, index) => {
      const osc = audioContext.createOscillator();
      const gain = audioContext.createGain();
      osc.type = 'triangle';
      osc.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, now + index * 0.13);
      gain.gain.exponentialRampToValueAtTime(0.25, now + index * 0.13 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + index * 0.13 + 0.3);
      osc.connect(gain).connect(audioContext.destination);
      osc.start(now + index * 0.13);
      osc.stop(now + index * 0.13 + 0.32);
    });
  } catch { /* audio blocked until a gesture — the toast still fires */ }
}

/* ── Help ──────────────────────────────────────────────────── */

$('btn-help').addEventListener('click', () => {
  $('help-support').textContent = speechSupported()
    ? 'Listening is supported in this browser.'
    : 'This browser can\'t listen for speech — try Chrome on Android or Safari on iOS. You can still tap or type numbers in.';
  $('help-dialog').showModal();
});

/* ── Boot ──────────────────────────────────────────────────── */

renderCardList();
showScreen('screen-cards');

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline support is optional */ });
  });
}
