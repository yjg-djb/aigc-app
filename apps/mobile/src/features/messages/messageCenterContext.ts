import { createContext, useContext } from "react";
import type { MessageCenterState } from "./MessageCenterProvider.tsx";

export const MessageCenterContext = createContext<MessageCenterState | null>(null);

export function useOptionalMessageCenter(): MessageCenterState | null {
  return useContext(MessageCenterContext);
}
