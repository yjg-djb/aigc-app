import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  readInitialCreateDraft,
  useCreateDraftPersistence,
} from "../../src/app/hooks/useCreateDraftPersistence";
import {
  readScopedStored,
  STORAGE_KEYS,
  writeScopedStored,
} from "../../src/app/persistence/localStorage";

type TestDraft = {
  prompt?: string;
  material?: string;
  updatedAt?: number;
};

describe("useCreateDraftPersistence", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads only the enabled scope and preserves the legacy demo fallback", () => {
    writeScopedStored(STORAGE_KEYS.createDraft, "user:user-a", { prompt: "用户草稿" });
    window.localStorage.setItem(
      STORAGE_KEYS.createDraft,
      JSON.stringify({ prompt: "旧演示草稿" }),
    );

    expect(readInitialCreateDraft<TestDraft>("user:user-a", true)).toEqual({
      prompt: "用户草稿",
    });
    expect(readInitialCreateDraft<TestDraft>("user:user-a", false)).toBeNull();
    expect(readInitialCreateDraft<TestDraft>("demo", true)).toEqual({
      prompt: "旧演示草稿",
    });
    expect(readInitialCreateDraft<TestDraft>("user:user-b", true)).toBeNull();
  });

  it("debounces writes and saves the latest complete draft with a timestamp", () => {
    vi.useFakeTimers();
    const onSaveError = vi.fn();
    const { rerender } = renderHook(
      ({ draft }) => useCreateDraftPersistence<TestDraft>({
        storageScope: "demo",
        draft,
        hasUnsavedWork: true,
        onSaveError,
      }),
      {
        initialProps: {
          draft: { prompt: "第一版", material: "银" },
        },
      },
    );

    act(() => vi.advanceTimersByTime(249));
    expect(readScopedStored(STORAGE_KEYS.createDraft, "demo", null)).toBeNull();

    rerender({ draft: { prompt: "第二版", material: "金" } });
    act(() => vi.advanceTimersByTime(250));

    expect(readScopedStored<TestDraft | null>(
      STORAGE_KEYS.createDraft,
      "demo",
      null,
    )).toEqual({
      prompt: "第二版",
      material: "金",
      updatedAt: expect.any(Number),
    });
    expect(onSaveError).not.toHaveBeenCalled();
  });

  it("does not overwrite an existing draft while the editor has no unsaved work", () => {
    vi.useFakeTimers();
    writeScopedStored(STORAGE_KEYS.createDraft, "user:user-a", {
      prompt: "keep this draft",
      material: "silver",
      updatedAt: 1,
    });

    renderHook(() => useCreateDraftPersistence<TestDraft>({
      storageScope: "user:user-a",
      draft: { prompt: "", material: "gold" },
      hasUnsavedWork: false,
      onSaveError: vi.fn(),
    }));
    act(() => vi.advanceTimersByTime(500));

    expect(readScopedStored<TestDraft | null>(
      STORAGE_KEYS.createDraft,
      "user:user-a",
      null,
    )).toEqual({
      prompt: "keep this draft",
      material: "silver",
      updatedAt: 1,
    });
  });

  it("protects only sessions that contain unsaved work", () => {
    const addEventListener = vi.spyOn(window, "addEventListener");
    const removeEventListener = vi.spyOn(window, "removeEventListener");
    const { rerender } = renderHook(
      ({ hasUnsavedWork }) => useCreateDraftPersistence<TestDraft>({
        storageScope: "demo",
        draft: null,
        hasUnsavedWork,
        onSaveError: vi.fn(),
      }),
      { initialProps: { hasUnsavedWork: true } },
    );

    const beforeUnloadRegistration = addEventListener.mock.calls.find(
      ([eventName]) => eventName === "beforeunload",
    );
    expect(beforeUnloadRegistration).toBeDefined();

    const protectedEvent = new Event("beforeunload", {
      cancelable: true,
    });
    window.dispatchEvent(protectedEvent);
    expect(protectedEvent.defaultPrevented).toBe(true);

    rerender({ hasUnsavedWork: false });
    expect(removeEventListener).toHaveBeenCalledWith(
      "beforeunload",
      beforeUnloadRegistration?.[1],
    );
  });
});
