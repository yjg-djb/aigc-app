import { vi } from "vitest";
import type { PublicProduct } from "../src/shared/catalog/publicCatalogTypes.ts";
import type { ReactNode } from "react";
const productUi = vi.hoisted(() => { vi.stubGlobal("require", () => 1); return { original: undefined as PublicProduct | undefined }; });
vi.mock("../src/features/commerce/useOriginalProduct.ts", () => ({ useOriginalProduct: () => ({ product: productUi.original, error: false, retry: vi.fn() }) }));
vi.mock("../src/features/market/useProductFavorite.ts", () => ({ useProductFavorite: () => ({ saved: false, busy: false, error: null, toggle: vi.fn() }) }));
vi.mock("../src/shared/ui/ConsumerSheet.tsx", () => ({ ConsumerSheet: ({ visible, children }: { visible: boolean; children: ReactNode }) => visible ? <div role="dialog">{children}</div> : null }));
vi.mock("../src/shared/ui/AppModal.tsx", () => ({ AppModal: ({ visible, children }: { visible: boolean; children: ReactNode }) => visible ? <div role="dialog">{children}</div> : null }));
vi.mock("../src/shared/ui/ShareSheet.tsx", () => ({ ShareSheet: () => null }));
vi.mock("../src/features/content/PublicEntityDetailScreen.tsx", () => ({ PublicEntityDetailScreen: () => null }));

export function productUiFixture() { return productUi; }
