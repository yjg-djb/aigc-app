import { useCallback, useEffect, useState } from "react";
import {
  getCurrentSession,
  onAuthStateChange,
  type AuthSession,
} from "../../services/supabase";

type AuthSessionOptions = {
  cloudModeEnabled: boolean;
  presentationDemo: boolean;
};

export function useAuthSession({ cloudModeEnabled, presentationDemo }: AuthSessionOptions) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [ready, setReady] = useState(presentationDemo || !cloudModeEnabled);

  const applySession = useCallback((nextSession: AuthSession | null) => {
    setSession(nextSession);
  }, []);

  useEffect(() => {
    if (!cloudModeEnabled || presentationDemo) return;

    let active = true;
    getCurrentSession()
      .then(nextSession => {
        if (active) applySession(nextSession);
      })
      .catch(() => {
        if (active) applySession(null);
      })
      .finally(() => {
        if (active) setReady(true);
      });

    const unsubscribe = onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      applySession(nextSession);
      setReady(true);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [applySession, cloudModeEnabled, presentationDemo]);

  return { session, ready, applySession };
}
