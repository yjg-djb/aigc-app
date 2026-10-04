// Derive glyph-only assets from the checked-in vectors; never redraw their paths.
// Run with sharp available on NODE_PATH (the desktop's bundled runtime provides it).
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const sharp = require("sharp");
const assetRoot = new URL("../assets/figma-consumer/", import.meta.url);
const names = ["canvas-template", "canvas-confirm", "canvas-attributes", "canvas-angle", "studio-subject", "studio-share", "studio-confirm", "send"];
for (const name of names) {
  const original = await readFile(new URL(`${name}.svg`, assetRoot), "utf8");
  const group = original.match(/<g id="Icon \/ [^"]+"[^>]*>([\s\S]*?)<\/g>/)?.[1];
  if (!group) throw new Error(`Missing source glyph: ${name}`);
  const viewBox = name === "send" ? "15 15 14 14" : "19 16 18 18";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="${viewBox}" fill="none">${group}</svg>\n`;
  await writeFile(new URL(`${name}-glyph.svg`, assetRoot), svg);
  for (const scale of [1, 2, 3]) {
    await sharp(Buffer.from(svg)).resize(20 * scale, 20 * scale).png().toFile(fileURLToPath(new URL(`${name}-glyph${scale === 1 ? "" : `@${scale}x`}.png`, assetRoot)));
  }
}
// Existing web dependency; the storefront glyph matches the current store action.
const { __iconNode } = await import("../../../node_modules/lucide-react/dist/esm/icons/store.js");
const paths = __iconNode.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).filter(([key]) => key !== "key").map(([k, v]) => `${k}="${v}"`).join(" ")}/>`).join("");
const store = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>\n`;
await writeFile(new URL("store-glyph.svg", assetRoot), store);
for (const scale of [1, 2, 3]) await sharp(Buffer.from(store)).resize(24 * scale, 24 * scale).png().toFile(fileURLToPath(new URL(`store-glyph${scale === 1 ? "" : `@${scale}x`}.png`, assetRoot)));
