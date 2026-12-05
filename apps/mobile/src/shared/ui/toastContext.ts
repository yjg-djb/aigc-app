import { createContext, useContext } from "react";

export type ToastTone = "success" | "warn" | "error";

export type ToastOptions = {
  readonly message: string;
  readonly tone?: ToastTone;
  readonly durationMs?: number;
};

export type ToastApi = {
  readonly show: (messageOrOptions: string | ToastOptions, tone?: ToastTone) => void;
  readonly hide: () => void;
};

export const ToastContext = createContext<ToastApi>({
  show: () => undefined,
  hide: () => undefined,
});

export function useToast(): ToastApi {
  return useContext(ToastContext);
}
