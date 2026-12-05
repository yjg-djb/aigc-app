// Compile the existing Lucide web vectors to density-specific native image assets.
// No new mobile runtime dependency. Run with the desktop's sharp on NODE_PATH.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const sharp = createRequire(import.meta.url)("sharp");
const root = new URL("../assets/control-outline/", import.meta.url);
await mkdir(root, { recursive: true });
const names = ["file-text", "shield-check", "x", "message-circle", "layers", "check", "sliders-horizontal", "eye", "user-round", "share-2", "wand-sparkles", "send", "trash-2", "chevron-left", "credit-card", "package", "truck", "message-square", "rotate-ccw", "mic", "image", "puzzle", "file-pen-line", "car"];
for (const name of names) {
  const { __iconNode } = await import(`../../../node_modules/lucide-react/dist/esm/icons/${name}.js`);
  const paths = __iconNode.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).filter(([k]) => k !== "key").map(([k, v]) => `${k}="${v}"`).join(" ")}/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>\n`;
  await writeFile(new URL(`${name}.svg`, root), svg);
  for (const scale of [1, 2, 3]) await sharp(Buffer.from(svg)).resize(24 * scale, 24 * scale).png().toFile(fileURLToPath(new URL(`${name}${scale === 1 ? "" : `@${scale}x`}.png`, root)));
}
const searchSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="10.2" cy="10.2" r="6.8"/><path d="m21 21-5.99-5.99"/></svg>\n`;
await writeFile(new URL("search.svg", root), searchSvg);
for (const scale of [1, 2, 3]) await sharp(Buffer.from(searchSvg)).resize(24 * scale, 24 * scale).png().toFile(fileURLToPath(new URL(`search${scale === 1 ? "" : `@${scale}x`}.png`, root)));
console.log(`Exported ${names.length + 1} transparent outline icons at 1x / 2x / 3x.`);

// Product sharing keeps the original Figma silhouette; only its fill becomes a stroke.
const originalShare = await readFile(new URL("../assets/figma-consumer/share.svg", import.meta.url), "utf8");
const sharePath = originalShare.match(/<path[^>]*\sd="([^"]+)"/u)?.[1];
if (!sharePath || (originalShare.match(/<path\b/gu) ?? []).length !== 1) throw new Error("Unexpected original share geometry");
const shareSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="34" viewBox="0 0 34 34" fill="none"><path d="${sharePath}" fill="none" stroke="#111111" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>\n`;
await writeFile(new URL("share-outline.svg", root), shareSvg);
for (const scale of [1, 2, 3]) await sharp(Buffer.from(shareSvg)).resize(24 * scale, 24 * scale).png().toFile(fileURLToPath(new URL(`share-outline${scale === 1 ? "" : `@${scale}x`}.png`, root)));
console.log("Exported the original Figma share silhouette with transparent interior at 1x / 2x / 3x.");
