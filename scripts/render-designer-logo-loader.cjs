// Offline vector asset export; no mobile/runtime dependency is added.
// Usage: node scripts/render-designer-logo-loader.cjs <tools node_modules directory>
const fs = require('node:fs');
const path = require('node:path');
const sharp = require(path.join(process.argv[2], 'sharp'));
const { chromium } = require(path.join(process.argv[2], 'playwright'));

async function main() {
  const source = fs.readFileSync('public/brand/ido-app-icon.svg', 'utf8');
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  let lengths;
  try {
    const page = await browser.newPage();
    await page.setContent(source);
    lengths = await page.locator('svg path').evaluateAll(nodes => nodes.map(node => node.getTotalLength()));
  } finally { await browser.close(); }
  const paths = [...source.matchAll(/<path d="([^"]+)"[^>]*\/>/g)].map(match => match[1]);
  const frames = 40, width = 96, height = 60;
  const composites = [];
  const total = lengths.reduce((a, b) => a + b, 0);
  for (let frame = 0; frame < frames; frame++) {
    // Draw the exact existing contours, hold the completed mark, then restart.
    const progress = Math.min(1, frame / 31);
    let consumed = 0;
    const strokes = paths.map((d, index) => {
      const length = lengths[index];
      const shown = Math.max(0, Math.min(length, progress * total - consumed));
      consumed += length;
      const fill = index === 2 ? 'url(#loop)' : '#F8FAFC';
      return `<path d="${d}" fill="${fill}" fill-opacity="${Math.max(0, (progress - .9) * 10)}" stroke="${fill}" stroke-width="3" stroke-linecap="round" stroke-dasharray="${length} ${length}" stroke-dashoffset="${length - shown}"/>`;
    }).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="36 66 202 126">${source.match(/<defs>[\s\S]*?<\/defs>/)[0]}<rect x="36" y="66" width="202" height="126" rx="18" fill="#050816"/>${strokes}</svg>`;
    const input = await sharp(Buffer.from(svg)).png().toBuffer();
    composites.push({ input, left: frame * width, top: 0 });
  }
  await sharp({ create: { width: width * frames, height, channels: 4, background: '#050816' } })
    .composite(composites).png().toFile('apps/mobile/assets/ido-logo-draw-strip.png');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
