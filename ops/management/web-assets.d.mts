import type { IncomingMessage, ServerResponse } from "node:http";

export type ManagementWebHandler = (request: IncomingMessage, response: ServerResponse) => boolean;
export function loadManagementWeb(directory: string, expectedManifestSha256: string, expectedOrigin: string): Promise<ManagementWebHandler>;
