import { afterEach, describe, expect, it, vi } from "vitest";
import { createFeedPlayback, type FeedPlayerPort } from "../src/platform/media/video/createFeedPlayback.ts";
import { createVoiceAdapter, type VoiceNativeBridge, type VoiceNativeResult } from "../spikes/consumer-media/src/createVoiceAdapter.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function player() {
  const source = deferred<void>();
  let callback: (event: { status: string }) => void = () => {};
  const remove = vi.fn();
  const port: FeedPlayerPort = {
    replaceAsync: vi.fn(() => source.promise), play: vi.fn(), pause: vi.fn(),
    addListener: vi.fn((_, listener) => { callback = listener; return { remove }; }),
  };
  return { port, source, remove, emit: (status: string) => callback({ status }) };
}
describe("video loading and recovery", () => {
  it("waits for readyToPlay instead of treating source assignment as readiness", async () => {
    const p = player(), error = vi.fn();
    const control = createFeedPlayback(p.port, "https://video.example/clip.mp4", true, error);
    p.source.resolve(); await p.source.promise;
    expect(p.port.play).not.toHaveBeenCalled();
    p.emit("readyToPlay"); expect(p.port.play).toHaveBeenCalledOnce();
    control.dispose(); expect(error).not.toHaveBeenCalled();
  });
  it("uses current visibility when loading completes, then pauses when obscured", () => {
    const p = player(), control = createFeedPlayback(p.port, "https://video.example/clip.mp4", true, vi.fn());
    control.setPlaying(false); p.emit("readyToPlay");
    expect(p.port.play).not.toHaveBeenCalled();
    control.setPlaying(true); expect(p.port.play).toHaveBeenCalledOnce();
    control.setPlaying(false); expect(p.port.pause).toHaveBeenCalledTimes(2);
    control.dispose();
  });
  it("bounds stalled initial loading, reports failure once and ignores late readiness", () => {
    vi.useFakeTimers();
    const p = player(), error = vi.fn();
    const control = createFeedPlayback(p.port, "https://video.example/clip.mp4", true, error);
    vi.advanceTimersByTime(19_999); expect(error).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1); expect(error).toHaveBeenCalledOnce();
    p.emit("readyToPlay"); p.emit("error");
    expect(p.port.play).not.toHaveBeenCalled(); expect(error).toHaveBeenCalledOnce();
    control.dispose();
  });
  it("bounds rebuffering without extending the deadline on repeated loading events", () => {
    vi.useFakeTimers();
    const p = player(), error = vi.fn();
    const control = createFeedPlayback(p.port, "https://video.example/clip.mp4", true, error);
    p.emit("readyToPlay"); p.emit("loading");
    vi.advanceTimersByTime(10_000); p.emit("loading");
    vi.advanceTimersByTime(10_000); expect(error).toHaveBeenCalledOnce();
    control.dispose();
  });
  it("handles rejected loads and ignores pending completion after disposal", async () => {
    vi.useFakeTimers();
    const p = player(), error = vi.fn();
    const control = createFeedPlayback(p.port, "https://video.example/clip.mp4", true, error);
    expect(control.dispose()).toBe(true); expect(p.remove).toHaveBeenCalledOnce();
    p.source.reject(new Error("offline")); await Promise.resolve();
    p.emit("readyToPlay"); vi.advanceTimersByTime(30_000);
    expect(p.port.play).not.toHaveBeenCalled(); expect(error).not.toHaveBeenCalled();
  });
  it("native playback errors become a recoverable failure and cleanup failures stay observable", () => {
    const p = player(), error = vi.fn();
    vi.mocked(p.port.play).mockImplementation(() => { throw new Error("decoder"); });
    const control = createFeedPlayback(p.port, "https://video.example/clip.mp4", true, error);
    p.emit("readyToPlay"); expect(error).toHaveBeenCalledOnce();
    p.remove.mockImplementation(() => { throw new Error("listener"); });
    expect(control.dispose()).toBe(false);
  });
  it("does not time out an off-screen preloaded video while paused and keeps native streaming without expo-video iOS disk cache", () => {
    vi.useFakeTimers();
    const p = player(), error = vi.fn();
    const control = createFeedPlayback(p.port, "https://video.example/next.mp4", false, error);
    expect(p.port.replaceAsync).toHaveBeenCalledWith({ uri: "https://video.example/next.mp4", useCaching: false });
    vi.advanceTimersByTime(60_000);
    expect(error).not.toHaveBeenCalled();
    control.setPlaying(true);
    vi.advanceTimersByTime(19_999);
    expect(error).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(error).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalledWith("timeout");
    control.dispose();
  });
});

