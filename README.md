# Bingo Caller

Photograph a paper bingo card, then let your phone listen to the caller and daub
the card for you.

It's a plain static web app — no build step, no accounts, no server. Open it in
your phone's browser, add it to your home screen, and it behaves like an app.

## How it works

1. **Scan the card.** Take a photo, drag four dots onto the corners of the 5×5
   block of numbers, and the app flattens the photo and reads the 25 squares.
2. **Check the numbers.** Anything the scan was unsure of is outlined; tap a
   square to correct it. A number in the wrong column or printed twice is
   flagged, and the card can't be saved until it makes sense.
3. **Play.** Tap *Start listening*. The app picks called numbers out of the
   caller's speech, daubs the matching squares, and announces BINGO when a line
   completes.

Missed a call? Tap the square, or type the number in. Nothing depends on the
microphone working.

### What the scanner copes with

Shop-bought cards aren't black print on white paper, so the scanner is built
around what they actually look like:

- **Coloured print.** Cards come in orange, blue, red, purple and green. A pixel
  counts as ink when it's dark *or* saturated, whichever is stronger, since
  paper is the one thing that's both bright and colourless. Plain brightness
  would barely separate mid-orange from white.
- **Cards held sideways.** A sideways card has sideways digits, which the OCR
  engine can't read at all — so the image itself is turned, not the result. The
  first pass is scored against the ranges printed under B I N G O; if it comes
  back as nonsense, the other three ways up are probed using the G and O columns
  (a misread single digit can't land in 46–75 by accident) and the best one is
  read again. An upright card pays nothing for this.
- **Chips already on the board.** A square blotted out by a plastic chip can't
  be read, so instead of inventing a number the app marks it as covered and asks
  you to type it in — then starts the game with those squares daubed, because
  the chips are daubs you'd already made.

### What the listener understands

Callers say the same number half a dozen ways, so the parser handles:

| Spoken | Read as |
| --- | --- |
| "B 12", "b12", "bee twelve" | 12 |
| "under the O, sixty-eight" | 68 |
| "O, six eight" | 68 |
| "forty-seven" | 47 |
| "N thirty ate" (misheard "eight") | 38 |

Two signals settle the ambiguous cases. The letter narrows the range — "O six
eight" can't be 6, because O only covers 61–75, so it must be 68. And when
there's no letter, the numbers actually printed on your card break the tie:
"six five" becomes 65 if 65 is on the card and 6 isn't.

Numbers outside 1–75 are dropped, and a number already called is ignored, since
a ball is only drawn once per game.

## Running it

```sh
npm start          # serves on http://localhost:8080
```

To use it on your phone, it needs to be served over **HTTPS** — browsers only
grant camera and microphone access to secure origins (`localhost` is exempt, so
desktop testing works without it). The easiest route is GitHub Pages: push this
repo, then turn on Pages for the branch in *Settings → Pages*. Any static host
works.

## Browser support

| | Scanning | Listening |
| --- | --- | --- |
| Chrome, Android | yes | yes, runs continuously |
| Safari, iOS 14.5+ | yes | yes, but it stops after each utterance — the app restarts it automatically |
| Desktop Chrome / Edge | yes | yes |
| Firefox | yes | no speech recognition; tap or type numbers instead |

Speech recognition is the browser's, not the app's. On both iOS and Android it
sends audio to the platform's servers, so listening needs a connection. Scanning
and daubing work offline.

Two caveats worth knowing:

- **Keep the screen on and the app in front.** The mic stops when the page is
  backgrounded or the phone locks. The app takes a screen wake lock while
  listening, where the browser supports it.
- Scanning needs WebAssembly SIMD, which means iOS 16.4+ or Chrome 91+. On
  anything older, type the card in by hand.

## Layout

```
index.html            screens: cards, capture, crop, verify, play
styles.css
js/card.js            card model, validation, daubing, win detection
js/parse.js           transcript → called numbers
js/speech.js          Web Speech API wrapper with auto-restart
js/geometry.js        homography solve + perspective warp
js/ocr.js             cell segmentation, clean-up, Tesseract
js/storage.js         saved cards in localStorage
js/app.js             screen flow and UI wiring
vendor/               Tesseract engine and English model (see below)
tools/make-icons.py   regenerates the PWA icons
tools/vendor-ocr.sh   refetches vendor/
test/fixtures.mjs     synthetic cards: colours, rotations, chips
test/driver.mjs       shared browser driving for the scan flow
test/scan-cards.mjs   scan accuracy across card variants
test/e2e.mjs          browser run of the whole flow
```

## Tests

```sh
npm test                  # 37 unit tests: parsing, card rules, homography
node test/e2e.mjs         # browser run: scan a card, then play a game
node test/scan-cards.mjs  # scan accuracy across colours, rotations, chips
```

Both browser runs need `npm start` in another terminal, plus Playwright's
Chromium:

```sh
npm install playwright && npx playwright install chromium
```

`test/fixtures.mjs` renders synthetic cards modelled on real ones — coloured
print on white squares, a coloured border with the BINGO header reversed out of
it, and translucent chips on the squares already daubed. `scan-cards.mjs` pushes
nine variants through the real scan flow:

```
  100%  25/25  orange print, flat
  100%  25/25  blue print, flat
  100%  25/25  red print, flat
  100%  25/25  purple print, flat
  100%  25/25  green print, flat
  100%  25/25  orange, sideways (90° left)
  100%  25/25  blue, sideways (90° right)
  100%  20/20  orange, chips on 5 squares      chips 5/5
  100%  20/20  red, sideways + angled + chips  chips 5/5
```

Squares under a chip are excluded from the score — they're unreadable by
definition — and counted separately as chips detected. Synthetic cards are
cleaner than a real phone photo, so treat these as a floor, not a promise: the
verify screen exists because a real scan will get one wrong sooner or later.

## Vendored OCR

`vendor/` holds Tesseract 5.1.1 and the English model (~7 MB), so scanning works
with no signal — bingo halls have famously bad wifi. It's only downloaded by the
browser when you actually scan a card; typing a card in by hand never touches
it. If `vendor/` is missing, the app falls back to the jsDelivr CDN.

Refresh it with `./tools/vendor-ocr.sh`. Tesseract.js and tesseract.js-core are
Apache-2.0; their licences are kept alongside the files.
