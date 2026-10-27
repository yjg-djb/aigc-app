import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProfileConfirmedWorks } from "../src/features/profile/ProfileConfirmedWorks.tsx";
import { ConfirmedProductScreen } from "../src/features/commerce/ConfirmedProductScreen.tsx";
import { designerTask, designerUuid as id } from "./designer-fixtures.ts";
import { confirmedProductCopy as copy } from "../src/shared/messages/confirmedProduct.ts";
import type { ConfirmedDesign } from "../src/shared/ai/agentClient/types.ts";

const harness = vi.hoisted(() => ({ active: true, revision: 0, connect: vi.fn(), history: vi.fn(), getConfirmedWork: vi.fn(), requestWithMetadata: vi.fn() }));
const client = vi.hoisted(() => ({ requestWithMetadata: harness.requestWithMetadata }));
const isActive = vi.hoisted(() => () => harness.active);
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => ({ sessionBinding: "synthetic-session-account-A" }) }));
vi.mock("../src/platform/navigation/ScreenFocus.tsx", () => ({ useScreenRequestGate: () => ({ active: harness.active, revision: harness.revision, client, isActive }) }));
vi.mock("../src/shared/ai/agentClient/client.ts", () => ({ connectAgentAppClient: harness.connect }));
vi.mock("../src/features/agents/useCanvasImage.ts", () => ({ useCanvasImage: () => ({ preview: null, error: null, retry: vi.fn(), onImageError: vi.fn() }) }));
vi.mock("../src/features/commerce/DesignerPurchaseScreen.tsx", () => ({ DesignerPurchaseScreen: ({ confirmed }: { confirmed: ConfirmedDesign }) => <div data-testid="purchase-source">{confirmed.source.id}</div> }));
const saved = { ...designerTask(id(10)), state: "completed" as const, updatedAt: "2026-10-04T08:00:00.000Z" };
beforeEach(() => {
  harness.active = true; harness.revision = 0; harness.history.mockReset(); harness.getConfirmedWork.mockReset(); harness.connect.mockReset();
  harness.connect.mockResolvedValue({ history: harness.history, getConfirmedWork: harness.getConfirmedWork });
});
afterEach(cleanup);

it("reads confirmed private creations, opens the selected generation and paginates past display results", async () => {
  harness.history.mockResolvedValueOnce({ items: [saved, { ...saved, id: id(11), agent: "display" }], nextAfter: "next-page" })
    .mockResolvedValueOnce({ items: [{ ...saved, id: id(12) }], nextAfter: null });
  const onOpen = vi.fn(), view = render(<ProfileConfirmedWorks binding="synthetic-session-account-A" onOpen={onOpen} onCreate={vi.fn()} />);
  await waitFor(() => expect(view.getByRole("button", { name: `${copy.workTitle} 2026-10-04` })).toBeTruthy());
  expect(harness.history).toHaveBeenCalledWith({ creative: "confirmed" }, expect.any(AbortSignal));
  fireEvent.click(view.getByRole("button", { name: `${copy.workTitle} 2026-10-04` })); expect(onOpen).toHaveBeenCalledWith(id(10));
  fireEvent.click(view.getByText(copy.moreWorks));
  await waitFor(() => expect(view.getAllByRole("button", { name: `${copy.workTitle} 2026-10-04` })).toHaveLength(2));
  expect(harness.history).toHaveBeenLastCalledWith({ creative: "confirmed", after: "next-page" });
});

it("discards the old account's delayed list and rereads on focus return", async () => {
  let release!: (value: unknown) => void;
  harness.history.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const view = render(<ProfileConfirmedWorks binding="synthetic-session-account-A" onOpen={vi.fn()} onCreate={vi.fn()} />);
  await waitFor(() => expect(release).toBeTypeOf("function"));
  harness.history.mockResolvedValue({ items: [], nextAfter: null });
  view.rerender(<ProfileConfirmedWorks binding="synthetic-session-account-B" onOpen={vi.fn()} onCreate={vi.fn()} />);
  await act(async () => { release({ items: [saved], nextAfter: null }); });
  await waitFor(() => expect(view.getByText(copy.worksEmpty)).toBeTruthy());
  expect(view.queryByRole("button", { name: `${copy.workTitle} 2026-10-04` })).toBeNull();
  harness.active = false; harness.revision++; view.rerender(<ProfileConfirmedWorks binding="synthetic-session-account-B" onOpen={vi.fn()} onCreate={vi.fn()} />);
  harness.history.mockResolvedValue({ items: [saved], nextAfter: null });
  harness.active = true; harness.revision++; view.rerender(<ProfileConfirmedWorks binding="synthetic-session-account-B" onOpen={vi.fn()} onCreate={vi.fn()} />);
  await waitFor(() => expect(view.getByRole("button", { name: `${copy.workTitle} 2026-10-04` })).toBeTruthy());
});

it("resolves the owned confirmation before rendering a product and blocks stale detail responses", async () => {
  const actions = { binding: "synthetic-session-account-A", onBack: vi.fn(), onCart: vi.fn(), onAddresses: vi.fn(), onOrder: vi.fn() };
  let release!: (value: unknown) => void;
  harness.getConfirmedWork.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const view = render(<ConfirmedProductScreen {...actions} generationId={id(10)} />);
  await waitFor(() => expect(harness.getConfirmedWork).toHaveBeenCalledWith(id(10), expect.any(AbortSignal)));
  harness.getConfirmedWork.mockResolvedValue({ item: { ...saved, id: id(12) }, confirmed: { source: { id: id(12) }, confirmationId: id(30) } });
  view.rerender(<ConfirmedProductScreen {...actions} generationId={id(12)} />);
  await act(async () => { release({ item: saved, confirmed: { source: { id: id(10) }, confirmationId: id(31) } }); });
  await waitFor(() => expect(view.getByTestId("purchase-source").textContent).toBe(id(12)));
});
