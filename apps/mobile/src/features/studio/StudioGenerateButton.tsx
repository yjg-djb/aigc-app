import { useState } from "react";
import { CreationSaveButton } from "../create/CreationSaveButton";
import { studioDraftCopy as copy } from "../../shared/messages/studioDrafts";

/** Uses the creation check and its exact native ring; completion comes from the server. */
export function StudioGenerateButton({ busy, completedKey, disabled, label, hint, onPress }: {
  busy: boolean; completedKey?: string; disabled: boolean; label: string; hint?: string; onPress: () => void;
}) {
  const [acknowledged, setAcknowledged] = useState<string>();
  return <CreationSaveButton state={busy ? "saving" : completedKey && completedKey !== acknowledged ? "saved" : "idle"}
    disabled={disabled} label={label} hint={hint} savingLabel={copy.generating} savedLabel={copy.generated}
    onPress={onPress} onAnimationComplete={() => setAcknowledged(completedKey)} />;
}
