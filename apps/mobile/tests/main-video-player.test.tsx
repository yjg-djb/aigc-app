import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEffect, useRef } from "react";
import { MainVideoProvider } from "../src/platform/media/video/MainVideoProvider.tsx";
import { videoRuntimeAllowed } from "../src/platform/media/video/videoRuntimePolicy.ts";
import { useConsumerMedia } from "../src/platform/media/consumerMediaRuntime.tsx";
import { StoryMedia } from "../src/features/discover/StoryMedia.tsx";
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus.tsx";
import { inVideoWindow } from "../src/platform/media/videoWindow.ts";
import type { PublicContent } from "../src/shared/content/publicContentTypes.ts";
import { AppState, nativeEvents } from "./native-test-boundary.tsx";

type FakePlayer = {
  uri: string; live: boolean; playing: boolean;
  play: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn>;
  replaceAsync: ReturnType<typeof vi.fn>; addListener: ReturnType<typeof vi.fn>;
  emit: (status: string) => void;
};
const native = vi.hoisted(() => ({ players: [] as FakePlayer[] }));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({
  mobileApiConfiguration: { status: "configured", baseUrl: "https://staging.fcztcx.com/mobile-candidate/app-api" },
}));
vi.mock("../src/shared/ui/RemoteImage.tsx", () => ({ RemoteImage: () => <span>cover</span> }));
vi.mock("expo-video", () => ({
  useVideoPlayer: (_source: null, setup: (player: FakePlayer) => void) => {
    const ref = useRef<FakePlayer | null>(null);
    if (!ref.current) {
      let callback: ((event: { status: string }) => void) | undefined;
      const player: FakePlayer = {
        uri: "", live: true, playing: false,
        play: vi.fn(() => { player.playing = true; }), pause: vi.fn(() => { player.playing = false; }),
        replaceAsync: vi.fn(async (source: { uri: string }) => { player.uri = source.uri; }),
        addListener: vi.fn((_name: string, listener: (event: { status: string }) => void) => {
          callback = listener; return { remove: () => { callback = undefined; } };
        }),
        emit: status => callback?.({ status }),
      };
      ref.current = player; setup(player); native.players.push(player);
    }
    const player = ref.current;
    useEffect(() => () => { player.live = false; }, [player]);
    return player;
  },
  VideoView: ({ onFirstFrameRender }: { onFirstFrameRender: () => void }) =>
    <button onClick={onFirstFrameRender}>native first frame</button>,
}));
function media(index: number): PublicContent {
  return { id: String(index), kind: "video", title: "视频", coverUrl: "https://cdn.example/cover.jpg",
    videoUrl: `https://cdn.example/${index}.mp4` } as PublicContent;
}
function Feed({ active, focused = true, obscured = false }: { active: number; focused?: boolean; obscured?: boolean }) {
  return <MainVideoProvider><ScreenFocusContext.Provider value={focused}>
    {Array.from({ length: 30 }, (_, index) => <StoryMedia key={index} content={media(index)}
      inWindow={inVideoWindow(index, active)} active={index === active} obscured={obscured} />)}
  </ScreenFocusContext.Provider></MainVideoProvider>;
}
function activity(state: string) {
  act(() => { AppState.currentState = state; nativeEvents.activity.forEach(listener => listener(state)); });
}
function ready() { act(() => { native.players.filter(p => p.live).forEach(p => p.emit("readyToPlay")); }); }
afterEach(() => { cleanup(); native.players.length = 0; AppState.currentState = "active"; vi.useRealTimers(); });

describe("main app video assembly with a controlled native boundary", () => {
  it("injects video only and supports exactly the two internal platforms/host", () => {
    function Probe() { const media = useConsumerMedia(); return <span>{String(Boolean(media.Video))}/{String(media.voice)}/{String(media.sharing)}</span>; }
    expect(render(<MainVideoProvider><Probe /></MainVideoProvider>).getByText("true/null/null")).toBeTruthy();
    for (const os of ["ios", "android"]) expect(videoRuntimeAllowed(os, "https://staging.fcztcx.com/mobile-candidate/app-api")).toBe(true);
    expect(videoRuntimeAllowed("web", "https://staging.fcztcx.com/mobile-candidate/app-api")).toBe(false);
    expect(videoRuntimeAllowed("ios", "https://production.invalid")).toBe(false);
    expect(videoRuntimeAllowed("android", null)).toBe(false);
  });
  it("drives the real adapter through 30 rows with no more than three live players and one playing", () => {
    const view = render(<Feed active={0} />);
    for (let index = 0; index < 30; index++) {
      view.rerender(<Feed active={index} />); ready();
      const live = native.players.filter(p => p.live);
      expect(live.length).toBeLessThanOrEqual(3);
      expect(live.filter(p => p.playing).map(p => p.uri)).toEqual([`https://cdn.example/${index}.mp4`]);
      expect(native.players.filter(p => !p.live).every(p => !p.playing)).toBe(true);
    }
    view.unmount(); expect(native.players.every(p => !p.live && !p.playing)).toBe(true);
  });
  it("pauses behind a sheet and releases on detail navigation, inactive, background and lock", () => {
    const view = render(<Feed active={1} />); ready();
    view.rerender(<Feed active={1} obscured />); expect(native.players.some(p => p.playing)).toBe(false);
    view.rerender(<Feed active={1} />); expect(native.players.filter(p => p.playing)).toHaveLength(1);
    view.rerender(<Feed active={1} focused={false} />); expect(native.players.some(p => p.live)).toBe(false);
    view.rerender(<Feed active={1} />); ready();
    for (const state of ["inactive", "background"]) {
      activity(state); expect(native.players.some(p => p.live || p.playing)).toBe(false);
      activity("active"); ready(); expect(native.players.filter(p => p.playing)).toHaveLength(1);
    }
  });
  it("surfaces a load deadline and mounts a fresh player for manual retry", () => {
    vi.useFakeTimers(); const view = render(<MainVideoProvider><StoryMedia content={media(0)} inWindow active obscured={false} /></MainVideoProvider>);
    act(() => vi.advanceTimersByTime(20_000));
    expect(native.players.every(p => !p.live && !p.playing)).toBe(true);
    fireEvent.click(view.getByRole("button"));
    expect(native.players.filter(p => p.live)).toHaveLength(1); ready();
    expect(native.players.filter(p => p.playing)).toHaveLength(1);
  });
});
