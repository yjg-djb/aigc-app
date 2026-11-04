import { act, cleanup, fireEvent, render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({ module: null as unknown }));
vi.mock("expo", () => ({ requireOptionalNativeModule: (name: string) => name === "IdoVoiceInput" ? native.module : null }));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://staging.fcztcx.com/mobile-candidate/app-api" } }));
vi.mock("../src/shared/accessibility/useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("../src/platform/media/openApplicationSettings.ts", () => ({ openApplicationSettings: vi.fn(async () => undefined) }));

import { ConsumerMediaProvider } from "../src/platform/media/ConsumerMediaProvider.tsx";
import { VoiceInputError, type VoiceInputAdapter } from "../src/platform/media/consumerMediaRuntime.tsx";
import { CANCEL_DISTANCE, useHoldToTalk, type HoldToTalk } from "../src/features/create/useHoldToTalk.ts";
import { VoiceHoldOverlay } from "../src/features/create/VoiceHoldOverlay.tsx";
import { voiceRuntimeAllowed } from "../src/platform/media/voice/voiceRuntimePolicy.ts";
import { mediaCopy } from "../src/shared/messages/media.zh-CN.ts";

const copy = mediaCopy.voice;
function deferred<T>() { let resolve!: (value: T) => void, reject!: (error: unknown) => void; const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject }; }
/** A recognizer that opens the microphone at once and returns its transcript when finished. */
function recognizer() {
  const final = deferred<string>(); let signal!: AbortSignal;
  const adapter: VoiceInputAdapter = {
    recognize: vi.fn(async input => { signal = input.signal; input.onListening(); return final.promise; }),
    finish: vi.fn(() => final.resolve("  改成雪山图案  ")),
  };
  return { adapter, final, aborted: () => signal?.aborted === true };
}
const wrapper = (voice: VoiceInputAdapter | null) => ({ children }: { children: ReactNode }) =>
  <ConsumerMediaProvider runtime={{ Video: null, voice, sharing: null }}>{children}</ConsumerMediaProvider>;
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("hold to talk controller", () => {
  it("hold listens, release turns speech into text once, and nothing is submitted", async () => {
    const voice = recognizer(), onText = vi.fn();
    const hook = renderHook(() => useHoldToTalk(onText), { wrapper: wrapper(voice.adapter) });
    await act(async () => { hook.result.current.begin(); });
    expect(hook.result.current).toMatchObject({ phase: "holding", status: "listening", cancelling: false });
    await act(async () => { hook.result.current.release(); });
    expect(voice.adapter.finish).toHaveBeenCalledOnce();
    expect(onText).toHaveBeenCalledExactlyOnceWith("改成雪山图案");
    expect(hook.result.current.phase).toBe("idle");
  });

  it("sliding up past the cancel distance discards the recording; sliding back keeps it", async () => {
    const voice = recognizer(), onText = vi.fn();
    const hook = renderHook(() => useHoldToTalk(onText), { wrapper: wrapper(voice.adapter) });
    await act(async () => { hook.result.current.begin(); });
    act(() => hook.result.current.move(-CANCEL_DISTANCE));
    expect(hook.result.current.cancelling).toBe(true);
    act(() => hook.result.current.move(-10));
    expect(hook.result.current.cancelling).toBe(false);
    act(() => hook.result.current.move(-CANCEL_DISTANCE - 20));
    await act(async () => { hook.result.current.release(); });
    expect(voice.aborted()).toBe(true);
    expect(voice.adapter.finish).not.toHaveBeenCalled();
    await act(async () => { voice.final.resolve("迟到的识别"); });
    expect(onText).not.toHaveBeenCalled();
    expect(hook.result.current.phase).toBe("idle");
  });

  it("with the release panel measured, leaving the panel (above its top edge) is what selects cancel", async () => {
    const voice = recognizer(), onText = vi.fn();
    const hook = renderHook(() => useHoldToTalk(onText), { wrapper: wrapper(voice.adapter) });
    await act(async () => { hook.result.current.begin(); });
    act(() => hook.result.current.setCancelBoundary(600));
    act(() => hook.result.current.move(-CANCEL_DISTANCE - 20, 610));  // Far up, still inside the panel.
    expect(hook.result.current.cancelling).toBe(false);
    act(() => hook.result.current.move(-30, 590));  // A little up, but above the panel.
    expect(hook.result.current.cancelling).toBe(true);
    act(() => hook.result.current.setCancelBoundary(null));
    act(() => hook.result.current.move(-30, 590));  // Unmeasured: the travel distance decides again.
    expect(hook.result.current.cancelling).toBe(false);
    await act(async () => { hook.result.current.release(); });
    expect(onText).toHaveBeenCalledExactlyOnceWith("改成雪山图案");
  });

  it("releasing before the microphone opens cancels and briefly explains how to hold", async () => {
    vi.useFakeTimers();
    const pending = deferred<string>();
    const adapter: VoiceInputAdapter = { recognize: vi.fn(async () => pending.promise), finish: vi.fn() };
    const hook = renderHook(() => useHoldToTalk(vi.fn()), { wrapper: wrapper(adapter) });
    await act(async () => { hook.result.current.begin(); });
    expect(hook.result.current.status).toBe("starting");
    await act(async () => { hook.result.current.release(); });
    expect(hook.result.current.phase).toBe("short");
    act(() => vi.advanceTimersByTime(1400));
    expect(hook.result.current.phase).toBe("idle");
  });

  it("keeps a failure visible after the finger lifts until dismissed", async () => {
    const adapter: VoiceInputAdapter = { recognize: vi.fn(async () => { throw new VoiceInputError("permission-denied"); }), finish: vi.fn() };
    const hook = renderHook(() => useHoldToTalk(vi.fn()), { wrapper: wrapper(adapter) });
    await act(async () => { hook.result.current.begin(); });
    expect(hook.result.current.failure).toBe("permission-denied");
    act(() => hook.result.current.release());
    expect(hook.result.current).toMatchObject({ phase: "settling", failure: "permission-denied" });
    act(() => hook.result.current.dismiss());
    expect(hook.result.current).toMatchObject({ phase: "idle", failure: null });
  });

  it("fails explicitly when the build has no voice module", async () => {
    const hook = renderHook(() => useHoldToTalk(vi.fn()), { wrapper: wrapper(null) });
    await act(async () => { hook.result.current.begin(); });
    expect(hook.result.current.failure).toBe("unavailable");
  });
});

