import type { AgentTask, AgentTerms, ConfirmCommand, ConfirmedDesign, CreateCommand, CreativeInput, DisplayInput, DisplayVehicleSelection, OutputKind, TaskReference } from "./types.ts";
import { decodeDesign, decodeReference, decodeTask, decodeTerms, taskReference } from "./decoder.ts";
import { array, boolean, choice, hash, invalid, nullable, priceVersion, record, text, uuid } from "./validation.ts";
import { decodeTryOnInput, type TryOnInput } from "./tryOn.ts";

function creativeInput(value: unknown): CreativeInput {
  const raw = record(value, ["projectId", "requestText", "productType", "constraints"]);
  return Object.freeze({ projectId: uuid(raw.projectId), requestText: text(raw.requestText, 5000).trim(),
    ...(raw.productType === undefined ? {} : { productType: text(raw.productType, 120).trim() }),
    ...(raw.constraints === undefined ? {} : { constraints: Object.freeze(array(raw.constraints, 30).map(item => text(item, 1000).trim())) }) });
}
function displayInput(value: unknown): DisplayInput | TryOnInput {
  if (value && typeof value === "object" && "mode" in value) return decodeTryOnInput(value);
  const raw = record(value, ["projectId", "modelId", "selection", "vehicle"]);
  const selection = record(raw.selection, ["confirmationId", "sourceTaskId", "sourceTaskVersion", "identityFingerprintSha256", "outputs", "scene", "headline"]);
  const design = decodeDesign({ taskId: selection.sourceTaskId, taskVersion: selection.sourceTaskVersion, identitySha256: selection.identityFingerprintSha256 });
  const outputs = array(selection.outputs, 3).map(item => choice(item, ["model_display", "scene", "poster"]));
  const modelId = nullable(raw.modelId, uuid);
  if (!outputs.length || new Set(outputs).size !== outputs.length || outputs.includes("model_display") !== (modelId !== null)) return invalid();
  const vehicle=raw.vehicle===undefined?undefined:decodeDisplayVehicle(raw.vehicle);
  if(vehicle&&(modelId!==null||outputs.length!==1||outputs[0]!=="scene"))return invalid();
  return Object.freeze({ projectId: uuid(raw.projectId), modelId, selection: Object.freeze({
    confirmationId: uuid(selection.confirmationId), sourceTaskId: design.taskId, sourceTaskVersion: design.taskVersion,
    identityFingerprintSha256: design.identitySha256, outputs: Object.freeze(outputs), scene: text(selection.scene, 1000),
    ...(selection.headline === undefined ? {} : { headline: text(selection.headline, 160) }),
  }),...(vehicle?{vehicle}:{}) });
}
export function decodeDisplayVehicle(value:unknown):DisplayVehicleSelection {
  const raw=record(value,["id","sha256","revision"]);
  return Object.freeze({id:uuid(raw.id),sha256:hash(raw.sha256),revision:priceVersion(raw.revision)});
}
/** Validate persisted JSON without generating a key, changing its account, or making a request. */
export function restoreCreateCommand(value: unknown): CreateCommand {
  const raw = record(value, ["version", "accountId", "agent", "terms", "body"]);
  if (raw.version !== 1) return invalid();
  const body = record(raw.body, ["idempotencyKey", "expectedPriceVersion", "input"]), terms = decodeTerms(raw.terms);
  if (body.expectedPriceVersion !== terms.priceVersion || !/^[A-Za-z0-9._-]+$/u.test(terms.priceVersion)) return invalid();
  const base = { version: 1 as const, accountId: uuid(raw.accountId), terms };
  const keys = { idempotencyKey: uuid(body.idempotencyKey), expectedPriceVersion: terms.priceVersion };
  return choice(raw.agent, ["creative", "display"]) === "creative"
    ? Object.freeze({ ...base, agent: "creative", body: Object.freeze({ ...keys, input: creativeInput(body.input) }) })
    : Object.freeze({ ...base, agent: "display", body: Object.freeze({ ...keys, input: displayInput(body.input) }) });
}
export function prepareCreative(accountId: string, idempotencyKey: string, terms: AgentTerms, input: CreativeInput): CreateCommand {
  return restoreCreateCommand({ version: 1, accountId, agent: "creative", terms, body: { idempotencyKey, expectedPriceVersion: terms.priceVersion, input } });
}
type LegacyDisplayCommand = Extract<CreateCommand, { agent: "display" }> & { readonly body: { readonly input: DisplayInput } };
export function prepareTryOn(accountId: string, idempotencyKey: string, terms: AgentTerms, input: TryOnInput): CreateCommand {
  return restoreCreateCommand({ version: 1, accountId, agent: "display", terms,
    body: { idempotencyKey, expectedPriceVersion: terms.priceVersion, input: decodeTryOnInput(input) } });
}
export function commandReference(value: CreateCommand): TaskReference {
  const command = restoreCreateCommand(value);
  return decodeReference({ version: 1, accountId: command.accountId, projectId: command.body.input.projectId, agent: command.agent, id: command.body.idempotencyKey });
}
export function restoreConfirmCommand(value: unknown): ConfirmCommand {
  const raw = record(value, ["version", "source", "body"]), source = decodeReference(raw.source);
  const body = record(raw.body, ["idempotencyKey", "taskId", "taskVersion", "identitySha256"]);
  if (raw.version !== 1 || source.agent !== "creative") return invalid();
  return Object.freeze({ version: 1, source, body: Object.freeze({ idempotencyKey: uuid(body.idempotencyKey),
    ...decodeDesign({ taskId: body.taskId, taskVersion: body.taskVersion, identitySha256: body.identitySha256 }) }) });
}
export function prepareConfirmation(accountId: string, idempotencyKey: string, value: AgentTask): ConfirmCommand {
  const task = decodeTask(value);
  if (task.agent !== "creative" || task.state !== "completed" || !task.design) return invalid("AI_AGENT_APP_DESIGN_NOT_READY");
  return restoreConfirmCommand({ version: 1, source: taskReference(accountId, task), body: { idempotencyKey, ...task.design } });
}
export function restoreConfirmedDesign(value: unknown): ConfirmedDesign {
  const raw = record(value, ["source", "design", "confirmationId", "replayed"]), source = decodeReference(raw.source);
  if (source.agent !== "creative") return invalid();
  return Object.freeze({ source, design: decodeDesign(raw.design), confirmationId: uuid(raw.confirmationId), replayed: boolean(raw.replayed) });
}
export function prepareDisplay(idempotencyKey: string, terms: AgentTerms, value: ConfirmedDesign,
  selection: { readonly modelId: string | null; readonly outputs: readonly OutputKind[]; readonly scene: string; readonly headline?: string; readonly vehicle?:DisplayVehicleSelection }): LegacyDisplayCommand {
  const confirmed = restoreConfirmedDesign(value);
  const command = restoreCreateCommand({ version: 1, accountId: confirmed.source.accountId, agent: "display", terms,
    body: { idempotencyKey, expectedPriceVersion: terms.priceVersion, input: { projectId: confirmed.source.projectId, modelId: selection.modelId,...(selection.vehicle?{vehicle:selection.vehicle}:{}),
      selection: { confirmationId: confirmed.confirmationId, sourceTaskId: confirmed.design.taskId,
        sourceTaskVersion: confirmed.design.taskVersion, identityFingerprintSha256: confirmed.design.identitySha256,
        outputs: selection.outputs, scene: selection.scene, ...(selection.headline === undefined ? {} : { headline: selection.headline }) } } } });
  if (command.agent !== "display" || "mode" in command.body.input) return invalid();
  return Object.freeze({ ...command, body: Object.freeze({ ...command.body, input: command.body.input }) });
}