function voice() {
  const result = deferred<VoiceNativeResult>();
  const removals = [vi.fn(), vi.fn()];
  const bridge: VoiceNativeBridge = {
    start: vi.fn(() => result.promise), finish: vi.fn(), cancel: vi.fn(),
    addListener: vi.fn(name => ({ remove: removals[name === "listening" ? 0 : 1] })),
  };
  return { result, removals, bridge };
}
describe("speech boundary recovery", () => {
  it("cleans the first listener and unlocks when the second registration fails", async () => {
    const v = voice(), adapter = createVoiceAdapter(v.bridge), request = { signal: new AbortController().signal, onListening: vi.fn() };
    vi.mocked(v.bridge.addListener).mockImplementationOnce(() => ({ remove: v.removals[0] }))
      .mockImplementationOnce(() => { throw new Error("registration failed"); });
    await expect(adapter.recognize(request)).rejects.toThrow("registration failed");
    expect(v.removals[0]).toHaveBeenCalledOnce(); expect(v.bridge.start).not.toHaveBeenCalled();
    const retry = adapter.recognize(request);
    v.result.resolve({ status: "recognized", text: "可重试" });
    await expect(retry).resolves.toBe("可重试");
  });
  it("cancel settles and cleans resources even if the native result never returns", async () => {
    const v = voice(), adapter = createVoiceAdapter(v.bridge), owner = new AbortController();
    const result = adapter.recognize({ signal: owner.signal, onListening: vi.fn() });
    await Promise.resolve();
    owner.abort();
    await expect(result).rejects.toMatchObject({ code: "interrupted" });
    expect(v.bridge.cancel).toHaveBeenCalledExactlyOnceWith("1");
    for (const remove of v.removals) expect(remove).toHaveBeenCalledOnce();
    vi.mocked(v.bridge.start).mockResolvedValue({ status: "failed", code: "busy" });
    await expect(adapter.recognize({ signal: new AbortController().signal, onListening: vi.fn() })).rejects.toMatchObject({ code: "busy" });
  });
  it("does not start the microphone if cancellation arrives before native dispatch", async () => {
    const v = voice(), owner = new AbortController();
    const result = createVoiceAdapter(v.bridge).recognize({ signal: owner.signal, onListening: vi.fn() });
    owner.abort();
    await expect(result).rejects.toMatchObject({ code: "interrupted" });
    expect(v.bridge.start).not.toHaveBeenCalled();
  });
  it("surfaces cancellation errors and still removes both listeners", async () => {
    const v = voice(), owner = new AbortController();
    vi.mocked(v.bridge.cancel).mockImplementation(() => { throw new Error("native unavailable"); });
    const result = createVoiceAdapter(v.bridge).recognize({ signal: owner.signal, onListening: vi.fn() });
    await Promise.resolve(); owner.abort();
    await expect(result).rejects.toMatchObject({ code: "failed" });
    for (const remove of v.removals) expect(remove).toHaveBeenCalledOnce();
  });
  it("removes the second listener and unlocks if first listener cleanup throws", async () => {
    const v = voice(), adapter = createVoiceAdapter(v.bridge);
    v.removals[0].mockImplementationOnce(() => { throw new Error("cleanup"); });
    const first = adapter.recognize({ signal: new AbortController().signal, onListening: vi.fn() });
    v.result.resolve({ status: "recognized", text: "语音" });
    await expect(first).rejects.toThrow("cleanup");
    expect(v.removals[1]).toHaveBeenCalledOnce();
    await expect(adapter.recognize({ signal: new AbortController().signal, onListening: vi.fn() })).resolves.toBe("语音");
  });
});
