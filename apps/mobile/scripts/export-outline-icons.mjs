// Deterministic icon asset compiler for apps/mobile/assets/control-outline.
// - Rebuilds all 21 custom / Round 1 / Round 2 analytic-SDF outline & rail icons in pure Node.js
//   (no native binary dependency; byte-identical across runs at 1x / 2x / 3x).
// - Rebuilds the 22 stock Lucide outline icons when `sharp` is available on NODE_PATH (or when --all is passed).
// Usage:
//   node apps/mobile/scripts/export-outline-icons.mjs [--out-dir <path>] [--only-analytic]
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";

const args = process.argv.slice(2);
const outDirIndex = args.indexOf("--out-dir");
const outDirArg = outDirIndex >= 0 ? args[outDirIndex + 1] : null;
const onlyAnalytic = args.includes("--only-analytic");
const rootDir = outDirArg ? resolve(outDirArg) : fileURLToPath(new URL("../assets/control-outline/", import.meta.url));
const rootUrl = pathToFileURL(rootDir.endsWith("/") || rootDir.endsWith("\\") ? rootDir : `${rootDir}/`);

await mkdir(rootDir, { recursive: true });

// ---- Deterministic pure-Node RGBA PNG encoder ----
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  crcTable[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}
function encodeRgbaPng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---- Analytic SDF geometry helpers (24x24 viewBox) ----
function segDist(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay;
  const lenSq = vx * vx + vy * vy || 1e-9;
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq));
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}
function polylineDist(px, py, pts) {
  let d = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    d = Math.min(d, segDist(px, py, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]));
  }
  return d;
}
function circleOutline(px, py, cx, cy, r) {
  return Math.abs(Math.hypot(px - cx, py - cy) - r);
}
function arcOutline(px, py, cx, cy, r, a0, a1) {
  const a = Math.atan2(py - cy, px - cx);
  const norm = (v) => ((v % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const span = norm(a1 - a0);
  const rel = norm(a - a0);
  if (rel <= span) return Math.abs(Math.hypot(px - cx, py - cy) - r);
  const p0 = [cx + Math.cos(a0) * r, cy + Math.sin(a0) * r];
  const p1 = [cx + Math.cos(a1) * r, cy + Math.sin(a1) * r];
  return Math.min(Math.hypot(px - p0[0], py - p0[1]), Math.hypot(px - p1[0], py - p1[1]));
}
function roundedBoxFill(px, py, cx, cy, hx, hy, r) {
  const qx = Math.abs(px - cx) - (hx - r);
  const qy = Math.abs(py - cy) - (hy - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
function quadBezierDist(px, py, x0, y0, cx, cy, x1, y1, steps = 20) {
  let d = Infinity, lx = x0, ly = y0;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, u = 1 - t;
    const x = u * u * x0 + 2 * u * t * cx + t * t * x1;
    const y = u * u * y0 + 2 * u * t * cy + t * t * y1;
    d = Math.min(d, segDist(px, py, lx, ly, x, y));
    lx = x; ly = y;
  }
  return d;
}
function cubicBezierDist(px, py, x0, y0, c1x, c1y, c2x, c2y, x1, y1, steps = 22) {
  let d = Infinity, lx = x0, ly = y0;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, u = 1 - t;
    const x = u * u * u * x0 + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x1;
    const y = u * u * u * y0 + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * y1;
    d = Math.min(d, segDist(px, py, lx, ly, x, y));
    lx = x; ly = y;
  }
  return d;
}
function sampleCubic(p0, p1, p2, p3, steps = 28) {
  const pts = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, u = 1 - t;
    pts.push([
      u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
    ]);
  }
  return pts;
}
function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}
function polySdf(x, y, poly) {
  let minD = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const d = segDist(x, y, poly[j][0], poly[j][1], poly[i][0], poly[i][1]);
    if (d < minD) minD = d;
  }
  return pointInPoly(x, y, poly) ? -minD : minD;
}

