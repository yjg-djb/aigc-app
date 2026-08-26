import type { ConsumerRoute } from "../../shared/navigation/routes";

export type ConsumerBackDecision = {
  readonly handled: boolean;
  readonly stack: ConsumerRoute[];
};

export function pushConsumerRoute(stack: readonly ConsumerRoute[], route: ConsumerRoute): ConsumerRoute[] {
  return [...stack, route];
}

export function popConsumerRoute(stack: readonly ConsumerRoute[]): ConsumerRoute[] {
  return stack.slice(0, -1);
}

export function replaceConsumerRouteStack(...routes: readonly ConsumerRoute[]): ConsumerRoute[] {
  return [...routes];
}

export function resolveConsumerSystemBack(stack: readonly ConsumerRoute[]): ConsumerBackDecision {
  return stack.length
    ? { handled: true, stack: popConsumerRoute(stack) }
    : { handled: false, stack: [] };
}
