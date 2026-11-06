import { decodeDisplayVehicle } from "./commands.ts";
import { decodeReference, decodeTerms } from "./decoder.ts";
import { choice, invalid, nullable, record, text, timestamp, uuid } from "./validation.ts";
import { tryOnSources, type TryOnSource } from "./tryOn.ts";
import type { AgentTerms, DisplayVehicleSelection, TaskReference } from "./types.ts";

export interface VehicleProductInput {
  readonly mode: "vehicle_product_v1"; readonly projectId: string;
  readonly item: Readonly<{ source: TryOnSource; id: string }>;
  readonly vehicle: DisplayVehicleSelection; readonly scene: string;
}
export interface VehicleProductSource {
  readonly source: TryOnSource; readonly id: string; readonly productKey: string;
  readonly productId: string | null; readonly variantId: string | null; readonly title: string; readonly contentPath: string;
}
export interface VehicleProductCommand {
  readonly version: 1; readonly accountId: string; readonly agent: "display"; readonly terms: AgentTerms;
  readonly body: Readonly<{ idempotencyKey: string; expectedPriceVersion: string; input: VehicleProductInput }>;
}
export interface VehicleProductDraft { readonly command: VehicleProductCommand; readonly createdAt: string; readonly expiresAt: string }
export function decodeVehicleProductInput(value: unknown): VehicleProductInput {
  const raw = record(value, ["mode", "projectId", "item", "vehicle", "scene"]), item = record(raw.item, ["source", "id"]);
  if (raw.mode !== "vehicle_product_v1") return invalid();
  return Object.freeze({ mode: "vehicle_product_v1", projectId: uuid(raw.projectId),
    item: Object.freeze({ source: choice(item.source, tryOnSources), id: uuid(item.id) }), vehicle: decodeDisplayVehicle(raw.vehicle), scene: text(raw.scene, 1000) });
}
export function decodeVehicleProductSource(value: unknown): VehicleProductSource {
  const raw = record(value, ["source", "id", "productKey", "productId", "variantId", "title", "contentPath"]);
  const source = choice(raw.source, tryOnSources), id = uuid(raw.id), contentPath = text(raw.contentPath, 160);
  if (contentPath !== `/api/ai/vehicle-product/sources/${source}/${id}/content`) return invalid();
  return Object.freeze({ source, id, productKey: uuid(raw.productKey), productId: nullable(raw.productId, uuid),
    variantId: nullable(raw.variantId, uuid), title: text(raw.title, 500), contentPath });
}
export function restoreVehicleProductCommand(value: unknown): VehicleProductCommand {
  const raw = record(value, ["version", "accountId", "agent", "terms", "body"]);
  if (raw.version !== 1 || raw.agent !== "display") return invalid();
  const terms = decodeTerms(raw.terms), body = record(raw.body, ["idempotencyKey", "expectedPriceVersion", "input"]);
  if (body.expectedPriceVersion !== terms.priceVersion) return invalid();
  return Object.freeze({ version: 1, accountId: uuid(raw.accountId), agent: "display", terms,
    body: Object.freeze({ idempotencyKey: uuid(body.idempotencyKey), expectedPriceVersion: terms.priceVersion, input: decodeVehicleProductInput(body.input) }) });
}
export function prepareVehicleProduct(accountId: string, idempotencyKey: string, terms: AgentTerms, input: VehicleProductInput): VehicleProductCommand {
  return restoreVehicleProductCommand({ version: 1, accountId, agent: "display", terms, body: { idempotencyKey, expectedPriceVersion: terms.priceVersion, input } });
}
export function vehicleProductCommandReference(value: VehicleProductCommand): TaskReference {
  const command = restoreVehicleProductCommand(value);
  return decodeReference({ version: 1, accountId: command.accountId, projectId: command.body.input.projectId, agent: "display", id: command.body.idempotencyKey });
}
export function decodeVehicleProductDraft(value: unknown): VehicleProductDraft {
  const raw = record(value, ["command", "createdAt", "expiresAt"]), createdAt = timestamp(raw.createdAt), expiresAt = timestamp(raw.expiresAt);
  if (Date.parse(expiresAt) <= Date.parse(createdAt)) return invalid();
  return Object.freeze({ command: restoreVehicleProductCommand(raw.command), createdAt, expiresAt });
}
