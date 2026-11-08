import { array, boolean, choice, integer, invalid, nullable, record, text, timestamp, uuid } from "../agentClient/validation.ts";
import type { DesignerAttributes, DesignerDesign, DesignerSession, DesignerTemplate } from "./types.ts";

const optionalText = (value: unknown, max: number) => value === "" ? "" : text(value, max);
const CUSTOM_KEY = /^定制·[^\u0000-\u001f\u007f]{1,61}$/u;
const strings = (value: unknown, max: number, length: number) => Object.freeze(array(value, max).map(item => text(item, length)));
export function decodeDesignerAttributes(value: unknown): DesignerAttributes {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  const keys = Object.keys(value), raw = record(value, keys);
  // Product specifications use ASCII keys; store customization choices use "定制·" + the store's option label
  // (see CUSTOM_ATTRIBUTE_PREFIX). Both stay within the server's 64-character key bound.
  if (keys.length > 20 || keys.some(key => !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/u.test(key) && !CUSTOM_KEY.test(key))) return invalid();
  return Object.freeze(Object.fromEntries(keys.map(key => [key, optionalText(raw[key], 300)])));
}
export function decodeDesignerTemplate(value: unknown): DesignerTemplate {
  const raw = record(value, ["id", "title", "productType", "productId"]);
  return Object.freeze({ id: text(raw.id, 200), title: text(raw.title, 160), productType: text(raw.productType, 120),
    ...(raw.productId === undefined ? {} : { productId: uuid(raw.productId) }) });
}
function decodeDesign(value: unknown): DesignerDesign {
  const raw = record(value, ["mode", "status", "reply", "nextQuestion", "missingFields", "brief", "concepts", "generationPrompt", "responseId"]);
  const brief = record(raw.brief, ["theme", "style", "colors", "personalization", "useCase", "constraints", "designElements"]);
  const design: DesignerDesign = Object.freeze({
    mode: choice(raw.mode, ["live"]), status: choice(raw.status, ["needs_clarification", "ready_to_generate"]),
    reply: text(raw.reply, 2000), nextQuestion: optionalText(raw.nextQuestion, 500), missingFields: strings(raw.missingFields, 10, 64),
    brief: Object.freeze({ theme: optionalText(brief.theme, 1000), style: optionalText(brief.style, 300),
      colors: strings(brief.colors, 12, 100), personalization: strings(brief.personalization, 12, 200),
      useCase: optionalText(brief.useCase, 500), constraints: strings(brief.constraints, 12, 300), designElements: strings(brief.designElements, 12, 300) }),
    concepts: Object.freeze(array(raw.concepts, 3).map(value => {
      const c = record(value, ["id", "title", "summary", "keywords", "palette", "designMoves", "generationPrompt"]);
      return Object.freeze({ id: text(c.id, 64), title: text(c.title, 160), summary: text(c.summary, 1000),
        keywords: strings(c.keywords, 12, 100), palette: strings(c.palette, 12, 100), designMoves: strings(c.designMoves, 12, 300), generationPrompt: text(c.generationPrompt, 8000) });
    })), generationPrompt: optionalText(raw.generationPrompt, 8000),
    ...(raw.responseId === undefined ? {} : { responseId: text(raw.responseId, 200) }),
  });
  if (new Set(design.concepts.map(item => item.id)).size !== design.concepts.length) return invalid();
  if (design.status === "ready_to_generate" ? !design.concepts.length || !design.generationPrompt || !!design.nextQuestion || !!design.missingFields.length
    : !!design.concepts.length || !!design.generationPrompt || !design.nextQuestion || !design.missingFields.length) return invalid();
  return design;
}
export function decodeDesignerSession(value: unknown, template: DesignerTemplate, sessionId?: string): DesignerSession {
  const raw = record(value, ["id", "projectId", "template", "attributes", "version", "status", "messages", "design", "failureCode", "updatedAt", "latestGeneration", "generationContinuationEnabled", "generationIntent"]);
  const source = record(raw.template, ["id", "title", "productType", "productId", "storeId", "storeName"]);
  const id = uuid(raw.id), projectId = uuid(raw.projectId), productId = nullable(source.productId, uuid);
  if (id !== projectId || sessionId !== undefined && id !== sessionId || source.id !== template.id || productId !== (template.productId ?? null)) return invalid("AI_DESIGNER_SESSION_MISMATCH");
  const storeId = nullable(source.storeId, uuid), storeName = nullable(source.storeName, value => text(value, 200));
  if (!productId && (storeId || storeName)) return invalid("AI_DESIGNER_SOURCE_INVALID");
  const messages = array(raw.messages, 200).map(value => {
    const message = record(value, ["id", "role", "content", "createdAt"]);
    const role = choice(message.role, ["user", "assistant"]), messageId = text(message.id, 46);
    if (role === "assistant") {
      if (!messageId.endsWith(":assistant")) return invalid();
      uuid(messageId.slice(0, -10));
    } else uuid(messageId);
    return Object.freeze({ id: messageId, role, content: text(message.content, 5000), createdAt: timestamp(message.createdAt) });
  });
  if (new Set(messages.map(item => item.id)).size !== messages.length) return invalid();
  return Object.freeze({ id, projectId,
    template: Object.freeze({ id: template.id, title: text(source.title, 160), productType: text(source.productType, 120), productId, storeId, storeName }),
    attributes: decodeDesignerAttributes(raw.attributes), version: integer(raw.version),
    status: choice(raw.status, ["idle", "queued", "running", "failed", "outcome_unknown"]), messages: Object.freeze(messages),
    design: nullable(raw.design, decodeDesign), failureCode: nullable(raw.failureCode, value => text(value, 120)), updatedAt: timestamp(raw.updatedAt),
    latestGeneration: nullable(raw.latestGeneration, value => {
      const generation = record(value, ["id", "sessionVersion"]);
      return Object.freeze({ id: uuid(generation.id), sessionVersion: integer(generation.sessionVersion, 1, integer(raw.version)) });
    }),
    ...(raw.generationContinuationEnabled === undefined ? {} : { generationContinuationEnabled: boolean(raw.generationContinuationEnabled) }),
    ...(raw.generationIntent === undefined ? {} : { generationIntent: nullable(raw.generationIntent, value => {
      const intent = record(value, ["id", "state", "failureCode", "taskId", "retryAt"]);
      const decoded = { id: uuid(intent.id), state: choice(intent.state, ["pending", "admitted", "rejected", "needs_clarification"]),
        failureCode: nullable(intent.failureCode, value => text(value, 120)), taskId: nullable(intent.taskId, uuid), ...(intent.retryAt === undefined ? {} : {retryAt: nullable(intent.retryAt, timestamp)}) };
      if (!messages.some(message => message.role === "user" && message.id === decoded.id)
        || (decoded.state === "admitted" ? decoded.taskId !== decoded.id : decoded.taskId !== null)
        || (decoded.state === "rejected" ? !decoded.failureCode : decoded.failureCode !== null)) return invalid("AI_DESIGNER_RESPONSE_INVALID");
      return Object.freeze(decoded);
    }) }),
  });
}
export function decodeDesignerReceipt(value: unknown, template: DesignerTemplate, sessionId?: string) {
  const raw = record(value, ["item", "replayed"]); boolean(raw.replayed);
  return decodeDesignerSession(raw.item, template, sessionId);
}
