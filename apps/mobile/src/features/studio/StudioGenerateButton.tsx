import { useState } from "react";
import { CreationSaveButton } from "../create/CreationSaveButton";
import { studioDraftCopy as copy } from "../../shared/messages/studioDrafts";

/** State-aware four-point sparkles generate control; completion comes from the server. */
export function StudioGenerateButton({ busy, completedKey, disabled, ready = false, label, hint, onPress }: {
  busy: boolean; completedKey?: string; disabled: boolean; ready?: boolean; label: string; hint?: string; onPress: () => void;
}) {
  const [acknowledged, setAcknowledged] = useState<string>();
  return <CreationSaveButton icon="sparkles" ready={ready} state={busy ? "saving" : completedKey && completedKey !== acknowledged ? "saved" : "idle"}
    disabled={disabled} label={label} hint={hint} savingLabel={copy.generating} savedLabel={copy.generated}
    onPress={onPress} onAnimationComplete={() => setAcknowledged(completedKey)} />;
}