describe("hold to talk overlay", () => {
  const state = (overrides: Partial<HoldToTalk>): HoldToTalk => ({ phase: "holding", cancelling: false, tapMode: false, status: "listening", failure: null,
    begin: vi.fn(), move: vi.fn(), release: vi.fn(), dismiss: vi.fn(), setCancelBoundary: vi.fn(), ...overrides });

  it("shows release-to-text while held, release-to-cancel after sliding up, and nothing when idle", () => {
    expect(render(<VoiceHoldOverlay hold={state({ phase: "idle" })} />).container.textContent).toBe("");
    cleanup();
    const held = render(<VoiceHoldOverlay hold={state({})} />);
    for (const text of [copy.listening, copy.releaseToText, copy.slideToCancel]) expect(held.getByText(text)).toBeDefined();
    expect(held.queryAllByRole("button")).toHaveLength(0);  // A held finger owns the gesture; nothing here takes touches.
    // Approved 2026-11-04: no cancel button (leaving the panel cancels) and no disclosure line under the bubble.
    expect(held.queryByText(copy.cancelHold)).toBeNull();
    expect(held.container.textContent).not.toContain("不保存录音");
    cleanup();
    const cancelling = render(<VoiceHoldOverlay hold={state({ cancelling: true })} />);
    expect(cancelling.getAllByText(copy.releaseToCancel)).toHaveLength(1);
    expect(cancelling.queryByText(copy.slideToCancel)).toBeNull();
    expect(cancelling.getByText(copy.releaseCancelShort)).toBeDefined();
  });

  it("offers finish and cancel buttons for a screen-reader start", () => {
    const hold = state({ tapMode: true });
    const view = render(<VoiceHoldOverlay hold={hold} />);
    fireEvent.click(view.getByRole("button", { name: copy.finishHold }));
    expect(hold.release).toHaveBeenLastCalledWith(false);
    fireEvent.click(view.getByRole("button", { name: copy.cancelHold }));
    expect(hold.release).toHaveBeenLastCalledWith(true);
  });

  it("explains a denied permission with a settings entry, and dismisses", () => {
    const hold = state({ phase: "settling", status: "failed", failure: "permission-denied" });
    const view = render(<VoiceHoldOverlay hold={hold} />);
    expect(view.getByText(copy.errors["permission-denied"])).toBeDefined();
    fireEvent.click(view.getByRole("button", { name: copy.settings }));
    expect(hold.dismiss).toHaveBeenCalledOnce();
    cleanup();
    const unavailable = render(<VoiceHoldOverlay hold={state({ phase: "settling", status: "failed", failure: "recognizer-unavailable" })} />);
    expect(unavailable.getByText(copy.errors["recognizer-unavailable"])).toBeDefined();
    expect(unavailable.queryByRole("button", { name: copy.settings })).toBeNull();
  });
});

describe("main voice assembly", () => {
  it("allows only the two internal platforms on the candidate host", () => {
    for (const os of ["ios", "android"]) expect(voiceRuntimeAllowed(os, "https://staging.fcztcx.com/mobile-candidate/app-api")).toBe(true);
    expect(voiceRuntimeAllowed("web", "https://staging.fcztcx.com/mobile-candidate/app-api")).toBe(false);
    expect(voiceRuntimeAllowed("ios", "https://production.invalid")).toBe(false);
    expect(voiceRuntimeAllowed("android", null)).toBe(false);
  });

  it("wraps the owned native module when present and is null without it", async () => {
    native.module = { start: vi.fn(async () => ({ status: "recognized", text: "你好" })), finish: vi.fn(), cancel: vi.fn(), addListener: () => ({ remove: vi.fn() }) };
    vi.resetModules();
    const present = await import("../src/platform/media/voice/mainVoiceInput.ts");
    expect(present.mainVoiceInput).not.toBeNull();
    await expect(present.mainVoiceInput!.recognize({ signal: new AbortController().signal, onListening: vi.fn() })).resolves.toBe("你好");
    native.module = null;
    vi.resetModules();
    expect((await import("../src/platform/media/voice/mainVoiceInput.ts")).mainVoiceInput).toBeNull();
  });
});
