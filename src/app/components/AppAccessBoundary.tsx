import type { ReactNode } from "react";
import { RefreshCw } from "lucide-react";

import type { AuthSession } from "../services/supabase";
import { AuthGate } from "./AuthGate";
import { MfaGate } from "./MfaGate";
import { PasswordRecoveryGate } from "./PasswordRecoveryGate";

type AppAccessState =
  | { type: "ready" }
  | { type: "restoring" }
  | { type: "signed_out" }
  | { type: "password_recovery"; session: AuthSession }
  | { type: "mfa"; session: AuthSession };

type ResolveAppAccessStateOptions = {
  authReady: boolean;
  authSecurityReadyForUserId: string | null;
  authSession: AuthSession | null;
  cloudModeEnabled: boolean;
  passwordRecovery: boolean;
  presentationDemo: boolean;
};

type AppAccessBoundaryProps = ResolveAppAccessStateOptions & {
  authInterruptionMessage: string | null;
  children: ReactNode;
  onPasswordRecoveryCompleted: () => void;
  onSecurityReady: () => void;
  onSession: (session: AuthSession) => void;
};

export function resolveAppAccessState({
  authReady,
  authSecurityReadyForUserId,
  authSession,
  cloudModeEnabled,
  passwordRecovery,
  presentationDemo,
}: ResolveAppAccessStateOptions): AppAccessState {
  if (!cloudModeEnabled || presentationDemo) return { type: "ready" };
  if (!authReady) return { type: "restoring" };
  if (!authSession) return { type: "signed_out" };
  if (passwordRecovery) return { type: "password_recovery", session: authSession };
  if (authSecurityReadyForUserId !== authSession.user.id) {
    return { type: "mfa", session: authSession };
  }
  return { type: "ready" };
}

function AccessShell({ children }: { children: ReactNode }) {
  return (
    <div className="app-soft-ui min-h-screen flex justify-center items-start bg-[#f1f1f0]">
      <div className="app-soft-ui-shell h-screen w-full max-w-[414px] overflow-hidden bg-background shadow-2xl">
        {children}
      </div>
    </div>
  );
}

export function AppAccessBoundary({
  authInterruptionMessage,
  children,
  onPasswordRecoveryCompleted,
  onSecurityReady,
  onSession,
  ...stateOptions
}: AppAccessBoundaryProps) {
  const state = resolveAppAccessState(stateOptions);

  if (state.type === "ready") return children;
  if (state.type === "restoring") {
    return (
      <div className="app-soft-ui min-h-screen flex justify-center items-start">
        <div className="app-soft-ui-shell flex h-screen w-full max-w-[414px] items-center justify-center overflow-hidden bg-background shadow-2xl">
          <div className="flex items-center gap-2 text-[13px] font-bold text-slate-500">
            <RefreshCw size={16} className="animate-spin" />
            正在恢复账号
          </div>
        </div>
      </div>
    );
  }
  if (state.type === "signed_out") {
    return (
      <AccessShell>
        <AuthGate
          onSession={onSession}
          interruptionMessage={authInterruptionMessage}
        />
      </AccessShell>
    );
  }
  if (state.type === "password_recovery") {
    return (
      <AccessShell>
        <PasswordRecoveryGate onCompleted={onPasswordRecoveryCompleted} />
      </AccessShell>
    );
  }
  return (
    <AccessShell>
      <MfaGate session={state.session} onReady={onSecurityReady} />
    </AccessShell>
  );
}
