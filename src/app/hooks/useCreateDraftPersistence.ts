import { useEffect } from "react";
import {
  readScopedStored,
  STORAGE_KEYS,
  writeScopedStored,
  type StorageScope,
} from "../persistence/localStorage";

type TimestampedDraft = {
  updatedAt?: number;
};

type CreateDraftPersistenceOptions<T extends TimestampedDraft> = {
  storageScope: StorageScope;
  draft: Omit<T, "updatedAt"> | null;
  hasUnsavedWork: boolean;
  onSaveError: (message: string) => void;
  delayMs?: number;
};

export function readInitialCreateDraft<T extends TimestampedDraft>(
  storageScope: StorageScope,
  restoreEnabled: boolean,
): T | null {
  if (!restoreEnabled) return null;
  return readScopedStored<T | null>(
    STORAGE_KEYS.createDraft,
    storageScope,
    null,
    { allowLegacyFallback: storageScope === "demo" || storageScope === "local" },
  );
}

export function useCreateDraftPersistence<T extends TimestampedDraft>({
  storageScope,
  draft,
  hasUnsavedWork,
  onSaveError,
  delayMs = 250,
}: CreateDraftPersistenceOptions<T>) {
  const serializedDraft = draft ? JSON.stringify(draft) : "";

  useEffect(() => {
    if (!serializedDraft || !hasUnsavedWork) return;
    const timer = window.setTimeout(() => {
      const nextDraft = {
        ...JSON.parse(serializedDraft) as Omit<T, "updatedAt">,
        updatedAt: Date.now(),
      };
      if (!writeScopedStored(STORAGE_KEYS.createDraft, storageScope, nextDraft)) {
        onSaveError("草稿自动保存失败，请检查浏览器存储权限");
      }
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs, hasUnsavedWork, onSaveError, serializedDraft, storageScope]);

  useEffect(() => {
    if (!hasUnsavedWork) return;
    const preventAccidentalExit = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", preventAccidentalExit);
    return () => window.removeEventListener("beforeunload", preventAccidentalExit);
  }, [hasUnsavedWork]);
}
