import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildNavigationUrl,
  createAppHistoryState,
  readAppHistoryState,
  readRouteFromUrl,
  readTabFromUrl,
  type AppNavigationSnapshot,
} from "./appHistory";
import type { AppRoute, MainTab } from "./routes";

function getInitialSnapshot(scope: string | null): AppNavigationSnapshot {
  if (typeof window === "undefined") {
    return { tab: "discover", route: null, depth: 0 };
  }

  return readAppHistoryState(window.history.state, scope) ?? {
    tab: readTabFromUrl(),
    route: readRouteFromUrl(),
    depth: 0,
  };
}

function isPublicProductRoute(route: AppRoute | null): boolean {
  return route?.view === "productDetailLookup" || route?.view === "productDetail"
    || route?.view === "contentDetailLookup" || route?.view === "contentDetail";
}

export function useAppNavigation(scope: string | null) {
  const [snapshot, setSnapshot] = useState<AppNavigationSnapshot>(() => (
    getInitialSnapshot(scope)
  ));
  const snapshotRef = useRef(snapshot);
  const scopeRef = useRef(scope);

  const applySnapshot = useCallback((next: AppNavigationSnapshot) => {
    snapshotRef.current = next;
    setSnapshot(next);
  }, []);

  const writeHistory = useCallback((
    mode: "push" | "replace",
    next: AppNavigationSnapshot,
  ) => {
    if (typeof window === "undefined") return;
    const state = createAppHistoryState(next, scopeRef.current);
    const url = buildNavigationUrl(next.tab, next.route);
    if (mode === "push") window.history.pushState(state, "", url);
    else window.history.replaceState(state, "", url);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;

    const stored = readAppHistoryState(window.history.state, scopeRef.current);
    const initial = stored ?? {
      tab: readTabFromUrl(),
      route: readRouteFromUrl(),
      depth: 0,
    };
    applySnapshot(initial);
    writeHistory("replace", initial);

    const handlePopState = (event: PopStateEvent) => {
      const restored = readAppHistoryState(event.state, scopeRef.current);
      if (restored) {
        applySnapshot(restored);
        return;
      }

      const fallback: AppNavigationSnapshot = {
        tab: readTabFromUrl(),
        route: readRouteFromUrl(),
        depth: 0,
      };
      applySnapshot(fallback);
      writeHistory("replace", fallback);
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [applySnapshot, writeHistory]);

  useEffect(() => {
    if (scopeRef.current === scope) return;
    const previousScope = scopeRef.current;
    scopeRef.current = scope;
    const current = snapshotRef.current;
    const initialIdentityResolution = previousScope === null
      && scope !== null
      && (
        current.route === null
        || current.route.view === "orderDetailLookup"
        || current.route.view === "creationDetailLookup"
        || current.route.view === "merchantWorkbench"
        || current.route.view === "platformAdmin"
      );
    const preservePublicLocation = isPublicProductRoute(current.route)
      || initialIdentityResolution;
    const next: AppNavigationSnapshot = preservePublicLocation
      ? { ...current, depth: 0 }
      : { tab: "discover", route: null, depth: 0 };
    applySnapshot(next);
    writeHistory("replace", next);
  }, [applySnapshot, scope, writeHistory]);

  const navigateTab = useCallback((tab: MainTab) => {
    const current = snapshotRef.current;
    const next: AppNavigationSnapshot = { tab, route: null, depth: 0 };
    applySnapshot(next);
    writeHistory(current.tab === tab && current.route === null ? "replace" : "push", next);
  }, [applySnapshot, writeHistory]);

  const pushRoute = useCallback((route: AppRoute) => {
    const current = snapshotRef.current;
    const next: AppNavigationSnapshot = {
      tab: current.tab,
      route,
      depth: current.depth + 1,
    };
    applySnapshot(next);
    writeHistory("push", next);
  }, [applySnapshot, writeHistory]);

  const replaceRoute = useCallback((route: AppRoute) => {
    const current = snapshotRef.current;
    const next: AppNavigationSnapshot = { ...current, route };
    applySnapshot(next);
    writeHistory("replace", next);
  }, [applySnapshot, writeHistory]);

  const popRoute = useCallback(() => {
    if (typeof window !== "undefined" && snapshotRef.current.depth > 0) {
      window.history.back();
      return;
    }

    const next: AppNavigationSnapshot = {
      tab: snapshotRef.current.tab,
      route: null,
      depth: 0,
    };
    applySnapshot(next);
    writeHistory("replace", next);
  }, [applySnapshot, writeHistory]);

  return {
    tab: snapshot.tab,
    route: snapshot.route,
    historyDepth: snapshot.depth,
    navigateTab,
    pushRoute,
    replaceRoute,
    popRoute,
  };
}
