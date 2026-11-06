import { decodeReference, decodeTerms } from "./decoder.ts";
import { invalid, record, timestamp, uuid } from "./validation.ts";
import { decodeWearableInput, type WearableInput } from "./wearable.ts";
import type { AgentTerms, TaskReference } from "./types.ts";

/** Persist the immutable command and account binding before the first submission. */
export interface WearableCommand {
  readonly version: 1; readonly accountId: string; readonly agent: "display"; readonly terms: AgentTerms;
  readonly body: Readonly<{ idempotencyKey: string; expectedPriceVersion: string; input: WearableInput }>;
}
export interface WearableDraft { readonly command: WearableCommand; readonly createdAt: string; readonly expiresAt: string }
export function decodeWearableDraft(value: unknown): WearableDraft {
  const raw = record(value, ["command", "createdAt", "expiresAt"]), createdAt = timestamp(raw.createdAt), expiresAt = timestamp(raw.expiresAt);
  if (Date.parse(expiresAt) <= Date.parse(createdAt)) return invalid();
  return Object.freeze({ command: restoreWearableCommand(raw.command), createdAt, expiresAt });
}
export function restoreWearableCommand(value: unknown): WearableCommand {
  const raw = record(value, ["version", "accountId", "agent", "terms", "body"]);
  if (raw.version !== 1 || raw.agent !== "display") return invalid();
  const terms = decodeTerms(raw.terms), body = record(raw.body, ["idempotencyKey", "expectedPriceVersion", "input"]);
  if (body.expectedPriceVersion !== terms.priceVersion) return invalid();
  return Object.freeze({ version: 1, accountId: uuid(raw.accountId), agent: "display", terms,
    body: Object.freeze({ idempotencyKey: uuid(body.idempotencyKey), expectedPriceVersion: terms.priceVersion,
      input: decodeWearableInput(body.input) }) });
}
export function prepareWearable(accountId: string, idempotencyKey: string, terms: AgentTerms, input: WearableInput): WearableCommand {
  return restoreWearableCommand({ version: 1, accountId, agent: "display", terms,
    body: { idempotencyKey, expectedPriceVersion: terms.priceVersion, input } });
}
export function wearableCommandReference(value: WearableCommand): TaskReference {
  const command = restoreWearableCommand(value);
  return decodeReference({ version: 1, accountId: command.accountId, projectId: command.body.input.projectId,
    agent: "display", id: command.body.idempotencyKey });
}
