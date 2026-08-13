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
test/                 unit tests + a browser end-to-end run
```

## Tests

```sh
npm test               # 35 unit tests: parsing, card rules, homography
node test/e2e.mjs      # browser run: needs `npm start` in another terminal
```

The end-to-end run renders two synthetic bingo cards — one flat, one drawn at an
angle to imitate a photo taken from off to one side — pushes both through the
real scan flow, and checks the numbers that come out. It then plays a game,
feeding transcripts through a stubbed Web Speech API. It needs Playwright's
Chromium:

```sh
npm install playwright && npx playwright install chromium
```

Current results: 24/25 squares on the flat card, 25/25 on the angled one. The
verify screen exists because that last square is never guaranteed.

## Vendored OCR

`vendor/` holds Tesseract 5.1.1 and the English model (~7 MB), so scanning works
with no signal — bingo halls have famously bad wifi. It's only downloaded by the
browser when you actually scan a card; typing a card in by hand never touches
it. If `vendor/` is missing, the app falls back to the jsDelivr CDN.

Refresh it with `./tools/vendor-ocr.sh`. Tesseract.js and tesseract.js-core are
Apache-2.0; their licences are kept alongside the files.
