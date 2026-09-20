import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createDesignerPurchaseClient } from "../src/shared/ai/designerPurchaseClient.ts";
import { DesignerPurchaseScreen } from "../src/features/commerce/DesignerPurchaseScreen.tsx";
import { designerPurchaseCopy as copy } from "../src/shared/messages/designerPurchase.ts";
import { designerUuid as id } from "./designer-fixtures.ts";

const gate = vi.hoisted(() => ({ active: true, revision: 0, requestWithMetadata: vi.fn() }));
vi.mock("../src/platform/navigation/ScreenFocus.tsx", () => ({ useScreenRequestGate: () => ({ active: gate.active, revision: gate.revision,
  isActive: () => gate.active, client: { requestWithMetadata: gate.requestWithMetadata } }) }));
const confirmed = { source: { version: 1 as const, accountId: id(1), projectId: id(2), agent: "creative" as const, id: id(3) },
  design: { taskId: id(4), taskVersion: 1, identitySha256: "a".repeat(64) }, confirmationId: id(5), replayed: false };
const context = { designVersionId: id(6), confirmationId: id(5), productId: id(7), storeId: id(8), variants: [{ id: id(9), name: "M 蓝色" }], variantRequired: true, validity: "quote_required" };
const selection = { designVersionId: id(6), variantId: id(9), quantity: 1 };
const quote = { ...selection, quoteVersion: "b".repeat(64), currency: "CNY", amountUnit: "CNY_fen", rules: { version: 1, mode: "fixed", fee_minor: 125, scope: "商家定制范围" },
  basePriceMinor: 1200, customizationFeeMinor: 125, unitPriceMinor: 1325, subtotalMinor: 1325, shippingFeeMinor: 250, totalMinor: 1575,
  delivery: { minimumDays: null, maximumDays: null, shippingMethod: "快递" }, validity: "revalidate_on_submission" };
beforeEach(() => { gate.active = true; gate.revision = 0; gate.requestWithMetadata.mockReset(); });
afterEach(cleanup);

it("binds requests to the confirmed source and rejects crossed or malformed prices", async () => {
  const requestWithMetadata = vi.fn().mockResolvedValue({ status: 200, data: { context } });
  const fence = vi.fn(), client = createDesignerPurchaseClient({ requestWithMetadata }, fence);
  expect(await client.context(confirmed)).toEqual(context);
  expect(requestWithMetadata).toHaveBeenCalledWith("/api/ai/designer/purchase-context", expect.objectContaining({ auth: "required", replayPolicy: "never", assertSessionBinding: fence,
    body: { confirmationId: id(5), generationId: id(3), ...confirmed.design } }));
  for (const patch of [{ quantity: 2 }, { variantId: id(10) }, { totalMinor: 1 }, { amountUnit: "yuan" }, { source: "private" }]) {
    requestWithMetadata.mockResolvedValue({ status: 200, data: { quote: { ...quote, ...patch } } });
    await expect(client.quote(selection)).rejects.toThrow();
  }
  requestWithMetadata.mockResolvedValue({ status: 200, data: { quote } });
  expect((await client.quote(selection)).totalMinor).toBe(1575);
});

it("lets the user select a SKU, obtain server prices, and clears prices on quantity edits", async () => {
  gate.requestWithMetadata.mockResolvedValueOnce({ status: 200, data: { context } }).mockResolvedValueOnce({ status: 200, data: { quote } });
  const view = render(<DesignerPurchaseScreen binding="synthetic-account-binding" confirmed={confirmed} onBack={() => {}} />);
  expect(gate.requestWithMetadata).not.toHaveBeenCalled();
  fireEvent.click(view.getByText(copy.load)); await waitFor(() => expect(view.getByText("M 蓝色")).toBeTruthy());
  fireEvent.click(view.getByText(copy.quote)); expect(gate.requestWithMetadata).toHaveBeenCalledTimes(1);
  fireEvent.click(view.getByText("M 蓝色")); fireEvent.click(view.getByText(copy.quote));
  await waitFor(() => expect(view.getByText("本次合计 ¥15.75")).toBeTruthy());
  expect(gate.requestWithMetadata.mock.calls[1]![1]).toMatchObject({ expectedSessionBinding: "synthetic-account-binding", body: selection });
  fireEvent.click(view.getByText(copy.more)); expect(view.queryByText("本次合计 ¥15.75")).toBeNull();
  expect(view.getByText(copy.pending)).toBeTruthy();
});

it("discards a late quote after focus loss and permits explicit recovery", async () => {
  let release!: (value: unknown) => void;
  gate.requestWithMetadata.mockResolvedValueOnce({ status: 200, data: { context } }).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const props = { binding: "synthetic-account-binding", confirmed, onBack: () => {} };
  const view = render(<DesignerPurchaseScreen {...props} />);
  fireEvent.click(view.getByText(copy.load)); await waitFor(() => expect(view.getByText("M 蓝色")).toBeTruthy());
  fireEvent.click(view.getByText("M 蓝色")); fireEvent.click(view.getByText(copy.quote));
  gate.active = false; gate.revision++; view.rerender(<DesignerPurchaseScreen {...props} />);
  await act(async () => { release({ status: 200, data: { quote } }); });
  gate.active = true; gate.revision++; view.rerender(<DesignerPurchaseScreen {...props} />);
  expect(view.queryByText("本次合计 ¥15.75")).toBeNull();
  gate.requestWithMetadata.mockRejectedValueOnce(Error("offline"));
  fireEvent.click(view.getByText(copy.quote)); await waitFor(() => expect(view.getByText(copy.failure)).toBeTruthy());
});
