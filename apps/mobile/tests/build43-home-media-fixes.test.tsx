import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { AppState, nativeEvents } from "./native-test-boundary.tsx";
import { cleanPublicContentTitle } from "../src/shared/content/storyBody.ts";
import { ConsumerMediaProvider } from "../src/platform/media/ConsumerMediaProvider.tsx";
import type { FeedVideoProps } from "../src/platform/media/consumerMediaRuntime.tsx";
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus.tsx";
import type { PublicContent } from "../src/shared/content/publicContentTypes.ts";

const captured = vi.hoisted(() => ({
  imageProps: [] as { onLoad?: () => void; onError?: (e?: unknown) => void }[],
  videoProps: [] as FeedVideoProps[],
}));

vi.mock("../src/shared/config/mobileRuntime.ts", () => ({
  mobileApiConfiguration: { status: "configured", baseUrl: "https://api.fcztcx.com/app-api" },
}));

vi.mock("react-native", async original => ({
  ...await original<Record<string, unknown>>(),
  View: ({ children, onLayout, accessibilityLabel, testID }: {
    children?: ReactNode;
    accessibilityLabel?: string;
    testID?: string;
    onLayout?: (event: { nativeEvent: { layout: { width: number; height: number } } }) => void;
  }) => (
    <div
      aria-label={accessibilityLabel}
      data-testid={testID ?? (onLayout ? "remote-frame" : undefined)}
      onClick={() => onLayout?.({ nativeEvent: { layout: { width: 390, height: 720 } } })}
    >
      {children}
    </div>
  ),
  PixelRatio: { get: () => 1 },
  Image: ({ source, accessibilityLabel, onLoad, onError }: {
    source: { uri: string; cache?: string } | number;
    accessibilityLabel?: string;
    onLoad?: () => void;
    onError?: (e?: unknown) => void;
  }) => {
    if (typeof source === "object" && source && "uri" in source) {
      captured.imageProps.push({ onLoad, onError });
      return <img src={source.uri} alt={accessibilityLabel ?? ""} onLoad={onLoad} onError={onError} />;
    }
    return <img src="asset" alt={accessibilityLabel ?? ""} />;
  },
}));

import { RemoteImage } from "../src/shared/ui/RemoteImage.tsx";
import { StoryMedia } from "../src/features/discover/StoryMedia.tsx";

function setAppState(state: string) {
  act(() => {
    AppState.currentState = state;
    nativeEvents.activity.forEach(listener => listener(state));
  });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  AppState.currentState = "active";
  captured.imageProps = [];
  captured.videoProps = [];
});

