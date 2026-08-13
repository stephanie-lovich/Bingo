/**
 * Synthetic bingo cards for the end-to-end run.
 *
 * Modelled on real shop-bought cards: white squares, numbers printed in the
 * card's own colour rather than black, a coloured border with the BINGO
 * header reversed out of it, and translucent plastic chips on the squares
 * already daubed.
 */

export const EXPECTED = [
  [12, 25, 40, 46, 72],
  [6, 20, 45, 59, 70],
  [2, 17, null, 51, 63],
  [10, 16, 32, 58, 73],
  [1, 24, 36, 55, 69],
];

/** The colours these cards are printed in. */
export const THEMES = {
  orange: '#ee8b22',
  blue: '#1f6fb2',
  red: '#cc2229',
  purple: '#7b3fa0',
  green: '#1f8a4c',
};

const CHIP_COLOURS = ['#12b34a', '#1f9fd8', '#e5197f', '#e8402a', '#1f9fd8'];

/**
 * Renders a card and returns the PNG plus the four corners of the 5x5 number
 * block, in image pixels, ordered clockwise from the block's top-left as it
 * appears in the photo.
 *
 * @param {import('playwright').Browser} browser
 * @param {object} options
 * @param {string} [options.theme]     key of THEMES
 * @param {number} [options.rotate]    quarter turns applied to the whole card
 * @param {string} [options.transform] extra CSS transform, for an angled shot
 * @param {Array<[number,number]>} [options.chips] cells covered by a chip
 */
export async function renderCard(browser, {
  theme = 'orange',
  rotate = 0,
  transform = '',
  chips = [],
  width = 1200,
  height = 1200,
} = {}) {
  const colour = THEMES[theme];
  const chipSet = new Map(chips.map(([r, c], i) => [`${r},${c}`, CHIP_COLOURS[i % CHIP_COLOURS.length]]));

  const rows = EXPECTED.map((row, r) => {
    const cells = row.map((value, c) => {
      const chip = chipSet.get(`${r},${c}`);
      const text = value === null ? 'FREE' : value;
      const disc = chip
        ? `<span class="chip" style="background:${chip}"></span>`
        : '';
      return `<td><span class="n${value === null ? ' free' : ''}">${text}</span>${disc}</td>`;
    }).join('');
    return `<tr>${cells}</tr>`;
  }).join('');

  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(`<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    body { margin: 0; background: #0b0b12; }
    .stage { width: ${width}px; height: ${height}px; display: grid; place-items: center;
             perspective: 1800px; overflow: hidden; }
    .card { background: ${colour}; padding: 16px; border-radius: 26px;
            font-family: Arial, Helvetica, sans-serif;
            transform: rotate(${rotate * 90}deg) ${transform};
            box-shadow: 0 24px 70px rgba(0,0,0,.6); }
    .head { display: grid; grid-template-columns: repeat(5, 1fr); }
    .head span { color: #fff; font-size: 74px; font-weight: 800; text-align: center;
                 line-height: 1.05; }
    table { border-collapse: collapse; background: #fff; }
    td { width: 150px; height: 132px; border: 3px solid ${colour}; text-align: center;
         position: relative; }
    .n { font-size: 76px; font-weight: 700; color: ${colour}; }
    .n.free { font-size: 34px; }
    .chip { position: absolute; inset: 8px; border-radius: 50%; opacity: .82;
            box-shadow: inset 0 0 0 5px rgba(255,255,255,.35); }
  </style></head><body>
    <div class="stage"><div class="card">
      <div class="head"><span>B</span><span>I</span><span>N</span><span>G</span><span>O</span></div>
      <table>${rows}</table>
    </div></div>
  </body></html>`);

  // Zero-size markers survive the 3D transform, unlike a bounding box.
  const corners = await page.evaluate(() => {
    const table = document.querySelector('table');
    table.style.position = 'relative';
    return [[0, 0], [1, 0], [1, 1], [0, 1]].map(([fx, fy]) => {
      const marker = document.createElement('div');
      marker.style.cssText = `position:absolute;width:0;height:0;left:${fx * 100}%;top:${fy * 100}%`;
      table.append(marker);
      const rect = marker.getBoundingClientRect();
      marker.remove();
      return [rect.left, rect.top];
    });
  });

  const photo = await page.locator('.stage').screenshot();
  await page.close();

  // Order the corners the way they appear on screen: the app's four handles
  // start at the screen's top-left, top-right, bottom-right, bottom-left.
  const centreX = corners.reduce((sum, [x]) => sum + x, 0) / 4;
  const centreY = corners.reduce((sum, [, y]) => sum + y, 0) / 4;
  const screenOrder = [
    corners.find(([x, y]) => x < centreX && y < centreY),
    corners.find(([x, y]) => x > centreX && y < centreY),
    corners.find(([x, y]) => x > centreX && y > centreY),
    corners.find(([x, y]) => x < centreX && y > centreY),
  ];

  return { photo, corners: screenOrder.every(Boolean) ? screenOrder : corners, width, height };
}
