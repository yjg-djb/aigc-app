import { useCallback, useReducer } from "react";

type NavigationState<Route> = {
  current: Route | null;
  history: Route[];
};

type NavigationAction<Route> =
  | { type: "push"; route: Route }
  | { type: "replace"; route: Route }
  | { type: "pop" }
  | { type: "clear" };

function navigationReducer<Route>(
  state: NavigationState<Route>,
  action: NavigationAction<Route>,
): NavigationState<Route> {
  if (action.type === "push") {
    return {
      current: action.route,
      history: state.current ? [...state.history, state.current] : state.history,
    };
  }
  if (action.type === "replace") {
    return { ...state, current: action.route };
  }
  if (action.type === "pop") {
    const previous = state.history.at(-1) ?? null;
    return {
      current: previous,
      history: previous ? state.history.slice(0, -1) : [],
    };
  }
  return { current: null, history: [] };
}

export function useNavigationStack<Route>() {
  const [state, dispatch] = useReducer(navigationReducer<Route>, {
    current: null,
    history: [],
  });

  const push = useCallback((route: Route) => {
    dispatch({ type: "push", route });
  }, []);
  const replace = useCallback((route: Route) => {
    dispatch({ type: "replace", route });
  }, []);
  const pop = useCallback(() => {
    dispatch({ type: "pop" });
  }, []);
  const clear = useCallback(() => {
    dispatch({ type: "clear" });
  }, []);

  return {
    route: state.current,
    historyDepth: state.history.length,
    push,
    replace,
    pop,
    clear,
  };
}