// ---- Rail / star / share polygons ----
const heartPoly = [
  [12, 21.1],
  ...sampleCubic([12, 21.1], [11.55, 21.1], [11.1, 20.92], [10.72, 20.6]),
  ...sampleCubic([10.72, 20.6], [6.4, 17.0], [2.2, 13.3], [2.2, 8.7]),
  ...sampleCubic([2.2, 8.7], [2.2, 5.1], [4.95, 2.7], [8.1, 2.7]),
  ...sampleCubic([8.1, 2.7], [9.95, 2.7], [11.2, 3.65], [12, 4.9]),
  ...sampleCubic([12, 4.9], [12.8, 3.65], [14.05, 2.7], [15.9, 2.7]),
  ...sampleCubic([15.9, 2.7], [19.05, 2.7], [21.8, 5.1], [21.8, 8.7]),
  ...sampleCubic([21.8, 8.7], [21.8, 13.3], [17.6, 17.0], [13.28, 20.6]),
  ...sampleCubic([13.28, 20.6], [12.9, 20.92], [12.45, 21.1], [12, 21.1]),
];
const commentTail = [
  [5.0, 15.2],
  ...sampleCubic([5.0, 15.2], [4.5, 17.9], [3.5, 19.7], [2.7, 20.8]),
  ...sampleCubic([2.7, 20.8], [5.4, 20.6], [8.0, 19.6], [9.8, 18.2]),
  [9.2, 15.6],
];
function commentSdf(x, y) {
  const nx = (x - 12.2) / 9.3, ny = (y - 11.2) / 8.0;
  const body = (Math.hypot(nx, ny) - 1) * 8.5;
  const tail = polySdf(x, y, commentTail) - 0.35;
  const k = 1.1;
  const h = Math.max(k - Math.abs(body - tail), 0) / k;
  const outer = Math.min(body, tail) - h * h * k * 0.25;
  return Math.max(outer, 1.25 - Math.hypot(x - 8.3, y - 11.2), 1.25 - Math.hypot(x - 12.2, y - 11.2), 1.25 - Math.hypot(x - 16.1, y - 11.2));
}
const railStarVerts = Array.from({ length: 10 }, (_, i) => {
  const ang = -Math.PI / 2 + (i * Math.PI) / 5;
  const r = i % 2 === 0 ? 9.6 : 4.55;
  return [12 + Math.cos(ang) * r, 12.4 + Math.sin(ang) * r];
});
const railSharePoly = [
  [13.4, 3.7], [21.6, 10.6], [13.4, 17.5], [13.4, 13.7],
  ...sampleCubic([13.4, 13.7], [8.5, 13.7], [5.4, 15.6], [3.3, 19.6]),
  ...sampleCubic([3.3, 19.6], [3.9, 12.8], [7.2, 8.2], [13.4, 7.6]),
  [13.4, 3.7],
];
const outlineStarVerts = Array.from({ length: 10 }, (_, i) => {
  const ang = -Math.PI / 2 + (i * Math.PI) / 5;
  const r = i % 2 === 0 ? 9.4 : 4.45;
  return [12 + Math.cos(ang) * r, 12.4 + Math.sin(ang) * r];
});
const outlineSharePoly = [
  [13.4, 3.7], [21.4, 10.6], [13.4, 17.5], [13.4, 13.7],
  ...sampleCubic([13.4, 13.7], [8.5, 13.7], [5.4, 15.6], [3.4, 19.4], 32),
  ...sampleCubic([3.4, 19.4], [4.0, 12.8], [7.2, 8.2], [13.4, 7.6], 32),
  [13.4, 3.7],
];

const FEEDBACK_R = 1.9 / 2;
const SHARE_R = 2.0 / 2;
const SEARCH_AX = 10.2 + 6.8 / Math.SQRT2;
const SEARCH_AY = 10.2 + 6.8 / Math.SQRT2;

