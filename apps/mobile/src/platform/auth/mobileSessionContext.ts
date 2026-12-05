import { createContext, useContext } from "react";
import type { MobileSessionContextValue } from "./MobileSessionProvider.tsx";

export const MobileSessionContext = createContext<MobileSessionContextValue | null>(null);

export function useOptionalMobileSession(): MobileSessionContextValue | null {
  return useContext(MobileSessionContext);
}
