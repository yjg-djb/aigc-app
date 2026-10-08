# Product detail information layout — 2026-10-08

User authorization: group the variant rail with the hero; separate price/name/description; remove the standalone specification row; show product facts, fulfillment, service policies and reviews with outline icons. Keep buying through the existing specification sheet. This is source work, not a new binary authorization.

## Baseline and implementation

- Active branch: `codex/mobile-ux-3-20260919`.
- Baseline: `9656e34d4d74f05e221305d6446e825bcca9427f`.
- Checkpoint: `checkpoint/product-detail-information-20261008`.
- Preserved prior uncommitted build records, build helper and two test-boundary corrections. They are outside this UI commit.
- Full-width media group contains the unchanged square hero and the rail underneath. The rail has its own natural height; it never overlays or resizes the image. A stable shared neutral surface avoids runtime color-sampling flashes.
- Independent white summary uses shared typography tokens: price 22/28, name 17/24, description 15/22, with a 6-point gap and 16-point section padding at default text size.
- The dedicated information component reads existing typed product/commerce data: category, store where available, customization capability, delivery range, shipping method/fee and after-sales policy. Missing fulfillment metadata is explicitly pending; an empty shipping method with fee 0 no longer invents free shipping. Seed-only operational annotations remain filtered as before.
- Reviews remain the authoritative paginated/virtualized API collection. Empty results say no buyer reviews. No review counts, ratings, addresses or shipping guarantees were fabricated.
- Standalone specs body row removed; rail All, add-to-cart and Buy retain their existing specification sheet and exact SKU selection.
- Header sharing preserves the original Figma share silhouette with a transparent interior and black outline; file-text and shield-check remain the information icons. No dependency/native configuration change. The header gains a solid surface while scrolling so controls do not overlap visible copy.

## Validation

- Mobile TypeScript: pass.
- `pnpm check:mobile-guardrails`: pass; existing native candidate/device acceptance notices unchanged.
- Focused product detail/presentation/variant/cart tests: 41 passed.
- Mobile contracts: 941 passed, zero failed/skipped.
- Architecture guard: 537 modules checked, pass.
- DOM layout preview: six scenarios, no page errors or document horizontal overflow. 375×812, 430×932, 375×667 at font scale 2, 812×375 landscape, missing-data scenario, T-shirt scenario. Reduced motion enabled. Confirm controls remain visible and route to the existing purchase callback.
- Manually inspected default/empty-data/T-shirt and large-text screenshots. Real-device rendering, native fonts, VoiceOver/TalkBack and installation acceptance remain unverified; these local DOM fixtures do not replace them. Existing app uses fixed light design tokens; no dark-theme support is claimed.

## Preview evidence

`detail-shirt.png` and `information-shirt.png` show the new hierarchy using a local T-shirt product fixture. Necklace screenshots exercise multiple colors, missing images and sample fulfillment/reviews. Fixture reviews are explicitly local layout examples and were never written to the server. These screenshots approximate RN layout using a DOM boundary; outline vectors are the committed source assets, while the existing footer raster assets and callbacks are reused. Network/state are replaced at their boundaries.

`results.json` records hero/rail/summary positions and purchase button bounds. The preview harness is `.tmp/product-detail-information-visual/`, derived from the prior variant layout harness. Preview command: `node node_modules/vite/bin/vite.js --config .tmp/product-detail-information-visual/vite.config.ts`; checks: `node .tmp/product-detail-information-visual/capture.mjs`.

## Release and rollback

No server changes, database writes, installation build or quota usage occurred. Already delivered iOS 21 and Android 14 packages predate this change. Include this commit in a separately authorized future build.

To undo, review and revert the product-detail-information implementation commit against the baseline tag; do not reset or clean the worktree. This is a client-only change and does not roll back any live data or prior unrelated work.

## Share icon correction

The user clarified that the original filled arrow must become hollow, retaining its shape. Replaced the mistakenly substituted Lucide forward glyph with `share-outline`: the exact original `figma-consumer/share.svg` path and viewBox, fill none, rounded 2.5-unit stroke. Position, 24-point size and click behavior are unchanged. The original source remains untouched; 1x/2x/3x assets are exported. Removed the unused substitute glyph.

`share-outline-corrected.png` shows the corrected icon on white. Earlier page screenshots above predate this icon-only correction. Path equality verified against the original SVG; mobile types, guardrails and 13 existing product-action tests passed. Baseline: `3d8d60c62b4b54b6d029e1b57caa3d7ddd825bac`; checkpoint: `checkpoint/product-share-hollow-20261008`. No installation build.
