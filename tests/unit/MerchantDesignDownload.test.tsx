import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MerchantDesignDownload } from "../../src/app/features/orders/MerchantDesignDownload";
const h = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn(), session: vi.fn(), listener: null as null | (() => void) }));
vi.mock("../../src/app/services/identity", () => ({ getCurrentSession: h.session, onAuthStateChange: (listener: () => void) => { h.listener = listener; return () => { h.listener = null; }; } }));
vi.mock("../../src/app/features/orders/merchantDesignDownloadApi", () => ({ readMerchantDesign: h.read, saveMerchantDesign: h.save }));
const props = { itemId: "b5000000-0000-4000-8000-000000000006", productName: "定制外套", eligible: true };
beforeEach(() => {
  vi.clearAllMocks(); window.history.replaceState({}, "", "/manage/store/orders");
  h.session.mockResolvedValue({ access_token: "synthetic-token", assuranceLevel: "aal2", user: { app_metadata: { role: "merchant" } } });
  h.read.mockResolvedValue({ blob: new Blob(["image"]), extension: "png", filename: "order.png" });
});
afterEach(() => { cleanup(); window.history.replaceState({}, "", "/"); });
it("only downloads on explicit click and blocks a second click while loading", async () => {
  render(<MerchantDesignDownload {...props} />); expect(h.read).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button")); fireEvent.click(screen.getByRole("button"));
  await screen.findByText("已发起下载，请查看浏览器下载记录。");
  expect(h.read).toHaveBeenCalledTimes(1); expect(h.save).toHaveBeenCalledTimes(1);
});
it("disables unpaid, refunded or foreign-order input", () => {
  render(<MerchantDesignDownload {...props} eligible={false} />);
  expect((screen.getByRole("button") as HTMLButtonElement).disabled).toBe(true); fireEvent.click(screen.getByRole("button")); expect(h.read).not.toHaveBeenCalled();
});
it("shows a retryable failure without saving any file", async () => {
  h.read.mockRejectedValueOnce(Error("资料暂不可读取")); render(<MerchantDesignDownload {...props} />);
  fireEvent.click(screen.getByRole("button")); await screen.findByText("资料暂不可读取"); expect(h.save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button")); await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
});
it.each(["logout", "unmount", "refund"])("discards late results after %s", async action => {
  let resolve!: (result: object) => void;
  h.read.mockImplementation(() => new Promise(done => { resolve = done; }));
  const view = render(<MerchantDesignDownload {...props} />); fireEvent.click(screen.getByRole("button"));
  await waitFor(() => expect(h.read).toHaveBeenCalledTimes(1));
  if (action === "logout") act(() => h.listener?.());
  else if (action === "unmount") view.unmount();
  else view.rerender(<MerchantDesignDownload {...props} eligible={false} />);
  await act(async () => resolve({ blob: new Blob(["late"]), filename: "late.png" }));
  expect(h.save).not.toHaveBeenCalled(); expect(h.read.mock.calls[0][2].aborted).toBe(true);
});
it("allows merchant store password login (aal1) to download production designs without aal2", async () => {
  h.session.mockResolvedValue({ access_token: "synthetic-aal1-token", assuranceLevel: "aal1", user: { app_metadata: { role: "merchant" } } });
  render(<MerchantDesignDownload {...props} />);
  fireEvent.click(screen.getByRole("button"));
  await screen.findByText("已发起下载，请查看浏览器下载记录。");
  expect(h.read).toHaveBeenCalledTimes(1);
  expect(h.save).toHaveBeenCalledTimes(1);
});
it("rejects consumer identity before reading", async () => {
  h.session.mockResolvedValue({ access_token: "consumer", assuranceLevel: "aal2", user: { app_metadata: { role: "consumer" } } });
  render(<MerchantDesignDownload {...props} />); fireEvent.click(screen.getByRole("button"));
  await screen.findByText("请使用店铺账号登录后下载定制生产图。"); expect(h.read).not.toHaveBeenCalled();
});
