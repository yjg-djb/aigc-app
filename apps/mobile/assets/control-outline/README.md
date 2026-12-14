# Outline controls

These transparent controls replace the low-resolution order/history exports and the ring-backed canvas controls in the September 9 Android review. Source geometry comes from the repository's existing `lucide-react` 0.487.0 dependency. Every icon uses the same 24×24 viewBox, 2-unit rounded stroke, and 1×/2×/3× density exports. No background, shadow, badge or button frame is baked into these images.

Run `apps/mobile/scripts/export-outline-icons.mjs` with the desktop runtime's `sharp` available on `NODE_PATH` to regenerate. SVGs remain the editable source representation; React Native selects bundled density-specific PNGs through the existing Image component. No mobile runtime dependency was added. Original Figma exports and their provenance remain intact.

Controls: layers / bare check / horizontal sliders / eye for creation; user / sharing nodes / four-point sparkles for studio; paper plane for sending; standard magnifying glass / trash / chevron / X for headers; credit card / package / truck / message / return arrow for orders; hollow message-circle for the profile. The studio product thumbnail and its count badge are unchanged.

The compact creation composer reuses the same stroke and density pipeline for mic / image / puzzle (IP elements). These exports add no microphone or photo SDK capability.

Lucide license (ISC): Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2022.

Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

Product details reuse the same pipeline for file-text parameters and shield-check service policies. The share-outline exception preserves the exact path and 34×34 viewBox from `../figma-consumer/share.svg`; only the white fill is replaced with a transparent interior and a 2.5-unit rounded black stroke. It is not a replacement arrow shape. Native exports remain 24/48/72 pixels. These are decorative alongside their accessible text controls; no shipping or service guarantee is encoded in an icon.
