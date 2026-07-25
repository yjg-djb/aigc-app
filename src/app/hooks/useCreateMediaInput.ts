import { useCallback, useEffect, useRef, useState } from "react";

export const CREATE_REFERENCE_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
export const CREATE_REFERENCE_IMAGE_ACCEPT = "image/jpeg,image/png,image/webp";

const SUPPORTED_REFERENCE_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

type SpeechRecognitionResultEvent = {
  results?: {
    [index: number]: {
      [index: number]: {
        transcript?: string;
      };
    };
  };
};

type BrowserSpeechRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  abort?: () => void;
};

type SpeechRecognitionWindow = Window & {
  SpeechRecognition?: new () => BrowserSpeechRecognition;
  webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
};

type CreateMediaInputOptions = {
  discardedDraftReferenceName?: string;
  onVoiceTranscript: (transcript: string) => void;
};

export type ReferenceImageValidation =
  | { ok: true }
  | { ok: false; message: string };

export function validateCreateReferenceImage(file: File): ReferenceImageValidation {
  if (!SUPPORTED_REFERENCE_IMAGE_TYPES.has(file.type.toLowerCase())) {
    return { ok: false, message: "参考图仅支持 JPG、PNG 或 WebP" };
  }
  if (file.size > CREATE_REFERENCE_IMAGE_MAX_BYTES) {
    return { ok: false, message: "图片需小于 8MB" };
  }
  return { ok: true };
}

function detachRecognition(recognition: BrowserSpeechRecognition) {
  recognition.onresult = null;
  recognition.onerror = null;
  recognition.onend = null;
}

export function useCreateMediaInput({
  discardedDraftReferenceName,
  onVoiceTranscript,
}: CreateMediaInputOptions) {
  const [referenceName, setReferenceName] = useState("");
  const [referencePreview, setReferencePreview] = useState("");
  const [referenceError, setReferenceError] = useState(() => (
    discardedDraftReferenceName
      ? "参考图不会保存在草稿中，请重新选择"
      : ""
  ));
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const activeReaderRef = useRef<FileReader | null>(null);
  const activeRecognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const transcriptHandlerRef = useRef(onVoiceTranscript);

  useEffect(() => {
    transcriptHandlerRef.current = onVoiceTranscript;
  }, [onVoiceTranscript]);

  const cancelActiveReader = useCallback(() => {
    const reader = activeReaderRef.current;
    if (!reader) return;
    activeReaderRef.current = null;
    reader.onload = null;
    reader.onerror = null;
    reader.onabort = null;
    if (reader.readyState === FileReader.LOADING) reader.abort();
  }, []);

  const abortActiveRecognition = useCallback(() => {
    const recognition = activeRecognitionRef.current;
    if (!recognition) return;
    activeRecognitionRef.current = null;
    detachRecognition(recognition);
    recognition.abort?.();
  }, []);

  const uploadReference = useCallback((file?: File) => {
    if (!file) return;
    cancelActiveReader();
    const validation = validateCreateReferenceImage(file);
    if (!validation.ok) {
      setReferenceError(validation.message);
      return;
    }

    const reader = new FileReader();
    activeReaderRef.current = reader;
    reader.onload = () => {
      if (activeReaderRef.current !== reader) return;
      activeReaderRef.current = null;
      if (typeof reader.result !== "string" || !reader.result.startsWith("data:image/")) {
        setReferenceError("图片读取失败，请重新选择");
        return;
      }
      setReferenceName(file.name);
      setReferencePreview(reader.result);
      setReferenceError("");
    };
    reader.onerror = () => {
      if (activeReaderRef.current !== reader) return;
      activeReaderRef.current = null;
      setReferenceError("图片读取失败，请重新选择");
    };
    reader.onabort = () => {
      if (activeReaderRef.current === reader) activeReaderRef.current = null;
    };
    try {
      reader.readAsDataURL(file);
    } catch {
      if (activeReaderRef.current === reader) activeReaderRef.current = null;
      setReferenceError("图片读取失败，请重新选择");
    }
  }, [cancelActiveReader]);

  const clearReference = useCallback(() => {
    cancelActiveReader();
    setReferenceName("");
    setReferencePreview("");
    setReferenceError("");
  }, [cancelActiveReader]);

  const startVoiceInput = useCallback(() => {
    const speechWindow = window as SpeechRecognitionWindow;
    const SpeechRecognitionCtor = speechWindow.SpeechRecognition
      ?? speechWindow.webkitSpeechRecognition;
    if (!SpeechRecognitionCtor) {
      setVoiceError("当前浏览器暂不支持语音识别，请使用文字输入");
      return;
    }

    abortActiveRecognition();
    const recognition = new SpeechRecognitionCtor();
    activeRecognitionRef.current = recognition;
    recognition.lang = "zh-CN";
    recognition.continuous = false;
    recognition.interimResults = false;
    setVoiceListening(true);
    setVoiceError("");
    recognition.onresult = event => {
      if (activeRecognitionRef.current !== recognition) return;
      const transcript = event.results?.[0]?.[0]?.transcript?.trim() ?? "";
      if (transcript) transcriptHandlerRef.current(transcript);
    };
    recognition.onerror = () => {
      if (activeRecognitionRef.current !== recognition) return;
      setVoiceError("没有识别到语音，请检查麦克风权限后重试");
    };
    recognition.onend = () => {
      if (activeRecognitionRef.current !== recognition) return;
      activeRecognitionRef.current = null;
      detachRecognition(recognition);
      setVoiceListening(false);
    };
    try {
      recognition.start();
    } catch {
      if (activeRecognitionRef.current === recognition) {
        activeRecognitionRef.current = null;
      }
      detachRecognition(recognition);
      setVoiceListening(false);
      setVoiceError("语音识别启动失败，请检查麦克风权限后重试");
    }
  }, [abortActiveRecognition]);

  useEffect(() => () => {
    cancelActiveReader();
    abortActiveRecognition();
  }, [abortActiveRecognition, cancelActiveReader]);

  return {
    referenceName,
    referencePreview,
    referenceError,
    voiceListening,
    voiceError,
    uploadReference,
    clearReference,
    startVoiceInput,
  };
}