const analyticIcons = [
  // Close & Back & Chevrons (16x16 supersampling, 24px base)
  {
    name: "x", baseSize: 24, ss: 16,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M18.6 5.4 5.4 18.6"/><path d="M5.4 5.4 18.6 18.6"/></svg>\n`,
    sdf: (x, y) => Math.min(segDist(x, y, 18.6, 5.4, 5.4, 18.6), segDist(x, y, 5.4, 5.4, 18.6, 18.6)) - 1.05,
  },
  {
    name: "chevron-left", baseSize: 24, ss: 16,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round"><path d="M15.4 4.4 7.8 12l7.6 7.6"/></svg>\n`,
    sdf: (x, y) => Math.min(segDist(x, y, 15.4, 4.4, 7.8, 12.0), segDist(x, y, 7.8, 12.0, 15.4, 19.6)) - 1.075,
  },
  {
    name: "chevron-right", baseSize: 24, ss: 16,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round"><path d="M8.6 4.4 16.2 12l-7.6 7.6"/></svg>\n`,
    sdf: (x, y) => Math.min(segDist(x, y, 8.6, 4.4, 16.2, 12.0), segDist(x, y, 16.2, 12.0, 8.6, 19.6)) - 1.075,
  },
  {
    name: "chevron-up", baseSize: 24, ss: 16,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round"><path d="M4.4 15.4 12 7.8l7.6 7.6"/></svg>\n`,
    sdf: (x, y) => Math.min(segDist(x, y, 4.4, 15.4, 12.0, 7.8), segDist(x, y, 12.0, 7.8, 19.6, 15.4)) - 1.075,
  },
  {
    name: "chevron-down", baseSize: 24, ss: 16,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round"><path d="M4.4 8.6 12 16.2l7.6-7.6"/></svg>\n`,
    sdf: (x, y) => Math.min(segDist(x, y, 4.4, 8.6, 12.0, 16.2), segDist(x, y, 12.0, 16.2, 19.6, 8.6)) - 1.075,
  },
  {
    name: "search", baseSize: 24, ss: 16,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="10.2" cy="10.2" r="6.8"/><path d="m21 21-5.99-5.99"/></svg>\n`,
    sdf: (x, y) => Math.min(circleOutline(x, y, 10.2, 10.2, 6.8), segDist(x, y, SEARCH_AX, SEARCH_AY, 21.0, 21.0)) - 1.0,
  },
  // Home action rail icons (12x12 supersampling, 32px base)
  { name: "rail-heart", baseSize: 32, ss: 12, svg: null, sdf: (x, y) => polySdf(x, y, heartPoly) },
  { name: "rail-comment", baseSize: 32, ss: 12, svg: null, sdf: commentSdf },
  { name: "rail-star", baseSize: 32, ss: 12, svg: null, sdf: (x, y) => polySdf(x, y, railStarVerts) - 0.85 },
  { name: "rail-share", baseSize: 32, ss: 12, svg: null, sdf: (x, y) => polySdf(x, y, railSharePoly) - 0.55 },
  // Product header star & share outlines (12x12 supersampling, 24px base)
  { name: "star-outline", baseSize: 24, ss: 12, svg: null, sdf: (x, y) => Math.abs((polySdf(x, y, outlineStarVerts) - 0.35) + 0.45) - 0.96 },
  { name: "share-outline", baseSize: 24, ss: 12, svg: null, sdf: (x, y) => Math.abs((polySdf(x, y, outlineSharePoly) - 0.15) + 0.45) - 0.96 },
  // Feedback & moderation icons (12x12 supersampling, 24px base)
  {
    name: "alert-triangle", baseSize: 24, ss: 12,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10.4 4.2 3.1 17.5a1.8 1.8 0 0 0 1.6 2.7h14.6a1.8 1.8 0 0 0 1.6-2.7L13.6 4.2a1.8 1.8 0 0 0-3.2 0Z"/><line x1="12" y1="9.2" x2="12" y2="13.5"/><circle cx="12" cy="16.8" r="0.6" fill="#111111"/></svg>\n`,
    sdf: (x, y) => {
      const tri = Math.min(segDist(x, y, 12, 4.9, 4.4, 18.4), segDist(x, y, 4.4, 18.4, 19.6, 18.4), segDist(x, y, 19.6, 18.4, 12, 4.9));
      return Math.min(Math.abs(tri) - FEEDBACK_R, segDist(x, y, 12, 9.2, 12, 13.4) - FEEDBACK_R, Math.hypot(x - 12, y - 16.3) - 1.05);
    },
  },
  {
    name: "heart-off", baseSize: 24, ss: 12,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20.2C7.2 16.5 3.2 13.1 3.2 8.9A4.7 4.7 0 0 1 12 6.5a4.7 4.7 0 0 1 8.8 2.4c0 4.2-4 7.6-8.8 11.3Z"/><path d="M12 6.5 10.6 10.2 13.4 12.2 11.4 15.8"/></svg>\n`,
    sdf: (x, y) => {
      const leftLobe = cubicBezierDist(x, y, 12, 6.8, 10.1, 3.8, 3.2, 4.2, 3.2, 9.1);
      const leftBottom = cubicBezierDist(x, y, 3.2, 9.1, 3.2, 13.2, 7.6, 16.6, 12, 20.1);
      const rightLobe = cubicBezierDist(x, y, 12, 6.8, 13.9, 3.8, 20.8, 4.2, 20.8, 9.1);
      const rightBottom = cubicBezierDist(x, y, 20.8, 9.1, 20.8, 13.2, 16.4, 16.6, 12, 20.1);
      const crack = polylineDist(x, y, [[12, 6.8], [10.6, 10.3], [13.4, 12.1], [11.5, 15.6]]);
      return Math.min(leftLobe, leftBottom, rightLobe, rightBottom, crack) - FEEDBACK_R;
    },
  },
  {
    name: "user-x", baseSize: 24, ss: 12,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="9.2" cy="7.6" r="3.6"/><path d="M3.2 19.6a6 6 0 0 1 12 0"/><line x1="16.4" y1="8.6" x2="21" y2="13.2"/><line x1="21" y1="8.6" x2="16.4" y2="13.2"/></svg>\n`,
    sdf: (x, y) => Math.min(
      circleOutline(x, y, 9.2, 7.6, 3.6),
      arcOutline(x, y, 9.2, 19.6, 6.0, Math.PI, Math.PI * 2),
      segDist(x, y, 16.5, 8.6, 21.0, 13.1),
      segDist(x, y, 21.0, 8.6, 16.5, 13.1),
    ) - FEEDBACK_R,
  },
  {
    name: "eye-off", baseSize: 24, ss: 12,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M2.8 12s3.5-6 9.2-6 9.2 6 9.2 6-3.5 6-9.2 6-9.2-6-9.2-6Z"/><circle cx="12" cy="12" r="2.6"/><line x1="3.8" y1="3.8" x2="20.2" y2="20.2"/></svg>\n`,
    sdf: (x, y) => {
      const top = quadBezierDist(x, y, 2.8, 12, 12, 4.6, 21.2, 12);
      const bot = quadBezierDist(x, y, 2.8, 12, 12, 19.4, 21.2, 12);
      const pupil = circleOutline(x, y, 12, 12, 2.5);
      const slash = segDist(x, y, 3.8, 3.8, 20.2, 20.2);
      const gap = segDist(x, y, 4.6, 3.0, 21.0, 19.4) - 1.5;
      const eye = Math.max(Math.min(top, bot, pupil) - FEEDBACK_R, -gap);
      return Math.min(eye, slash - FEEDBACK_R);
    },
  },
  {
    name: "more-horizontal", baseSize: 24, ss: 12,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="#111111"><circle cx="6" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18" cy="12" r="1.6"/></svg>\n`,
    sdf: (x, y) => Math.min(Math.hypot(x - 6, y - 12), Math.hypot(x - 12, y - 12), Math.hypot(x - 18, y - 12)) - 1.55,
  },
  // Share sheet icons (12x12 supersampling, 24px base)
  {
    name: "repeat", baseSize: 24, ss: 12,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3l3.5 3.5L17 10"/><path d="M3.5 11v-1a3.5 3.5 0 0 1 3.5-3.5h13.5"/><path d="M7 21l-3.5-3.5L7 14"/><path d="M20.5 13v1a3.5 3.5 0 0 1-3.5 3.5H3.5"/></svg>\n`,
    sdf: (x, y) => Math.min(
      polylineDist(x, y, [[16.8, 3.2], [20.3, 6.6], [16.8, 10.0]]),
      segDist(x, y, 7.0, 6.6, 20.0, 6.6),
      arcOutline(x, y, 7.0, 10.1, 3.5, Math.PI, Math.PI * 1.5),
      segDist(x, y, 3.5, 10.1, 3.5, 11.2),
      polylineDist(x, y, [[7.2, 20.8], [3.7, 17.4], [7.2, 14.0]]),
      segDist(x, y, 4.0, 17.4, 17.0, 17.4),
      arcOutline(x, y, 17.0, 13.9, 3.5, 0, Math.PI * 0.5),
      segDist(x, y, 20.5, 12.8, 20.5, 13.9),
    ) - SHARE_R,
  },
  {
    name: "thumbs-up", baseSize: 24, ss: 12,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 10v10H4a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1h3Z"/><path d="M7 10l3.2-6.2a1.7 1.7 0 0 1 3.1.9L12.6 9H18.5a2 2 0 0 1 1.95 2.45l-1.35 6.4A2.2 2.2 0 0 1 17 19.8H7"/></svg>\n`,
    sdf: (x, y) => {
      const cuff = roundedBoxFill(x, y, 4.7, 15.2, 1.9, 4.6, 1.0);
      const palm = roundedBoxFill(x, y, 13.6, 14.7, 5.2, 5.0, 2.0);
      const topSlant = segDist(x, y, 8.6, 10.6, 12.0, 4.5) - 1.65;
      const thumbTip = Math.hypot(x - 12.3, y - 4.7) - 1.55;
      const thumbStem = segDist(x, y, 12.5, 5.1, 12.1, 10.0) - 1.5;
      const rightEdge = segDist(x, y, 18.8, 11.4, 17.5, 18.0) - 1.65;
      const hand = Math.max(Math.min(palm, topSlant, thumbTip, thumbStem, rightEdge), 8.4 - x);
      return Math.min(cuff, hand);
    },
  },
  {
    name: "link-2", baseSize: 24, ss: 12,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 17H7A5 5 0 0 1 7 7h2"/><path d="M15 7h2a5 5 0 1 1 0 10h-2"/><line x1="8" y1="12" x2="16" y2="12"/></svg>\n`,
    sdf: (x, y) => {
      const c = Math.SQRT1_2;
      const rx = (x - 12) * c - (y - 12) * c;
      const ry = (x - 12) * c + (y - 12) * c;
      const rad = 3.6;
      return Math.min(
        arcOutline(rx, ry, -4.4, 0, rad, Math.PI * 0.5, Math.PI * 1.5),
        segDist(rx, ry, -4.4, -rad, -2.0, -rad),
        segDist(rx, ry, -4.4, rad, -2.0, rad),
        arcOutline(rx, ry, 4.4, 0, rad, -Math.PI * 0.5, Math.PI * 0.5),
        segDist(rx, ry, 2.0, -rad, 4.4, -rad),
        segDist(rx, ry, 2.0, rad, 4.4, rad),
        segDist(rx, ry, -3.2, 0, 3.2, 0),
      ) - SHARE_R;
    },
  },
  {
    name: "share-up", baseSize: 24, ss: 12,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 12.5v6.2a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-6.2"/><polyline points="16 7 12 3 8 7"/><line x1="12" y1="3.4" x2="12" y2="15"/></svg>\n`,
    sdf: (x, y) => Math.min(
      segDist(x, y, 12, 3.4, 12, 14.8),
      polylineDist(x, y, [[8.0, 7.3], [12, 3.3], [16.0, 7.3]]),
      segDist(x, y, 4.5, 12.4, 4.5, 18.2),
      segDist(x, y, 19.5, 12.4, 19.5, 18.2),
      segDist(x, y, 6.7, 20.4, 17.3, 20.4),
      arcOutline(x, y, 6.7, 18.2, 2.2, Math.PI * 0.5, Math.PI),
      arcOutline(x, y, 17.3, 18.2, 2.2, 0, Math.PI * 0.5),
    ) - SHARE_R,
  },
  {
    name: "sparkles", baseSize: 24, ss: 12,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.5 5.2 Q11.8 11.5 18.1 12.8 Q11.8 14.1 10.5 20.4 Q9.2 14.1 2.9 12.8 Q9.2 11.5 10.5 5.2 Z"/><path d="M18.6 3.2v4.6"/><path d="M16.3 5.5h4.6"/></svg>\n`,
    sdf: (x, y) => Math.min(
      quadBezierDist(x, y, 10.5, 5.2, 11.8, 11.5, 18.1, 12.8),
      quadBezierDist(x, y, 18.1, 12.8, 11.8, 14.1, 10.5, 20.4),
      quadBezierDist(x, y, 10.5, 20.4, 9.2, 14.1, 2.9, 12.8),
      quadBezierDist(x, y, 2.9, 12.8, 9.2, 11.5, 10.5, 5.2),
      segDist(x, y, 18.6, 3.2, 18.6, 7.8),
      segDist(x, y, 16.3, 5.5, 20.9, 5.5),
    ) - SHARE_R,
  },
  {
    name: "map-pin", baseSize: 24, ss: 12,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19.5 10c0 4.8-4.7 8.8-7.5 11.5C9.2 18.8 4.5 14.8 4.5 10a7.5 7.5 0 0 1 15 0Z"/><circle cx="12" cy="10" r="2.8"/></svg>\n`,
    sdf: (x, y) => Math.min(
      arcOutline(x, y, 12, 10, 7.5, Math.PI, Math.PI * 2),
      cubicBezierDist(x, y, 4.5, 10, 4.5, 14.8, 9.2, 18.8, 12, 21.5),
      cubicBezierDist(x, y, 19.5, 10, 19.5, 14.8, 14.8, 18.8, 12, 21.5),
      circleOutline(x, y, 12, 10, 2.8),
    ) - SHARE_R,
  },
];

