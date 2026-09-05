import type { IncomingMessage, ServerResponse } from "node:http";

type HealthPayload = Readonly<Record<string, unknown>>;
type RouteContext = { readonly req: IncomingMessage; readonly res: ServerResponse; readonly url: URL };

export function createSystemRoutes(health: HealthPayload | (() => HealthPayload | Promise<HealthPayload>)):
  (context: RouteContext) => Promise<boolean>;
