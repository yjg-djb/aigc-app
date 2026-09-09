# Control glyph provenance

The `*-glyph` variants separate the icon from its button background, responding to the Android device review on 2026-09-09. Original SVGs and their export provenance remain unchanged.

- `canvas-template`, `canvas-confirm`, `canvas-attributes`, `canvas-angle`, `studio-subject`, `studio-share`, `studio-confirm`: exact `Icon / …` path elements extracted from the corresponding checked-in Figma SVG. ViewBox `19 16 18 18`; the exported visual circle, drop shadow and outer padding are excluded. Path geometry and stroke colors are preserved.
- `send`: exact `Icon / ArrowUp` path from the checked-in Figma `send.svg`, viewBox `15 15 14 14`. The button supplies its own single background circle.
- `store-glyph`: the existing `lucide-react` 0.487.0 `Store` vector, retaining all original path data and its 24×24 viewBox. This matches the storefront shape in the prior market control, without its raster white background. This is an existing web dependency used at asset generation time, not a new mobile runtime dependency.

`apps/mobile/scripts/export-control-glyphs.mjs` reproduces the SVGs and 1×/2×/3× PNGs using sharp (provided by the desktop runtime via NODE_PATH). RN consumes bundled PNGs; no expiring URLs or native SVG dependency are introduced. Original filled action exports remain available for other callers.

Lucide license (ISC): Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2022.

Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
