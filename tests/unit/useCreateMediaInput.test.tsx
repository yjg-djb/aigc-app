import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CREATE_REFERENCE_IMAGE_MAX_BYTES,
  useCreateMediaInput,
  validateCreateReferenceImage,
} from "../../src/app/hooks/useCreateMediaInput";

type TestSpeechResultEvent = {
  results?: {
    [index: number]: {
      [index: number]: {
        transcript?: string;
      };
    };
  };
};

class TestSpeechRecognition {
  static instances: TestSpeechRecognition[] = [];

  lang = "";
  continuous = true;
  interimResults = true;
  onresult: ((event: TestSpeechResultEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn();
  abort = vi.fn();

  constructor() {
    TestSpeechRecognition.instances.push(this);
  }
}

type TestSpeechWindow = Window & {
  SpeechRecognition?: new () => TestSpeechRecognition;
  webkitSpeechRecognition?: new () => TestSpeechRecognition;
};

class ControlledFileReader {
  static LOADING = 1;
  static instances: ControlledFileReader[] = [];

  readyState = 0;
  result: string | ArrayBuffer | null = null;
  onload: FileReader["onload"] = null;
  onerror: FileReader["onerror"] = null;
  onabort: FileReader["onabort"] = null;
  readAsDataURL = vi.fn(() => {
    this.readyState = ControlledFileReader.LOADING;
  });
  abort = vi.fn(() => {
    this.readyState = 2;
    this.onabort?.call(
      this as unknown as FileReader,
      new ProgressEvent("abort") as ProgressEvent<FileReader>,
    );
  });

  constructor() {
    ControlledFileReader.instances.push(this);
  }

  complete(result: string) {
    this.result = result;
    this.readyState = 2;
    this.onload?.call(
      this as unknown as FileReader,
      new ProgressEvent("load") as ProgressEvent<FileReader>,
    );
  }
}

describe("useCreateMediaInput", () => {
  afterEach(() => {
    const speechWindow = window as TestSpeechWindow;
    delete speechWindow.SpeechRecognition;
    delete speechWindow.webkitSpeechRecognition;
    TestSpeechRecognition.instances = [];
    ControlledFileReader.instances = [];
    vi.unstubAllGlobals();
  });

  it("accepts only server-supported image formats within the client limit", () => {
    expect(validateCreateReferenceImage(
      new File(["image"], "reference.jpg", { type: "image/jpeg" }),
    )).toEqual({ ok: true });
    expect(validateCreateReferenceImage(
      new File(["image"], "reference.png", { type: "image/png" }),
    )).toEqual({ ok: true });
    expect(validateCreateReferenceImage(
      new File(["image"], "reference.webp", { type: "image/webp" }),
    )).toEqual({ ok: true });
    expect(validateCreateReferenceImage(
      new File(["image"], "reference.gif", { type: "image/gif" }),
    )).toEqual({
      ok: false,
      message: "参考图仅支持 JPG、PNG 或 WebP",
    });

    const oversized = new File(["image"], "large.png", { type: "image/png" });
    Object.defineProperty(oversized, "size", {
      value: CREATE_REFERENCE_IMAGE_MAX_BYTES + 1,
    });
    expect(validateCreateReferenceImage(oversized)).toEqual({
      ok: false,
      message: "图片需小于 8MB",
    });
  });

  it("does not restore a draft filename without image evidence and reads a new image", async () => {
    const { result } = renderHook(() => useCreateMediaInput({
      discardedDraftReferenceName: "old-reference.png",
      onVoiceTranscript: vi.fn(),
    }));

    expect(result.current.referenceName).toBe("");
    expect(result.current.referencePreview).toBe("");
    expect(result.current.referenceError).toBe("参考图不会保存在草稿中，请重新选择");

    act(() => {
      result.current.uploadReference(
        new File(["image"], "new-reference.png", { type: "image/png" }),
      );
    });

    await waitFor(() => {
      expect(result.current.referenceName).toBe("new-reference.png");
      expect(result.current.referencePreview).toMatch(/^data:image\/png;base64,/);
      expect(result.current.referenceError).toBe("");
    });

    act(() => result.current.clearReference());
    expect(result.current.referenceName).toBe("");
    expect(result.current.referencePreview).toBe("");
  });

  it("cancels stale file reads and releases an active reader on unmount", () => {
    vi.stubGlobal("FileReader", ControlledFileReader);
    const { result, unmount } = renderHook(() => useCreateMediaInput({
      onVoiceTranscript: vi.fn(),
    }));

    act(() => {
      result.current.uploadReference(
        new File(["first"], "first.png", { type: "image/png" }),
      );
    });
    const firstReader = ControlledFileReader.instances[0];

    act(() => {
      result.current.uploadReference(
        new File(["second"], "second.png", { type: "image/png" }),
      );
    });
    const secondReader = ControlledFileReader.instances[1];
    expect(firstReader.abort).toHaveBeenCalledOnce();

    act(() => firstReader.complete("data:image/png;base64,stale"));
    expect(result.current.referenceName).toBe("");

    act(() => secondReader.complete("data:image/png;base64,current"));
    expect(result.current.referenceName).toBe("second.png");
    expect(result.current.referencePreview).toBe("data:image/png;base64,current");

    act(() => {
      result.current.uploadReference(
        new File(["third"], "third.png", { type: "image/png" }),
      );
    });
    const thirdReader = ControlledFileReader.instances[2];
    unmount();
    expect(thirdReader.abort).toHaveBeenCalledOnce();
  });

  it("reports unsupported speech input without starting a listening state", () => {
    const { result } = renderHook(() => useCreateMediaInput({
      onVoiceTranscript: vi.fn(),
    }));

    act(() => result.current.startVoiceInput());

    expect(result.current.voiceListening).toBe(false);
    expect(result.current.voiceError).toBe("当前浏览器暂不支持语音识别，请使用文字输入");
  });

  it("delivers the latest transcript and aborts active recognition on unmount", () => {
    const speechWindow = window as TestSpeechWindow;
    speechWindow.SpeechRecognition = TestSpeechRecognition;
    const firstTranscript = vi.fn();
    const secondTranscript = vi.fn();
    const { result, rerender, unmount } = renderHook(
      ({ onVoiceTranscript }) => useCreateMediaInput({ onVoiceTranscript }),
      { initialProps: { onVoiceTranscript: firstTranscript } },
    );
    rerender({ onVoiceTranscript: secondTranscript });

    act(() => result.current.startVoiceInput());
    const recognition = TestSpeechRecognition.instances[0];
    expect(recognition.start).toHaveBeenCalledOnce();
    expect(result.current.voiceListening).toBe(true);

    act(() => {
      recognition.onresult?.({
        results: {
          0: {
            0: { transcript: " 未来科技感 " },
          },
        },
      });
    });
    expect(firstTranscript).not.toHaveBeenCalled();
    expect(secondTranscript).toHaveBeenCalledWith("未来科技感");

    unmount();
    expect(recognition.abort).toHaveBeenCalledOnce();
    expect(recognition.onresult).toBeNull();
    expect(recognition.onerror).toBeNull();
    expect(recognition.onend).toBeNull();
  });
});