describe("Build 43 home caption title cleanup and background/foreground media recovery", () => {
  it("strips placeholder untitled work titles while preserving real titles", () => {
    expect(cleanPublicContentTitle("未命名作品")).toBe("");
    expect(cleanPublicContentTitle("  未命名作品  ")).toBe("");
    expect(cleanPublicContentTitle("")).toBe("");
    expect(cleanPublicContentTitle("日月星辰睡衣")).toBe("日月星辰睡衣");
  });

  it("RemoteImage pauses timeout in background, ignores background abort, and auto-recovers on foreground resume", () => {
    vi.useFakeTimers();
    const view = render(<RemoteImage uri="https://api.fcztcx.com/app-api/api/ai/materials/cover/public" label="封面" usage="display" />);
    fireEvent.click(view.getByTestId("remote-frame"));

    // Leaving to background pauses timeout & suppresses background socket abort errors.
    setAppState("background");
    act(() => vi.advanceTimersByTime(60_000));
    act(() => captured.imageProps.at(-1)?.onError?.({ nativeEvent: { error: "connection lost" } }));
    expect(view.queryByText("图片未能加载")).toBeNull();

    // Returning to foreground auto-reloads cleanly and grants 1 silent wake-up retry if Wi-Fi is still waking.
    setAppState("active");
    expect(view.queryByText("图片未能加载")).toBeNull();
    const firstResumeAttempts = captured.imageProps.length;
    act(() => captured.imageProps.at(-1)?.onError?.({ nativeEvent: { error: "wake wifi" } }));
    expect(view.queryByText("图片未能加载")).toBeNull();
    act(() => vi.advanceTimersByTime(900));
    expect(captured.imageProps.length).toBeGreaterThan(firstResumeAttempts);
    act(() => captured.imageProps.at(-1)?.onLoad?.());
    expect(view.queryByText("图片未能加载")).toBeNull();
  });

  it("StoryMedia silently retries transient errors while scrolling or resuming and only surfaces retry after exhausting budget", () => {
    vi.useFakeTimers();
    function FakeVideo(props: FeedVideoProps) {
      captured.videoProps.push(props);
      return <span>video:{props.uri}</span>;
    }
    const content = {
      id: "work-1",
      kind: "video",
      title: "未命名作品",
      body: "定制自己专属元素睡衣",
      coverUrl: null,
      videoUrl: "https://api.fcztcx.com/app-api/api/ai/materials/video/public",
      publicationVersion: 1,
    } as PublicContent;

    const view = render(
      <ScreenFocusContext.Provider value={true}>
        <ConsumerMediaProvider runtime={{ Video: FakeVideo, voice: null, sharing: null }}>
          <StoryMedia content={content} inWindow active obscured={false} />
        </ConsumerMediaProvider>
      </ScreenFocusContext.Provider>,
    );

    // Transient errors during initial scroll/load silently retry twice (500ms, then 1500ms) without flashing failure UI.
    const initialCount = captured.videoProps.length;
    act(() => captured.videoProps.at(-1)?.onError("playback"));
    expect(view.queryByText("视频加载失败，点此重试")).toBeNull();
    act(() => vi.advanceTimersByTime(500));
    const afterScrollRetry1 = captured.videoProps.length;
    expect(afterScrollRetry1).toBeGreaterThan(initialCount);

    act(() => captured.videoProps.at(-1)?.onError("playback"));
    expect(view.queryByText("视频加载失败，点此重试")).toBeNull();
    act(() => vi.advanceTimersByTime(1500));
    expect(captured.videoProps.length).toBeGreaterThan(afterScrollRetry1);

    // Exhausting both silent retries surfaces the centered retry pill.
    act(() => captured.videoProps.at(-1)?.onError("playback"));
    expect(view.getByText("视频加载失败，点此重试")).toBeDefined();

    // Leave to background then come back: stale failure clears automatically and grants fresh silent retries.
    setAppState("background");
    setAppState("active");
    expect(view.queryByText("视频加载失败，点此重试")).toBeNull();
    const afterResumeCount = captured.videoProps.length;

    act(() => captured.videoProps.at(-1)?.onError("playback"));
    expect(view.queryByText("视频加载失败，点此重试")).toBeNull();
    act(() => vi.advanceTimersByTime(500));
    const afterFirstRetry = captured.videoProps.length;
    expect(afterFirstRetry).toBeGreaterThan(afterResumeCount);

    act(() => captured.videoProps.at(-1)?.onError("playback"));
    expect(view.queryByText("视频加载失败，点此重试")).toBeNull();
    act(() => vi.advanceTimersByTime(1500));
    expect(captured.videoProps.length).toBeGreaterThan(afterFirstRetry);

    act(() => captured.videoProps.at(-1)?.onError("playback"));
    expect(view.getByText("视频加载失败，点此重试")).toBeDefined();
  });

  it("RemoteImage with loader=logo shows unified brand LogoRevealLoading after 220ms and clears on load", () => {
    vi.useFakeTimers();
    const view = render(
      <RemoteImage
        uri="https://api.fcztcx.com/app-api/api/ai/materials/cover/public"
        label="视频封面"
        usage="display"
        dark
        loader="logo"
      />,
    );
    fireEvent.click(view.getByTestId("remote-frame"));

    // Cached/instant loads (< 220ms) do not flash any loader.
    act(() => vi.advanceTimersByTime(200));
    expect(view.queryByTestId("logo-reveal-loading")).toBeNull();

    // Uncached network loads show unified LogoRevealLoading instead of a grey ActivityIndicator.
    act(() => vi.advanceTimersByTime(25));
    expect(view.getByTestId("logo-reveal-loading")).toBeDefined();

    // Clears immediately once image finishes loading.
    act(() => captured.imageProps.at(-1)?.onLoad?.());
    expect(view.queryByTestId("logo-reveal-loading")).toBeNull();
  });

  it("StoryMedia shows Douyin bottom buffering bar after 350ms and reveals video via progress even if iOS misses onFirstFrameRender", () => {
    vi.useFakeTimers();
    function FakeVideo(props: FeedVideoProps) {
      captured.videoProps.push(props);
      return <span>video:{props.uri}</span>;
    }
    const content = {
      id: "work-buffer",
      kind: "video",
      title: "可颂耳机壳",
      body: "创意耳机壳",
      coverUrl: null,
      videoUrl: "https://api.fcztcx.com/app-api/api/ai/materials/video-buf/public",
      publicationVersion: 1,
    } as PublicContent;

    const view = render(
      <ScreenFocusContext.Provider value={true}>
        <ConsumerMediaProvider runtime={{ Video: FakeVideo, voice: null, sharing: null }}>
          <StoryMedia content={content} inWindow active obscured={false} bufferBottomOffset={44} />
        </ConsumerMediaProvider>
      </ScreenFocusContext.Provider>,
    );

    // No flash before 350ms.
    act(() => vi.advanceTimersByTime(300));
    expect(view.queryByTestId("story-video-buffering-bar")).toBeNull();

    // After 350ms buffering, bottom breathing bar appears.
    act(() => vi.advanceTimersByTime(60));
    expect(view.getByTestId("story-video-buffering-bar")).toBeDefined();

    // Even if native onFirstFrameRender (onReady) never fires on iOS, real playback progress past 0.15s reveals video and hides bar.
    act(() => captured.videoProps.at(-1)?.onProgress?.(0.25, true));
    const latestStyle = Object.assign({}, ...[captured.videoProps.at(-1)!.style].flat(Infinity));
    expect(latestStyle.opacity).toBe(1);
    expect(view.queryByTestId("story-video-buffering-bar")).toBeNull();

    const windowed = (inWindow: boolean) => (
      <ScreenFocusContext.Provider value={true}>
        <ConsumerMediaProvider runtime={{ Video: FakeVideo, voice: null, sharing: null }}>
          <StoryMedia content={content} inWindow={inWindow} active obscured={false} bufferBottomOffset={44} />
        </ConsumerMediaProvider>
      </ScreenFocusContext.Provider>
    );
    view.rerender(windowed(false));
    view.rerender(windowed(true));
    act(() => vi.advanceTimersByTime(349));
    expect(view.queryByTestId("story-video-buffering-bar")).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(view.getByTestId("story-video-buffering-bar")).toBeDefined();
    act(() => captured.videoProps.at(-1)?.onProgress?.(0.25, true));
    expect(view.queryByTestId("story-video-buffering-bar")).toBeNull();
  });
});
