import { Suspense } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MerchantDesignDownload } from "../../src/app/features/orders/MerchantDesignDownload";

const h = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn(), session: vi.fn(), listeners: new Set<() => void>() }));
vi.mock("../../src/app/services/identity", () => ({
  getCurrentSession: h.session,
  onAuthStateChange: (listener: () => void) => { h.listeners.add(listener); return () => h.listeners.delete(listener); },
}));
vi.mock("../../src/app/features/orders/merchantDesignDownloadApi", () => ({ readMerchantDesign: h.read, saveMerchantDesign: h.save }));
const props = { itemId: "b5000000-0000-4000-8000-000000000006", productName: "定制外套", eligible: true };
const nextProps = { ...props, itemId: "b5000000-0000-4000-8000-000000000007", productName: "定制衬衫" };
const session = { access_token: "synthetic-token", assuranceLevel: "aal2", user: { app_metadata: { role: "merchant" } } };
const file = { blob: new Blob(["image"]), extension: "png", filename: "order.png" };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
beforeEach(() => {
  vi.resetAllMocks(); h.listeners.clear(); vi.useFakeTimers();
  window.history.replaceState({}, "", "/manage/store/orders");
  h.session.mockResolvedValue(session); h.read.mockResolvedValue(file);
});
afterEach(() => { cleanup(); vi.useRealTimers(); window.history.replaceState({}, "", "/"); });
async function click() { await act(async () => fireEvent.click(screen.getByRole("button"))); }