for (const icon of analyticIcons) {
  if (icon.svg) await writeFile(new URL(`${icon.name}.svg`, rootUrl), icon.svg, "utf8");
  for (const scale of [1, 2, 3]) {
    const size = icon.baseSize * scale;
    const rgba = Buffer.alloc(size * size * 4);
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        let covered = 0;
        for (let sy = 0; sy < icon.ss; sy++) {
          const vy = ((py + (sy + 0.5) / icon.ss) / size) * 24;
          for (let sx = 0; sx < icon.ss; sx++) {
            const vx = ((px + (sx + 0.5) / icon.ss) / size) * 24;
            if (icon.sdf(vx, vy) <= 0) covered++;
          }
        }
        const alpha = Math.round((covered / (icon.ss * icon.ss)) * 255);
        const idx = (py * size + px) * 4;
        if (alpha > 0) {
          rgba[idx] = 17;
          rgba[idx + 1] = 17;
          rgba[idx + 2] = 17;
          rgba[idx + 3] = alpha;
        }
      }
    }
    const filename = scale === 1 ? `${icon.name}.png` : `${icon.name}@${scale}x.png`;
    await writeFile(new URL(filename, rootUrl), encodeRgbaPng(size, rgba));
  }
}

let sharp = null;
if (!onlyAnalytic) {
  try {
    sharp = createRequire(import.meta.url)("sharp");
  } catch {
    sharp = null;
  }
}

