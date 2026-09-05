import type { IncomingMessage, ServerResponse } from "node:http";

export function initializeRequestContext(request: IncomingMessage, response: ServerResponse): { traceId: string };
export function readJsonBody(request: IncomingMessage, maxBytes?: number): Promise<unknown>;
export function send(response: ServerResponse, status: number, payload: unknown): void;
export function sendError(response: ServerResponse, error: unknown): void;
