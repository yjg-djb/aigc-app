import { createContext, useContext } from "react";

// The root router owns this callback; it carries no credentials or feature state.
export const LoginRedirectContext = createContext<(() => void) | null>(null);
export function useLoginRedirect() { return useContext(LoginRedirectContext); }