describe("production download lifecycle", () => {
  it.each(["session", "file"])("releases a stalled %s operation after 30 seconds without waiting for its promise", async step => {
    const stalled = deferred<unknown>(); h[step === "session" ? "session" : "read"].mockReturnValueOnce(stalled.promise);
    render(<MerchantDesignDownload {...props} />); await click();
    expect(screen.getByRole("button")).toBeDisabled();
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(screen.getByRole("button")).toBeEnabled();
    expect(screen.getByRole("status")).toHaveTextContent("读取已取消或超时");
    expect(h.listeners.size).toBe(0);
    await click(); expect(h.save).toHaveBeenCalledExactlyOnceWith(file);
    await act(async () => stalled.resolve(step === "session" ? session : { ...file, filename: "late.png" }));
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent("已发起下载");
  });

  it.each(["resolve", "reject"])("lets a new item download immediately and discards the old %s", async outcome => {
    const old = deferred<typeof file>(); h.read.mockReturnValueOnce(old.promise);
    const view = render(<MerchantDesignDownload {...props} />); await click();
    const oldSignal = h.read.mock.calls[0][2] as AbortSignal;
    view.rerender(<MerchantDesignDownload {...nextProps} />);
    expect(oldSignal.aborted).toBe(true);
    expect(screen.getByRole("button")).toBeEnabled();
    expect(screen.queryByRole("status")).toBeNull();
    await click(); expect(h.read).toHaveBeenLastCalledWith(nextProps.itemId, expect.any(Object), expect.any(AbortSignal));
    expect(h.save).toHaveBeenCalledExactlyOnceWith(file);
    await act(async () => { if (outcome === "resolve") old.resolve({ ...file, filename: "old.png" }); else old.reject(Error("old file failed")); });
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent("已发起下载");
  });

  it.each(["item", "eligibility"])("clears a previous success message when %s changes", async changed => {
    const view = render(<MerchantDesignDownload {...props} />); await click();
    expect(screen.getByRole("status")).toHaveTextContent("已发起下载");
    view.rerender(<MerchantDesignDownload {...(changed === "item" ? nextProps : { ...props, eligible: false })} />);
    expect(screen.queryByRole("status")).toBeNull();
    expect(h.save).toHaveBeenCalledTimes(1);
  });

  it("unsubscribes immediately on unmount even if identity lookup never finishes", async () => {
    const identity = deferred<typeof session>(); h.session.mockReturnValueOnce(identity.promise);
    const view = render(<MerchantDesignDownload {...props} />); await click();
    expect(h.listeners.size).toBe(1); view.unmount();
    expect(h.listeners.size).toBe(0); expect(vi.getTimerCount()).toBe(0);
    await act(async () => identity.resolve(session)); expect(h.read).not.toHaveBeenCalled();
  });

  it("releases a stalled lookup immediately when identity changes", async () => {
    const identity = deferred<typeof session>(); h.session.mockReturnValueOnce(identity.promise);
    render(<MerchantDesignDownload {...props} />); await click();
    act(() => { for (const listener of [...h.listeners]) listener(); });
    expect(screen.getByRole("button")).toBeEnabled(); expect(h.listeners.size).toBe(0);
    await act(async () => identity.resolve(session)); expect(h.read).not.toHaveBeenCalled();
  });

  it("does not hand off a private file after leaving the store domain", async () => {
    const old = deferred<typeof file>(); h.read.mockReturnValueOnce(old.promise);
    render(<MerchantDesignDownload {...props} />); await click();
    window.history.replaceState({}, "", "/manage/platform/orders");
    await act(async () => old.resolve(file));
    expect(h.save).not.toHaveBeenCalled(); expect(screen.getByRole("button")).toBeEnabled();
    expect(screen.getByRole("status")).not.toHaveTextContent("已发起下载");
  });

  it.each(["resolve", "reject"])("keeps a replacement download busy and subscribed when the old request has a late %s", async outcome => {
    const old = deferred<typeof file>(), next = deferred<typeof file>();
    h.read.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
    const view = render(<MerchantDesignDownload {...props} />); await click();
    const oldScope = h.read.mock.calls[0][1] as { isCurrent: () => boolean };
    view.rerender(<MerchantDesignDownload {...nextProps} />); await click();
    const nextScope = h.read.mock.calls[1][1] as { isCurrent: () => boolean };
    await act(async () => { if (outcome === "resolve") old.resolve(file); else old.reject(Error("old file failed")); });
    expect(oldScope.isCurrent()).toBe(false); expect(nextScope.isCurrent()).toBe(true);
    expect(screen.getByRole("button")).toBeDisabled(); expect(h.listeners.size).toBe(1);
    expect(vi.getTimerCount()).toBe(1); expect(h.save).not.toHaveBeenCalled();
    await act(async () => next.resolve(file));
    expect(h.save).toHaveBeenCalledExactlyOnceWith(file); expect(h.listeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0); expect(screen.getByRole("button")).toBeEnabled();
  });

  it("keeps ineligible input blocked after cancelling its outstanding lookup", async () => {
    const identity = deferred<typeof session>(); h.session.mockReturnValueOnce(identity.promise);
    const view = render(<MerchantDesignDownload {...props} />); await click();
    view.rerender(<MerchantDesignDownload {...props} eligible={false} />);
    expect(screen.getByRole("button")).toBeDisabled(); expect(h.listeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => identity.resolve(session));
    expect(h.read).not.toHaveBeenCalled(); expect(h.save).not.toHaveBeenCalled();
  });

});

it("allows a fresh download after a suspended subtree is hidden and shown again", async () => {
  const pending = deferred<typeof file>(); h.read.mockReturnValueOnce(pending.promise);
  const never = new Promise<never>(() => {});
  function Gate({ hidden }: { hidden: boolean }) { if (hidden) throw never; return null; }
  const tree = (hidden: boolean) => <Suspense fallback={<p>loading another section</p>}><MerchantDesignDownload {...props} /><Gate hidden={hidden} /></Suspense>;
  const view = render(tree(false)); await click();
  view.rerender(tree(true));
  expect(h.listeners.size).toBe(0);
  view.rerender(tree(false));
  expect(screen.getByRole("button")).toBeEnabled();
  await click(); expect(h.save).toHaveBeenCalledExactlyOnceWith(file);
  await act(async () => pending.resolve({ ...file, filename: "old.png" }));
  expect(h.save).toHaveBeenCalledTimes(1);
});