const lucideNames = [
  "file-text", "shield-check", "message-circle", "layers", "check", "sliders-horizontal",
  "eye", "user-round", "share-2", "wand-sparkles", "send", "trash-2", "credit-card",
  "package", "truck", "message-square", "rotate-ccw", "mic", "image", "puzzle",
  "file-pen-line", "car",
];
let lucideCount = 0;
if (sharp) {
  for (const name of lucideNames) {
    const { __iconNode } = await import(`../../../node_modules/lucide-react/dist/esm/icons/${name}.js`);
    const paths = __iconNode
      .map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).filter(([k]) => k !== "key").map(([k, v]) => `${k}="${v}"`).join(" ")}/>`)
      .join("");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111111" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>\n`;
    await writeFile(new URL(`${name}.svg`, rootUrl), svg, "utf8");
    for (const scale of [1, 2, 3]) {
      await sharp(Buffer.from(svg))
        .resize(24 * scale, 24 * scale)
        .png()
        .toFile(fileURLToPath(new URL(`${name}${scale === 1 ? "" : `@${scale}x`}.png`, rootUrl)));
    }
    lucideCount += 1;
  }
}

console.log(JSON.stringify({
  outDir: rootDir,
  analyticExported: analyticIcons.length,
  lucideExported: lucideCount,
  lucideSkipped: sharp ? 0 : lucideNames.length,
}));
