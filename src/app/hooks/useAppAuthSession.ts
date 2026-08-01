import { useCallback, useEffect, useRef, useState } from "react";

import { onApiAuthRequired } from "../services/api";
import {
  getCurrentSession,
  invalidateCurrentAuthSession,
  onAuthStateChange,
  type AuthSession,
} from "../services/supabase";

type UseAppAuthSessionOptions = {
  cloudModeEnabled: boolean;
  presentationDemo: boolean;
  onIdentityChange: (userId: string | null) => void;
};

export function useAppAuthSession({
  cloudModeEnabled,
  presentationDemo,
  onIdentityChange,
}: UseAppAuthSessionOptions) {
  const [authSession, setAuthSession] = useState<AuthSession | null>(null);
  const [authInterruptionMessage, setAuthInterruptionMessage] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(presentationDemo || !cloudModeEnabled);
  const [passwordRecovery, setPasswordRecovery] = useState(false);
  const [authSecurityReadyForUserId, setAuthSecurityReadyForUserId] = useState<string | null>(null);
  const activeIdentityId = useRef<string | null>(null);

  const activateAuthSession = useCallback((session: AuthSession | null) => {
    const nextIdentityId = session?.user.id ?? null;
    setAuthSession(session);
    setAuthReady(true);
    if (nextIdentityId) setAuthInterruptionMessage(null);
    if (activeIdentityId.current === nextIdentityId) return;

    activeIdentityId.current = nextIdentityId;
    setAuthSecurityReadyForUserId(null);
    if (!nextIdentityId) setPasswordRecovery(false);
    onIdentityChange(nextIdentityId);
  }, [onIdentityChange]);

  const completeAuthSecurity = useCallback(() => {
    const userId = authSession?.user.id;
    if (userId) setAuthSecurityReadyForUserId(userId);
  }, [authSession?.user.id]);

  const completePasswordRecovery = useCallback(() => {
    setPasswordRecovery(false);
  }, []);

  useEffect(() => {
    if (!cloudModeEnabled || presentationDemo) return;

    let active = true;
    getCurrentSession()
      .then(session => {
        if (active) activateAuthSession(session);
      })
      .catch(() => {
        if (active) activateAuthSession(null);
      })
      .finally(() => {
        if (active) setAuthReady(true);
      });

    const unsubscribe = onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === "PASSWORD_RECOVERY") {
        setPasswordRecovery(true);
        setAuthSecurityReadyForUserId(null);
      }
      activateAuthSession(session);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [activateAuthSession, cloudModeEnabled, presentationDemo]);

  useEffect(() => {
    if (!cloudModeEnabled || presentationDemo) return;
    let recoveryInProgress = false;
    return onApiAuthRequired(() => {
      if (recoveryInProgress) return;
      recoveryInProgress = true;
      setAuthInterruptionMessage("登录状态已失效。为保护账号，请重新登录后继续。");
      void invalidateCurrentAuthSession()
        .catch(() => undefined)
        .finally(() => {
          activateAuthSession(null);
          recoveryInProgress = false;
        });
    });
  }, [activateAuthSession, cloudModeEnabled, presentationDemo]);

  return {
    activateAuthSession,
    authInterruptionMessage,
    authReady,
    authSecurityReadyForUserId,
    authSession,
    completeAuthSecurity,
    completePasswordRecovery,
    passwordRecovery,
  };
}
