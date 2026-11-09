import { act, cleanup, renderHook, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { ConsumerMediaProvider } from "../src/platform/media/ConsumerMediaProvider.tsx";
import { VoiceInputError, type ConsumerMediaRuntime, type FeedVideoProps } from "../src/platform/media/consumerMediaRuntime.tsx";
import { useVoiceInput } from "../src/platform/media/useVoiceInput.ts";
import { useShareAction } from "../src/platform/sharing/useShareAction.ts";
import { publicSharePayload } from "../src/platform/sharing/sharingContract.ts";
import { inVideoWindow, visibleVideoIndex } from "../src/platform/media/videoWindow.ts";
import { createVoiceAdapter, type VoiceNativeBridge, type VoiceNativeResult } from "../src/platform/media/voice/createVoiceAdapter.ts";
import { createSharingAdapter, validWechatConfiguration } from "../spikes/consumer-media/src/createSharingAdapter.ts";
import { AppState, nativeEvents } from "./native-test-boundary.tsx";
import { StoryMedia } from "../src/features/discover/StoryMedia.tsx";
import type { PublicContent } from "../src/shared/content/publicContentTypes.ts";
vi.mock("../src/shared/ui/RemoteImage.tsx", () => ({ RemoteImage: () => <span>cover</span> }));
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
function wrapper(runtime: Partial<ConsumerMediaRuntime>) { return ({ children }: { children: ReactNode }) => <ConsumerMediaProvider runtime={{ Video: null, voice: null, sharing: null, ...runtime }}>{children}</ConsumerMediaProvider>; }
function activity(value: string) { act(() => { AppState.currentState = value; nativeEvents.activity.forEach(listener => listener(value)); }); }
afterEach(() => { cleanup(); AppState.currentState = "active"; vi.restoreAllMocks(); });

describe("voice input lifecycle", () => {
  it("inserts one final transcript without auto-submitting; ignores repeated start", async () => {
    const final = deferred<string>(), onText = vi.fn();
    const recognize = vi.fn(async ({ onListening }: { onListening: () => void }) => { onListening(); return final.promise; });
    const hook = renderHook(() => useVoiceInput(true, onText), { wrapper: wrapper({ voice: { recognize, finish: vi.fn() } }) });
    act(() => { void hook.result.current.start(); void hook.result.current.start(); });
    expect(recognize).toHaveBeenCalledOnce(); expect(onText).not.toHaveBeenCalled();
    await act(async () => { final.resolve("  保留版型，改成蓝色  "); });
    expect(onText).toHaveBeenCalledExactlyOnceWith("保留版型，改成蓝色");
  });
  it("keeps permission prompts alive, but cancels on real background and drops late text", async () => {
    const final = deferred<string>(), onText = vi.fn(); let signal!: AbortSignal;
    const hook = renderHook(() => useVoiceInput(true, onText), { wrapper: wrapper({ voice: { recognize: async input => { signal = input.signal; return final.promise; }, finish: vi.fn() } }) });
    act(() => { void hook.result.current.start(); });
    activity("inactive"); expect(signal.aborted).toBe(false);
    activity("background"); expect(signal.aborted).toBe(true);
    await act(async () => { final.resolve("不可插入的旧识别"); });
    expect(onText).not.toHaveBeenCalled();
  });
  it("closing the sheet invalidates its in-flight transcript", async () => {
    const final = deferred<string>(), onText = vi.fn();
    const hook = renderHook(({ open }) => useVoiceInput(open, onText), { initialProps: { open: true }, wrapper: wrapper({ voice: { recognize: async () => final.promise, finish: vi.fn() } }) });
    act(() => { void hook.result.current.start(); }); hook.rerender({ open: false });
    await act(async () => { final.resolve("late"); }); expect(onText).not.toHaveBeenCalled();
  });
  it("distinguishes denied permission from missing speech and unavailable binary", async () => {
    const hook = renderHook(() => useVoiceInput(true, vi.fn()), { wrapper: wrapper({ voice: { recognize: async () => { throw new VoiceInputError("permission-denied"); }, finish: vi.fn() } }) });
    await act(async () => { await hook.result.current.start(); });
    expect(hook.result.current.state).toEqual({ status: "failed", code: "permission-denied" });
  });
  it("missing native runtime fails explicitly instead of reporting listening", async () => {
    const hook = renderHook(() => useVoiceInput(true, vi.fn()), { wrapper: wrapper({}) });
    await act(async () => { await hook.result.current.start(); });
    expect(hook.result.current.state).toEqual({ status: "failed", code: "unavailable" });
  });
  it("lets the owned native module distinguish a permission pause from actual background", async () => {
    const final = deferred<VoiceNativeResult>(), onText = vi.fn();
    const bridge: VoiceNativeBridge = { start: async () => final.promise, finish: vi.fn(), cancel: vi.fn(), addListener: () => ({ remove: vi.fn() }) };
    const hook = renderHook(() => useVoiceInput(true, onText), { wrapper: wrapper({ voice: createVoiceAdapter(bridge) }) });
    act(() => { void hook.result.current.start(); });
    activity("background"); // Android can pause while its OS permission activity is on top.
    expect(bridge.cancel).not.toHaveBeenCalled();
    activity("active");
    await act(async () => { final.resolve({ status: "recognized", text: "确认后再搜索" }); });
    expect(onText).toHaveBeenCalledExactlyOnceWith("确认后再搜索");
  });
  it("accepts native background interruption without inserting a transcript", async () => {
    const final = deferred<VoiceNativeResult>(), onText = vi.fn();
    const bridge: VoiceNativeBridge = { start: async () => final.promise, finish: vi.fn(), cancel: vi.fn(), addListener: () => ({ remove: vi.fn() }) };
    const hook = renderHook(() => useVoiceInput(true, onText), { wrapper: wrapper({ voice: createVoiceAdapter(bridge) }) });
    act(() => { void hook.result.current.start(); });
    activity("background");
    await act(async () => { final.resolve({ status: "failed", code: "interrupted" }); });
    expect(onText).not.toHaveBeenCalled();
    expect(hook.result.current.state).toEqual({ status: "failed", code: "interrupted" });
  });
  it("drops a native final result that races with background", async () => {
    const final = deferred<VoiceNativeResult>(), onText = vi.fn();
    const bridge: VoiceNativeBridge = { start: async () => final.promise, finish: vi.fn(), cancel: vi.fn(), addListener: () => ({ remove: vi.fn() }) };
    const hook = renderHook(() => useVoiceInput(true, onText), { wrapper: wrapper({ voice: createVoiceAdapter(bridge) }) });
    act(() => { void hook.result.current.start(); });
    activity("background");
    await act(async () => { final.resolve({ status: "recognized", text: "不填入" }); });
    expect(onText).not.toHaveBeenCalled();
    expect(hook.result.current.state).toEqual({ status: "idle" });
  });
  it("reports a device with no speech recognizer and keeps editing available", async () => {
    const bridge: VoiceNativeBridge = { start: async () => ({ status: "failed", code: "recognizer-unavailable" }), finish: vi.fn(), cancel: vi.fn(), addListener: () => ({ remove: vi.fn() }) };
    const onText = vi.fn();
    const hook = renderHook(() => useVoiceInput(true, onText), { wrapper: wrapper({ voice: createVoiceAdapter(bridge) }) });
    await act(async () => { await hook.result.current.start(); });
    expect(hook.result.current.state).toEqual({ status: "failed", code: "recognizer-unavailable" });
    expect(onText).not.toHaveBeenCalled();
  });
  it("native adapter fences old events, rejects concurrent capture and removes listener", async () => {
    const final = deferred<VoiceNativeResult>(), remove = vi.fn(), started = vi.fn();
    let event!: (value: { id: string }) => void;
    const bridge: VoiceNativeBridge = { start: vi.fn(async () => final.promise), finish: vi.fn(), cancel: vi.fn(), addListener: (name, callback) => { if (name === "listening") event = callback; return { remove }; } };
    const adapter = createVoiceAdapter(bridge), controller = new AbortController();
    const first = adapter.recognize({ signal: controller.signal, onListening: started });
    await expect(adapter.recognize({ signal: controller.signal, onListening: started })).rejects.toMatchObject({ code: "busy" });
    event({ id: "old" }); expect(started).not.toHaveBeenCalled();
    event({ id: "1" }); expect(started).toHaveBeenCalledOnce();
    adapter.finish(); expect(bridge.finish).toHaveBeenCalledWith("1");
    final.resolve({ status: "recognized", text: "hello" }); expect(await first).toBe("hello"); expect(remove).toHaveBeenCalledTimes(2);
  });
});

describe("public sharing boundaries", () => {
  const target = { kind: "product", id: "product-1", title: "外套" } as const;
  it("shares the public product web route, preserving the deployment base", () => {
    expect(publicSharePayload(target, "https://public.example/consumer/").url).toBe("https://public.example/consumer/products/product-1");
    expect(() => publicSharePayload({ kind: "private", title: "草稿" }, "https://public.example")).toThrow("private");
  });
  it.each(["http://example.com", "https://user:password@example.com", "https://example.com?token=a", "https://example.com/#private", null])("rejects unsafe or missing public landing base %s", base => {
    expect(() => publicSharePayload(target, base)).toThrow("configuration");
  });
  it("rejects path traversal and never shares a private asset URL", () => {
    expect(() => publicSharePayload({ ...target, id: "../secret" }, "https://public.example")).toThrow();
    expect(Object.keys(publicSharePayload(target, "https://public.example"))).toEqual(["title", "url"]);
  });
  it("serializes taps and cancels before the platform call if closed during preparation", async () => {
    const prepared = deferred<{ title: string; url: string }>(), perform = vi.fn();
    const prepare = vi.fn(async () => prepared.promise);
    const hook = renderHook(({ open }) => useShareAction(open, target), { initialProps: { open: true }, wrapper: wrapper({ sharing: { prepare, perform } }) });
    act(() => { void hook.result.current.run("copy-link"); void hook.result.current.run("copy-link"); });
    expect(prepare).toHaveBeenCalledOnce(); hook.rerender({ open: false });
    await act(async () => { prepared.resolve({ title: "外套", url: "https://public.example/products/product-1" }); });
    expect(perform).not.toHaveBeenCalled();
  });
  it("never invokes adapters for private work", async () => {
    const prepare = vi.fn(), perform = vi.fn();
    const hook = renderHook(() => useShareAction(true, { kind: "private", title: "私有草稿" }), { wrapper: wrapper({ sharing: { prepare, perform } }) });
    await act(async () => { await hook.result.current.run("wechat"); }); expect(prepare).not.toHaveBeenCalled();
  });
  it("does not report a saved poster when Android has no admitted QR encoder", async () => {
    const assets = { copyLink: vi.fn(async () => {}), savePoster: vi.fn(async () => "unavailable" as const), cancelPoster: vi.fn() };
    const adapter = createSharingAdapter({ webBase: "https://public.example", assets, wechat: null, wechatConfiguration: null });
    const payload = await adapter.prepare(target);
    expect(await adapter.perform("save-poster", payload, new AbortController().signal)).toEqual({ status: "failed", code: "unavailable" });
  });
  it("does not pretend WeChat is configured; copy and poster use their actual bridges", async () => {
    const assets = { copyLink: vi.fn(async () => {}), savePoster: vi.fn(async () => "saved" as const), cancelPoster: vi.fn() };
    const adapter = createSharingAdapter({ webBase: "https://public.example", assets, wechat: null, wechatConfiguration: null });
    const payload = await adapter.prepare(target), signal = new AbortController().signal;
    expect(await adapter.perform("wechat", payload, signal)).toEqual({ status: "failed", code: "configuration" });
    expect(await adapter.perform("copy-link", payload, signal)).toEqual({ status: "copied" });
    expect(assets.copyLink).toHaveBeenCalledExactlyOnceWith(payload.url);
    expect(await adapter.perform("save-poster", payload, signal)).toEqual({ status: "saved" });
    expect(validWechatConfiguration(null)).toBe(false);
  });
});

describe("feed player ownership", () => {
  it("bounds a 30-item feed to at most three native players", () => {
    for (let active = 0; active < 30; active++) {
      const window = Array.from({ length: 30 }, (_, index) => index).filter(index => inVideoWindow(index, active));
      expect(window.length).toBeLessThanOrEqual(3); expect(window).toContain(active);
    }
    expect(inVideoWindow(-1, 0)).toBe(false);
    expect(visibleVideoIndex(-100, 800, 30)).toBe(0);
    expect(visibleVideoIndex(99999, 800, 30)).toBe(29);
  });
  it("mounts only the window, plays just the active row and releases on background", () => {
    const players = new Map<string, boolean>();
    function Video(props: FeedVideoProps) { players.set(props.uri, props.playing); return <span>{props.uri}</span>; }
    const content = (index: number) => ({ id: String(index), kind: "video", coverUrl: null, title: "视频", videoUrl: "https://cdn.example/" + index + ".mp4" } as PublicContent);
    const view = render(<ConsumerMediaProvider runtime={{ Video, voice: null, sharing: null }}>{Array.from({ length: 6 }, (_, index) => <StoryMedia key={index} content={content(index)} inWindow={inVideoWindow(index, 2)} active={index === 2} obscured={false} />)}</ConsumerMediaProvider>);
    expect(players.size).toBe(3); expect([...players.values()].filter(Boolean)).toHaveLength(1);
    activity("background"); expect(view.queryByText("https://cdn.example/2.mp4")).toBeNull();
  });
  it("a tap pause ends when the page stops being current, so a video swiped back to plays on from its position (2026-11-09)", () => {
    let props: FeedVideoProps | null = null;
    function Video(next: FeedVideoProps) { props = next; return <span>video</span>; }
    const item = { id: "p", kind: "video", coverUrl: null, title: "视频", videoUrl: "https://cdn.example/p.mp4", publicationVersion: 1 } as PublicContent;
    const memory = new Map<string, { paused: boolean; position: number }>();
    const media = (current: boolean) => <ConsumerMediaProvider runtime={{ Video, voice: null, sharing: null }}>
      <StoryMedia content={item} inWindow active={current} current={current} obscured={false} memory={memory} /></ConsumerMediaProvider>;
    const view = render(media(true));
    act(() => props!.onProgress?.(4, true));
    act(() => view.getByRole("button", { name: "暂停视频" }).click());
    expect(props!.playing).toBe(false);
    expect(memory.get("p:1:https://cdn.example/p.mp4")).toEqual({ paused: true, position: 4 });
    view.rerender(media(false));  // Swiped away.
    expect(memory.get("p:1:https://cdn.example/p.mp4")).toEqual({ paused: false, position: 4 });
    view.rerender(media(true));   // Swiped back: playing again, from the same position.
    expect(props!.playing).toBe(true);
    // Outside the feed (no `current`), a pause is kept as before.
    cleanup(); memory.clear();
    const kept = (active: boolean) => <ConsumerMediaProvider runtime={{ Video, voice: null, sharing: null }}><StoryMedia content={item} inWindow active={active} obscured={false} memory={memory} /></ConsumerMediaProvider>;
    const other = render(kept(true));
    act(() => other.getByRole("button", { name: "暂停视频" }).click());
    other.rerender(kept(false)); other.rerender(kept(true));
    expect(props!.playing).toBe(false);
  });
  it("keeps the cover over a video until playback is past its black opening frame (iOS 29, 2026-11-04)", () => {
    vi.useFakeTimers();
    try {
      let props: FeedVideoProps | null = null;
      function Video(next: FeedVideoProps) { props = next; return <span>video</span>; }
      const opacity = () => Object.assign({}, ...[props!.style].flat(Infinity)).opacity;
      const item = { id: "v", kind: "video", coverUrl: "https://cdn.example/v.jpg", title: "视频", videoUrl: "https://cdn.example/v.mp4", publicationVersion: 1 } as PublicContent;
      const media = (active: boolean, memory?: Map<string, { paused: boolean; position: number }>) =>
        <ConsumerMediaProvider runtime={{ Video, voice: null, sharing: null }}><StoryMedia content={item} inWindow active={active} obscured={false} memory={memory} /></ConsumerMediaProvider>;
      // A preloaded neighbour renders frame 0 (black) but stays under the cover while it is not playing.
      const view = render(media(false));
      act(() => props!.onReady());
      act(() => vi.advanceTimersByTime(1000));
      expect(opacity()).toBe(0);
      // Swiped to: revealed once it has been playing for a moment, not at the first frame.
      view.rerender(media(true));
      act(() => vi.advanceTimersByTime(200));
      expect(opacity()).toBe(0);
      act(() => vi.advanceTimersByTime(60));
      expect(opacity()).toBe(1);
      cleanup();
      // Playback reported past the opening frames reveals at once.
      render(media(true));
      act(() => props!.onReady());
      act(() => props!.onProgress?.(0.2, true));
      expect(opacity()).toBe(1);
      cleanup();
      // A resumed video starts mid-clip: revealed at its first frame.
      render(media(false, new Map([["v:1:https://cdn.example/v.mp4", { paused: false, position: 3 }]])));
      act(() => props!.onReady());
      expect(opacity()).toBe(1);
    } finally { vi.useRealTimers(); }
  });
});
