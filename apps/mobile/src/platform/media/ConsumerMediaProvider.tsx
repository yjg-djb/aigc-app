import type { ReactNode } from "react";
import { ConsumerMediaContext, type ConsumerMediaRuntime } from "./consumerMediaRuntime.tsx";
/** Dependency injection only; not a second owner of application/business state. */
export function ConsumerMediaProvider({ runtime, children }: { runtime: ConsumerMediaRuntime; children: ReactNode }) {
  return <ConsumerMediaContext.Provider value={runtime}>{children}</ConsumerMediaContext.Provider>;
}
